"""infra/server: the whole app on one Linux server, open to the internet (docs/DEPLOY_SERVER.md).

Reads the files, and runs the parts of the scripts that need no Docker. CI can't start the whole
thing; the guide says what was tried by hand.
"""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
import yaml  # type: ignore[import-untyped]  # PyYAML ships no type hints; only safe_load is used
from cryptography.fernet import Fernet
from pydantic import SecretStr

from app.core.config import Settings
from tests.test_security_hardening import ALL_ROUTES

REPO = Path(__file__).resolve().parents[3]
SERVER = REPO / "infra" / "server"
GUIDE = REPO / "docs" / "DEPLOY_SERVER.md"
SCRIPTS = ("setup.sh", "devpilot.sh", "firewall.sh")
SETTING_NAMES = {name.upper() for name in Settings.model_fields}
# Read by compose.yml, devpilot.sh or uvicorn, not by Settings.
SERVER_ONLY = {
    "SITE_HOST",
    "POSTGRES_PASSWORD",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "NEXT_PUBLIC_SENTRY_DSN",
    "WORKER_CONCURRENCY",
    "BACKUP_PASSPHRASE",
    "BACKUP_UPLOAD_URL",
    "BACKUP_PING_URL",
    "FORWARDED_ALLOW_IPS",
}


def read(name: str) -> str:
    return (SERVER / name).read_text(encoding="utf-8")


def services() -> dict[str, Any]:
    found: dict[str, Any] = yaml.safe_load(read("compose.yml"))["services"]
    return found


def example_settings() -> dict[str, str]:
    """Every NAME=value in settings.example, commented-out ones included."""
    return dict(re.findall(r"^(?:# )?([A-Z][A-Z0-9_]+)=(.*)$", read("settings.example"), re.M))


# ---------- what the internet can reach ----------


def test_only_the_https_proxy_is_reachable_from_outside() -> None:
    published = {name: s["ports"] for name, s in services().items() if "ports" in s}
    assert published == {"caddy": ["80:80", "443:443", "443:443/udp"]}


def test_the_database_and_redis_sit_on_a_network_without_internet_or_the_web_app() -> None:
    networks = yaml.safe_load(read("compose.yml"))["networks"]
    assert networks["data"] == {"internal": True}
    for name, service in services().items():
        joined = service.get("networks", ["default"])
        if name in ("db", "redis"):
            assert joined == ["data"], name
        if name in ("web", "caddy"):
            assert "data" not in joined, name


def test_the_proxy_sends_api_paths_to_the_api_and_the_rest_to_the_web_app() -> None:
    caddy = read("caddy/Caddyfile")
    assert re.search(r"handle /api/\* \{\s*reverse_proxy api:8000\s*\}", caddy)
    assert re.search(r"handle \{\s*reverse_proxy web:3000\s*\}", caddy)
    # One address serves both, so nothing may live on the wrong side of /api/.
    assert all(path.startswith("/api/") for path, _route in ALL_ROUTES)
    assert not (REPO / "apps" / "web" / "app" / "api").exists()


# ---------- the containers ----------


def test_images_from_outside_are_pinned_by_version_and_digest() -> None:
    images = {n: s["image"] for n, s in services().items() if not s["image"].endswith(":server")}
    assert set(images) == {"db", "redis", "caddy"}
    for name, image in images.items():
        assert re.search(r":\d+\.\d+\.\d+[\w.\-]*@sha256:[0-9a-f]{64}$", image), name
    assert "-pg16" in images["db"]  # the major version used everywhere else


def test_each_of_our_images_is_built_once() -> None:
    """Building one image for several services at once fails on a new server: the second to finish
    is told that the image already exists."""
    ours = [(n, s) for n, s in services().items() if s["image"].endswith(":server")]
    assert sorted(s["image"] for _n, s in ours if "build" in s) == [
        "devpilot-api:server",
        "devpilot-web:server",
    ]
    for name, service in ours:  # the rest must not look for it on Docker Hub
        assert ("build" in service) or service["pull_policy"] == "never", name


