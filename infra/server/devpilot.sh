#!/usr/bin/env bash
# The `devpilot` command on a server (docs/DEPLOY_SERVER.md). setup.sh installs it.
set -euo pipefail
umask 077 # settings and backups are readable by their owner only

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SETTINGS=$HERE/.env
BACKUPS=${DEVPILOT_BACKUPS:-/var/backups/devpilot}
KEEP_LOCAL=7

REQUIRED=(SITE_HOST SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY POSTGRES_PASSWORD
	SECRETS_ENCRYPTION_KEY BACKUP_PASSPHRASE GITHUB_APP_ID GITHUB_APP_SLUG GITHUB_CLIENT_ID
	GITHUB_CLIENT_SECRET GITHUB_WEBHOOK_SECRET GITHUB_APP_PRIVATE_KEY GEMINI_EMBEDDING_MODEL)

usage() {
	cat <<-TEXT
		sudo devpilot update              back up, get the newest version, build and restart
		sudo devpilot deploy              build and restart without a new version (after changing settings)
		sudo devpilot status              what is running, and the last backup
		sudo devpilot logs                follow the API's and worker's logs (Ctrl+C stops)
		sudo devpilot backup              back up now
		sudo devpilot check-backup FILE   prove a backup can be restored, changing nothing
		sudo devpilot restore FILE        replace the database with a backup
		sudo devpilot github-key FILE     save the GitHub App's private key (.pem) in the settings
		sudo devpilot new-settings        make the settings file, with new secrets, if there is none
	TEXT
}

fail() {
	echo "devpilot: $*" >&2
	exit 1
}

compose() {
	docker compose --project-directory "$HERE" --file "$HERE/compose.yml" "$@"
}

# One value from the settings file. The file is read, never run as a script.
setting() {
	sed -n "s/^$1=//p" "$SETTINGS" | tail -n 1 |
		sed -e 's/[[:space:]]*$//' -e "s/^'\(.*\)'$/\1/" -e 's/^"\(.*\)"$/\1/'
}

# Replaces one value in the settings file. The value goes through the environment, because awk and
# sed would change the backslashes in a key.
save_setting() {
	local new
	new=$(mktemp "$SETTINGS.XXXXXX")
	NAME=$1 VALUE=$2 awk '
		index($0, ENVIRON["NAME"] "=") == 1 { print ENVIRON["NAME"] "=" ENVIRON["VALUE"]; done = 1; next }
		{ print }
		END { if (!done) print ENVIRON["NAME"] "=" ENVIRON["VALUE"] }
	' "$SETTINGS" >"$new"
	mv "$new" "$SETTINGS"
}

new_settings() {
	if [ -e "$SETTINGS" ]; then
		echo "Keeping the settings in $SETTINGS"
		return
	fi
	# Finished under another name first, so a half-made file is never taken for the real one.
	local final=$SETTINGS
	SETTINGS=$final.new
	cat "$HERE/settings.example" >"$SETTINGS"
	save_setting POSTGRES_PASSWORD "$(openssl rand -hex 32)"
	save_setting GITHUB_WEBHOOK_SECRET "$(openssl rand -hex 32)"
	save_setting BACKUP_PASSPHRASE "$(openssl rand -hex 32)"
	save_setting SECRETS_ENCRYPTION_KEY "$(openssl rand -base64 32 | tr '+/' '-_')"
	mv "$SETTINGS" "$final"
	SETTINGS=$final
	echo "Made $SETTINGS with new secrets"
}

