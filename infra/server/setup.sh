#!/usr/bin/env bash
# Prepares a new Ubuntu 24.04 server to run DevPilot (docs/DEPLOY_SERVER.md). Safe to run again.
#   sudo bash /opt/devpilot/infra/server/setup.sh
set -euo pipefail

main() {
	local here
	here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
	if [ "$(id -u)" -ne 0 ]; then
		echo "Run this with sudo." >&2
		exit 1
	fi
	if ! grep -q '^ID=ubuntu$' /etc/os-release; then
		echo "This script is written for Ubuntu." >&2
		exit 1
	fi

	echo "== Installing Docker and the tools the backups use"
	export DEBIAN_FRONTEND=noninteractive
	apt-get update -q
	# Ubuntu's own Docker packages, so security updates arrive with the rest of the system's.
	if ! docker compose version >/dev/null 2>&1; then
		apt-get install -qy docker.io docker-compose-v2 docker-buildx
	fi
	apt-get install -qy ca-certificates curl git gnupg openssl unattended-upgrades
	systemctl enable --now docker

	# Building the web app needs more memory than running it.
	if [ -z "$(swapon --show --noheadings)" ]; then
		echo "== Adding 4 GB of swap"
		fallocate -l 4G /swapfile
		chmod 600 /swapfile
		mkswap /swapfile >/dev/null
		swapon /swapfile
		grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
	fi

	echo "== Installing the devpilot command, the firewall rule and the nightly backup"
	printf '#!/bin/sh\nexec bash "%s/devpilot.sh" "$@"\n' "$here" >/usr/local/bin/devpilot
	chmod 755 /usr/local/bin/devpilot

	cat >/etc/systemd/system/devpilot-firewall.service <<-UNIT
		[Unit]
		Description=Keep containers away from the cloud provider's local services
		Requires=docker.service
		After=docker.service
		PartOf=docker.service

		[Service]
		Type=oneshot
		RemainAfterExit=yes
		ExecStart=/bin/bash "$here/firewall.sh"

		[Install]
		WantedBy=docker.service multi-user.target
	UNIT
	cat >/etc/systemd/system/devpilot-backup.service <<-UNIT
		[Unit]
		Description=Back up the DevPilot database
		Requires=docker.service
		After=docker.service network-online.target
		Wants=network-online.target

		[Service]
		Type=oneshot
		ExecStart=/usr/local/bin/devpilot backup
	UNIT
	cat >/etc/systemd/system/devpilot-backup.timer <<-UNIT
		[Unit]
		Description=Back up the DevPilot database every night

		[Timer]
		OnCalendar=*-*-* 00:30:00 UTC
		Persistent=true

		[Install]
		WantedBy=timers.target
	UNIT
	systemctl daemon-reload
	systemctl enable devpilot-firewall.service
	systemctl restart devpilot-firewall.service
	systemctl enable --now devpilot-backup.timer

	/usr/local/bin/devpilot new-settings
	echo
	echo "Next: sudo nano $here/.env, then sudo devpilot update"
}

main "$@"
exit