def test_every_container_drops_privileges_and_caps_its_logs() -> None:
    for name, service in services().items():
        assert service["security_opt"] == ["no-new-privileges:true"], name
        assert service["logging"]["options"] == {"max-size": "10m", "max-file": "3"}, name
        if name in ("prepare", "api", "worker", "web", "caddy"):
            assert service["cap_drop"] == ["ALL"], name


def test_everything_but_the_migration_comes_back_after_a_restart() -> None:
    for name, service in services().items():
        assert service["restart"] == ("no" if name == "prepare" else "unless-stopped"), name


def test_compose_itself_never_prepares_the_database() -> None:
    """Compose replaces the running API before it waits for a job like this one, so a failed
    migration would take the app down. devpilot.sh runs it first instead (tested below)."""
    prepare = services()["prepare"]
    assert prepare["command"] == ["python", "-m", "app.db.prepare"]
    assert prepare["profiles"] == ["prepare"]
    assert prepare["depends_on"] == {"db": {"condition": "service_healthy"}}
    for name in ("api", "worker"):
        assert set(services()[name]["depends_on"]) == {"db", "redis"}, name


def test_redis_keeps_the_job_queue() -> None:
    command = " ".join(services()["redis"]["command"])
    assert "--maxmemory-policy noeviction" in command and "--appendonly yes" in command


# ---------- settings ----------


def test_every_setting_named_is_a_real_one() -> None:
    for name in ("prepare", "api", "worker"):
        unknown = set(services()[name]["environment"]) - SETTING_NAMES - SERVER_ONLY
        assert unknown == set(), name
    assert set(example_settings()) - SETTING_NAMES - SERVER_ONLY == set()


def test_the_settings_file_ships_without_any_secret() -> None:
    secret = {
        name.upper()
        for name, field in Settings.model_fields.items()
        if field.annotation in (SecretStr, SecretStr | None)
    } | {"POSTGRES_PASSWORD", "BACKUP_PASSPHRASE", "BACKUP_UPLOAD_URL", "BACKUP_PING_URL"}
    values = example_settings()
    assert {n for n in secret if values.get(n)} == set()
    assert "SECRETS_ENCRYPTION_KEY" in values and "BACKUP_PASSPHRASE" in values


def test_new_users_do_not_spend_the_servers_ai_quota() -> None:
    """A workspace without a key uses the server's, so the server is set up without one."""
    offered = set(re.findall(r"^([A-Z][A-Z0-9_]+)=", read("settings.example"), re.M))
    assert {n for n in offered if n.endswith("_API_KEY")} == set()
    assert "GEMINI_EMBEDDING_MODEL" in offered  # code search needs it, whoever's key is used


def test_containers_never_receive_what_only_the_backup_uses() -> None:
    for name in ("prepare", "api", "worker"):
        env = services()[name]["environment"]
        for setting in ("BACKUP_PASSPHRASE", "BACKUP_UPLOAD_URL", "BACKUP_PING_URL"):
            assert env[setting] == "", f"{name} would see {setting}"


def test_the_web_build_gets_public_values_only() -> None:
    dockerfile = (REPO / "apps/web/Dockerfile").read_text(encoding="utf-8")
    declared = set(re.findall(r"^ARG (NEXT_PUBLIC_[A-Z_]+)", dockerfile, re.M))
    web = services()["web"]
    assert set(web["build"]["args"]) <= declared
    assert "env_file" not in web and "environment" not in web


def test_the_api_starts_in_production_with_these_settings() -> None:
    env = dict(services()["api"]["environment"])
    for name, value in env.items():
        value = re.sub(r"\$\{SITE_HOST[^}]*\}", "devpilot-demo.duckdns.org", str(value))
        env[name] = re.sub(r"\$\{POSTGRES_PASSWORD[^}]*\}", "9f2c7d51b8e04a36", value)
    settings = Settings(
        _env_file=None,
        environment=env["ENVIRONMENT"],
        log_level=env["LOG_LEVEL"],
        database_url=env["DATABASE_URL"],
        database_role=env["DATABASE_ROLE"],
        job_backend=env["JOB_BACKEND"],
        cors_origins=[env["CORS_ORIGINS"]],
        web_app_url=env["WEB_APP_URL"],
        supabase_url="https://abcd.supabase.co",
    )
    assert settings.is_production and settings.job_backend == "celery"
    assert settings.cors_origins == ["https://devpilot-demo.duckdns.org"]
    assert settings.unsafe_settings() == []