check_settings() {
	[ -f "$SETTINGS" ] || fail "there is no $SETTINGS yet: run setup.sh"
	local name host missing=()
	for name in "${REQUIRED[@]}"; do
		[ -n "$(setting "$name")" ] || missing+=("$name")
	done
	[ ${#missing[@]} -eq 0 ] || fail "these settings are empty in $SETTINGS: ${missing[*]}"
	host=$(setting SITE_HOST)
	[[ $host =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$ ]] ||
		fail "SITE_HOST must be a host name only, like yourname.duckdns.org (no https://, no /)"
}

github_key() {
	[ -f "${1:-}" ] || fail "usage: devpilot github-key FILE"
	[ -f "$SETTINGS" ] || fail "there is no $SETTINGS yet: run setup.sh"
	openssl pkey -in "$1" -noout 2>/dev/null </dev/null || fail "$1 is not a private key"
	save_setting GITHUB_APP_PRIVATE_KEY "'$(tr -d '\r' <"$1" | awk '{ printf "%s\\n", $0 }')'"
	echo "Saved the key in $SETTINGS. Now delete the copy: rm $1"
}

gpg_quiet() { # the passphrase on fd 3, so it never shows in the list of running programs
	local home status=0
	home=$(mktemp -d)
	gpg --homedir "$home" --batch --quiet --no-tty --pinentry-mode loopback --passphrase-fd 3 "$@" \
		3<<<"$(setting BACKUP_PASSPHRASE)" || status=$?
	gpgconf --homedir "$home" --kill gpg-agent 2>/dev/null || true
	rm -rf "${home:?}"
	return $status
}

# Writes an encrypted dump and sets LAST_BACKUP. It gets its final name only once it is complete.
backup_here() {
	[ -n "$(setting BACKUP_PASSPHRASE)" ] || fail "BACKUP_PASSPHRASE is empty in $SETTINGS"
	mkdir -p "$BACKUPS"
	LAST_BACKUP=$BACKUPS/devpilot-$(date -u +%Y%m%dT%H%M%SZ).dump.gpg
	if ! compose exec -T db pg_dump --username devpilot --format custom devpilot |
		gpg_quiet --symmetric --cipher-algo AES256 --compress-algo none --output "$LAST_BACKUP.partial"; then
		rm -f "$LAST_BACKUP.partial"
		fail "the backup failed"
	fi
	if ! gpg_quiet --decrypt "$LAST_BACKUP.partial" >/dev/null; then
		rm -f "$LAST_BACKUP.partial"
		fail "the new backup can't be read back"
	fi
	mv "$LAST_BACKUP.partial" "$LAST_BACKUP"
	# Names sort by date, so the oldest come first.
	find "$BACKUPS" -maxdepth 1 -name 'devpilot-*.dump.gpg' | sort | head -n -$KEEP_LOCAL |
		while read -r old; do rm -f "$old"; done
	echo "Backed up to $LAST_BACKUP ($(du -h "$LAST_BACKUP" | cut -f1))"
}

backup() {
	local upload ping
	backup_here
	upload=$(setting BACKUP_UPLOAD_URL)
	[ -n "$upload" ] || fail "BACKUP_UPLOAD_URL is empty, so this backup exists only on this server"
	# Whoever has these addresses can use them, so curl reads them from a pipe, not its arguments.
	printf 'url = "%s"\n' "${upload%/}/$(basename "$LAST_BACKUP")" |
		curl --config - --fail --silent --show-error --retry 3 --output /dev/null --upload-file "$LAST_BACKUP" ||
		fail "the backup could not be sent to BACKUP_UPLOAD_URL (has the link expired?)"
	echo "Sent a copy to BACKUP_UPLOAD_URL"
	ping=$(setting BACKUP_PING_URL)
	if [ -n "$ping" ]; then
		printf 'url = "%s"\n' "$ping" |
			curl --config - --fail --silent --show-error --retry 3 --max-time 20 --output /dev/null ||
			echo "BACKUP_PING_URL did not answer" >&2
	fi
}

# sql DATABASE STATEMENT. Without </dev/null it would swallow the answer typed for `restore`.
sql() {
	compose exec -T --env PGOPTIONS='-c client_min_messages=warning' db \
		psql --username devpilot --dbname "$1" --set ON_ERROR_STOP=1 \
		--quiet --no-align --tuples-only --command "$2" </dev/null
}

drop_scratch_copy() {
	sql postgres "DROP DATABASE IF EXISTS devpilot_restore"
}

# Loads a backup into a database of its own, so the one in use is not touched.
load_backup() {
	[ -f "${1:-}" ] || fail "no such backup file: ${1:-(none given)}"
	gpg_quiet --decrypt "$1" >/dev/null ||
		fail "can't open $1: the file is damaged, or BACKUP_PASSPHRASE isn't the one it was made with"
	drop_scratch_copy
	sql postgres "CREATE DATABASE devpilot_restore"
	gpg_quiet --decrypt "$1" |
		compose exec -T db pg_restore --username devpilot --dbname devpilot_restore \
			--single-transaction --exit-on-error ||
		fail "the backup could not be loaded; the database in use was not touched"
	sql devpilot_restore "SELECT 'The backup holds ' || (SELECT count(*) FROM users) || ' users, '
		|| (SELECT count(*) FROM organizations) || ' workspaces and '
		|| (SELECT count(*) FROM repositories) || ' repositories (database version '
		|| (SELECT version_num FROM alembic_version) || ').'"
}

check_backup() {
	load_backup "${1:-}"
	drop_scratch_copy
	echo "This backup can be restored."
}

restore() {
	local answer="" old
	load_backup "${1:-}"
	read -r -p "Replace the database in use with this backup? Type restore to go on: " answer || true
	if [ "$answer" != restore ]; then
		drop_scratch_copy
		fail "nothing was changed"
	fi
	old=devpilot_before_$(date -u +%Y%m%d_%H%M%S)
	compose stop api worker
	sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'devpilot'" >/dev/null
	sql postgres "ALTER DATABASE devpilot RENAME TO $old"
	sql postgres "ALTER DATABASE devpilot_restore RENAME TO devpilot"
	start # this also brings an older backup up to this version
	echo "Restored. The previous database is kept as $old."
}

start() {
	compose build || fail "the build failed; the previous version is still running"
	# On its own and first: `up` would replace the running API before finding out that this fails.
	compose run --rm prepare </dev/null ||
		fail "the database could not be prepared (see above); the previous version is still running"
	compose up -d --wait ||
		fail "it did not start: look at 'sudo devpilot logs' and 'sudo devpilot status'"
	compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile </dev/null 2>/dev/null ||
		fail "Caddy refused its configuration"
}

deploy() {
	check_settings
	start
	# Images and build layers of earlier versions. Volumes are never touched.
	docker image prune --force >/dev/null
	docker builder prune --force --filter until=168h >/dev/null
	echo "Running at https://$(setting SITE_HOST)"
}

update() {
	check_settings
	if [ -n "$(compose ps --quiet --status running db)" ]; then
		backup_here
	fi
	(umask 022 && git -C "$HERE" pull --ff-only) # code is read by the app's unprivileged user
	exec bash "$HERE/devpilot.sh" deploy # the new version of this script
}

status() {
	local last
	compose ps --all --format 'table {{.Service}}\t{{.Status}}'
	last=$(find "$BACKUPS" -maxdepth 1 -name 'devpilot-*.dump.gpg' 2>/dev/null | sort | tail -n 1)
	echo "Last backup: ${last:-none}"
	df -h / | awk 'NR == 2 { print "Disk: " $4 " free of " $2 }'
}

main() {
	local command=${1:-help}
	shift || true
	if [ "$(id -u)" -ne 0 ] && [ -z "${DEVPILOT_ALLOW_ANY_USER:-}" ] && [ "$command" != help ]; then
		fail "run this with sudo"
	fi
	case $command in
	update) update ;;
	deploy) deploy ;;
	status) status ;;
	logs) compose logs --follow --tail 100 api worker ;;
	backup) backup ;;
	check-backup) check_backup "$@" ;;
	restore) restore "$@" ;;
	github-key) github_key "$@" ;;
	new-settings) new_settings ;;
	help) usage ;;
	*)
		usage >&2
		exit 2
		;;
	esac
}

# Read to the end before running: `update` replaces this file.
main "$@"
exit