# ---------- the scripts ----------


def test_files_that_run_on_linux_keep_linux_line_endings() -> None:
    attributes = (REPO / ".gitattributes").read_text(encoding="utf-8")
    assert "infra/server/** text eol=lf" in attributes
    for path in SERVER.rglob("*"):
        if path.is_file() and path.name != ".env":
            assert b"\r" not in path.read_bytes(), path.name


@pytest.mark.parametrize("name", SCRIPTS)
def test_scripts_stop_at_the_first_error_and_never_delete_data(name: str) -> None:
    text = read(name)
    assert "set -euo pipefail" in text
    for dangerous in ("system prune", "volume rm", "volume prune", "down -v", "down --volumes"):
        assert dangerous not in text
    # The only database a script may drop is the scratch copy that a restore makes itself.
    assert set(re.findall(r"DROP DATABASE IF EXISTS (\S+?)[\"';]", text)) <= {"devpilot_restore"}
    assert "reset --hard" not in text


linux_only = pytest.mark.skipif(
    sys.platform == "win32" or shutil.which("bash") is None, reason="runs the server's shell script"
)


def run(
    tmp_path: Path, *args: str, settings: str | None = None, answer: str = "", **env: str
) -> Any:
    """devpilot.sh from a copy, with a `docker` that only records how it was called."""
    server = tmp_path / "repo" / "infra" / "server"
    if not server.exists():
        shutil.copytree(SERVER, server, ignore=shutil.ignore_patterns(".env"))
        fake = tmp_path / "bin" / "docker"
        fake.parent.mkdir()
        fake.write_text(f'#!/bin/sh\necho "$@" >> {tmp_path}/docker.log\n', encoding="utf-8")
        fake.chmod(0o755)
    if settings is not None:
        (server / ".env").write_text(settings, encoding="utf-8")
    return subprocess.run(
        ["bash", str(server / "devpilot.sh"), *args],
        input=answer,
        capture_output=True,
        text=True,
        timeout=60,
        env={
            "PATH": f"{tmp_path}/bin:{os.environ['PATH']}",
            "DEVPILOT_ALLOW_ANY_USER": "1",
            "DEVPILOT_BACKUPS": f"{tmp_path}/backups",
            **env,
        },
    )


GOOD = """SITE_HOST=devpilot-demo.duckdns.org
SUPABASE_URL=https://abcd.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_x
POSTGRES_PASSWORD=9f2c7d51b8e04a36
SECRETS_ENCRYPTION_KEY=x
BACKUP_PASSPHRASE=correct horse
GITHUB_APP_ID=1
GITHUB_APP_SLUG=s
GITHUB_CLIENT_ID=c
GITHUB_CLIENT_SECRET=s
GITHUB_WEBHOOK_SECRET=w
GITHUB_APP_PRIVATE_KEY='k'
GEMINI_MODEL=m
GEMINI_EMBEDDING_MODEL=e
"""


@linux_only
def test_missing_settings_are_all_named_at_once_and_nothing_starts(tmp_path: Path) -> None:
    settings = GOOD.replace("https://abcd.supabase.co", "").replace("GITHUB_APP_ID=1\n", "")
    result = run(tmp_path, "deploy", settings=settings)
    assert result.returncode != 0
    assert "SUPABASE_URL" in result.stderr and "GITHUB_APP_ID" in result.stderr
    assert "correct horse" not in result.stdout + result.stderr
    assert not (tmp_path / "docker.log").exists()


@linux_only
@pytest.mark.parametrize("host", ["https://devpilot-demo.duckdns.org", "demo.duckdns.org/", "demo"])
def test_the_address_must_be_a_bare_host_name(tmp_path: Path, host: str) -> None:
    result = run(tmp_path, "deploy", settings=GOOD.replace("devpilot-demo.duckdns.org", host))
    assert result.returncode != 0 and "SITE_HOST" in result.stderr
    assert not (tmp_path / "docker.log").exists()


@linux_only
def test_deploy_builds_and_waits_until_everything_is_healthy(tmp_path: Path) -> None:
    result = run(tmp_path, "deploy", settings=GOOD)
    assert result.returncode == 0, result.stderr
    log = (tmp_path / "docker.log").read_text(encoding="utf-8")
    steps = [s for s in re.findall(r"compose.yml (build|run --rm prepare|up -d --wait)", log)]
    assert steps == ["build", "run --rm prepare", "up -d --wait"]
    assert "https://devpilot-demo.duckdns.org" in result.stdout


@linux_only
def test_a_failed_database_change_leaves_the_running_app_alone(tmp_path: Path) -> None:
    run(tmp_path, "help", settings=GOOD)
    (tmp_path / "bin" / "docker").write_text(
        f'#!/bin/sh\necho "$@" >> {tmp_path}/docker.log\ncase "$*" in *"run --rm"*) exit 1 ;; esac\n',
        encoding="utf-8",
    )
    result = run(tmp_path, "deploy", settings=GOOD)
    assert result.returncode != 0 and "previous version" in result.stderr
    log = (tmp_path / "docker.log").read_text(encoding="utf-8")
    assert " up " not in log and "prune" not in log


@linux_only
def test_a_github_key_becomes_one_line_the_api_can_read(tmp_path: Path) -> None:
    if shutil.which("openssl") is None:
        pytest.skip("needs openssl")
    key = tmp_path / "app.pem"
    subprocess.run(
        ["openssl", "genrsa", "-traditional", "-out", str(key), "2048"],
        check=True,
        capture_output=True,
    )
    result = run(tmp_path, "github-key", str(key), settings=GOOD)
    assert result.returncode == 0, result.stderr
    saved = (tmp_path / "repo/infra/server/.env").read_text(encoding="utf-8")
    (line,) = [s for s in saved.splitlines() if s.startswith("GITHUB_APP_PRIVATE_KEY=")]
    read_back = Settings(
        _env_file=None, github_app_private_key=SecretStr(line.split("=", 1)[1].strip("'"))
    )
    assert (read_back.github_private_key() or "").strip() == key.read_text(encoding="utf-8").strip()
    assert saved.replace(line, "GITHUB_APP_PRIVATE_KEY='k'") == GOOD  # nothing else changed
    assert "PRIVATE KEY" not in result.stdout + result.stderr


@linux_only
def test_a_file_that_is_not_a_key_is_refused(tmp_path: Path) -> None:
    notes = tmp_path / "notes.txt"
    notes.write_text("hello", encoding="utf-8")
    result = run(tmp_path, "github-key", str(notes), settings=GOOD)
    assert result.returncode != 0 and "private key" in result.stderr
    assert (tmp_path / "repo/infra/server/.env").read_text(encoding="utf-8") == GOOD


@linux_only
def test_a_failed_dump_leaves_no_backup_behind(tmp_path: Path) -> None:
    if shutil.which("gpg") is None:
        pytest.skip("needs gpg")
    run(tmp_path, "help", settings=GOOD)
    (tmp_path / "bin" / "docker").write_text(
        "#!/bin/sh\necho half a dump\nexit 1\n", encoding="utf-8"
    )
    result = run(tmp_path, "backup", settings=GOOD)
    assert result.returncode != 0
    assert list((tmp_path / "backups").glob("*.gpg")) == []


@linux_only
@pytest.mark.parametrize(
    ("answer", "replaced"), [("restore\n", True), ("no\n", False), ("", False)]
)
def test_restoring_needs_the_typed_word(tmp_path: Path, answer: str, replaced: bool) -> None:
    if shutil.which("gpg") is None:
        pytest.skip("needs gpg")
    run(tmp_path, "help", settings=GOOD)
    # Like the real one, `docker compose exec` reads whatever input it is given.
    (tmp_path / "bin" / "docker").write_text(
        f'#!/bin/sh\necho "$@" >> {tmp_path}/docker.log\ncat > /dev/null\n', encoding="utf-8"
    )
    assert "is empty" in run(tmp_path, "backup", settings=GOOD).stderr  # made, but sent nowhere
    (made,) = (tmp_path / "backups").glob("*.gpg")

    result = run(tmp_path, "restore", str(made), answer=answer)
    log = (tmp_path / "docker.log").read_text(encoding="utf-8")
    assert ("ALTER DATABASE devpilot RENAME TO devpilot_before_" in log) is replaced
    assert (result.returncode == 0) is replaced, result.stderr
    if not replaced:
        assert "nothing was changed" in result.stderr
        assert log.rstrip().endswith("DROP DATABASE IF EXISTS devpilot_restore")


@linux_only
def test_setup_makes_secrets_once_and_keeps_them(tmp_path: Path) -> None:
    run(tmp_path, "help")
    first = run(tmp_path, "new-settings")
    assert first.returncode == 0, first.stderr
    path = tmp_path / "repo/infra/server/.env"
    text = path.read_text(encoding="utf-8")
    made = dict(re.findall(r"^([A-Z_]+)=(.*)$", text, re.M))
    Fernet(made["SECRETS_ENCRYPTION_KEY"])  # raises unless it is a usable key
    for name in ("POSTGRES_PASSWORD", "GITHUB_WEBHOOK_SECRET", "BACKUP_PASSPHRASE"):
        assert re.fullmatch(r"[0-9a-f]{64}", made[name]), name
    assert len({made[n] for n in made if len(made[n]) >= 40}) == 4
    assert path.stat().st_mode & 0o077 == 0  # readable by its owner only
    assert made["POSTGRES_PASSWORD"] not in first.stdout + first.stderr

    assert run(tmp_path, "new-settings").returncode == 0
    assert path.read_text(encoding="utf-8") == text


@linux_only
def test_an_update_pulls_files_the_containers_can_read(tmp_path: Path) -> None:
    """Settings and backups are private to root; code must stay readable by the app's own user."""
    if shutil.which("git") is None:
        pytest.skip("needs git")

    def git(where: Path, *args: str) -> None:
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
        subprocess.run(["git", "-C", str(where), *identity, *args], check=True, capture_output=True)

    origin = tmp_path / "origin"
    shutil.copytree(SERVER, origin / "infra" / "server", ignore=shutil.ignore_patterns(".env"))
    (origin / ".gitignore").write_text(".env\n", encoding="utf-8")
    git(origin, "init", "-b", "main")
    git(origin, "add", ".")
    git(origin, "commit", "-m", "one")
    git(tmp_path, "clone", str(origin), "repo")
    (origin / "new.py").write_text("x = 1\n", encoding="utf-8")
    git(origin, "add", ".")
    git(origin, "commit", "-m", "two")
    fake = tmp_path / "bin" / "docker"
    fake.parent.mkdir()
    fake.write_text(f'#!/bin/sh\necho "$@" >> {tmp_path}/docker.log\n', encoding="utf-8")
    fake.chmod(0o755)

    result = run(tmp_path, "update", settings=GOOD)
    assert result.returncode == 0, result.stderr
    assert (tmp_path / "repo" / "new.py").stat().st_mode & 0o044 == 0o044
    assert "up -d --wait" in (tmp_path / "docker.log").read_text(encoding="utf-8")


# ---------- the guide ----------


def test_the_guide_matches_the_files() -> None:
    guide = GUIDE.read_text(encoding="utf-8")
    commands = set(re.findall(r"devpilot ([a-z-]+)", "\n".join(re.findall(r"`+[^`]*`+", guide))))
    known = set(re.findall(r"^\t?\s*([a-z-]+)\) ", read("devpilot.sh"), re.M))
    assert commands and commands <= known
    for name in ("api/v1/webhooks/github", "github/callback", "auth/callback"):
        assert name in guide
    paths = {path for path, _route in ALL_ROUTES}
    assert "/api/v1/webhooks/github" in paths and "/api/v1/health/ready" in paths
    assert "/api/v1/health/ready" in guide
