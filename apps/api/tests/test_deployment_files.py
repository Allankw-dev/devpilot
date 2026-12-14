"""Rules for the Docker images and docker-compose.yml that must not quietly erode.

These read the files; they do not build anything. CI builds both images in the `images` job.
"""

import re
from pathlib import Path
from typing import Any

import pytest
import yaml  # type: ignore[import-untyped]  # PyYAML ships no type hints; only safe_load is used

ROOT = Path(__file__).resolve().parents[3]
API = ROOT / "apps" / "api"
WEB = ROOT / "apps" / "web"
APP_SERVICES = ("migrate", "api", "worker", "web")
LOOPBACK = ("127.0.0.1:", "[::1]:")


def compose() -> dict[str, Any]:
    data: dict[str, Any] = yaml.safe_load((ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
    return data


def final_stage(dockerfile: Path) -> str:
    """The text of the last FROM stage: what actually ships."""
    text = dockerfile.read_text(encoding="utf-8")
    return text[text.rindex("\nFROM ") :]


def pins(lockfile: Path) -> dict[str, str]:
    text = lockfile.read_text(encoding="utf-8")
    return {
        m.group(1).lower(): m.group(2)
        for m in re.finditer(r"^([A-Za-z0-9_.\-]+)==([^\s\\;]+)", text, re.MULTILINE)
    }


# ---------- the images ----------


@pytest.mark.parametrize("dockerfile", [API / "Dockerfile", WEB / "Dockerfile"])
def test_images_run_as_an_unprivileged_user(dockerfile: Path) -> None:
    users = re.findall(r"^USER\s+(\S+)", final_stage(dockerfile), re.MULTILINE)
    assert users, f"{dockerfile} never switches away from root"
    assert users[-1] not in ("root", "0", "0:0")


@pytest.mark.parametrize("dockerfile", [API / "Dockerfile", WEB / "Dockerfile"])
def test_base_images_are_pinned_by_digest(dockerfile: Path) -> None:
    images = re.findall(r"^ARG \w+_IMAGE=(\S+)", dockerfile.read_text(encoding="utf-8"), re.M)
    assert images and all(re.search(r":[\w.\-]+@sha256:[0-9a-f]{64}$", i) for i in images)


@pytest.mark.parametrize("folder", [API, WEB])
def test_secrets_never_enter_the_build_context(folder: Path) -> None:
    ignored = (folder / ".dockerignore").read_text(encoding="utf-8").split()
    for pattern in (".env", ".env.*", "**/*.pem", "**/*.key"):
        assert pattern in ignored, f"{folder.name}/.dockerignore must exclude {pattern}"


def test_api_image_installs_only_hash_checked_runtime_dependencies() -> None:
    text = (API / "Dockerfile").read_text(encoding="utf-8")
    assert "--require-hashes" in text and "requirements.runtime.lock" in text
    assert "requirements.lock" not in text.replace("requirements.runtime.lock", "")


def test_runtime_lockfile_pins_the_same_versions_as_the_full_lockfile() -> None:
    """The runtime lock is the full lock minus dev tools, never a different version."""
    full, runtime = pins(API / "requirements.lock"), pins(API / "requirements.runtime.lock")
    assert runtime, "requirements.runtime.lock has no pins"
    assert {name: v for name, v in runtime.items() if full.get(name) != v} == {}
    assert not {"pytest", "ruff", "mypy"} & set(runtime)


# ---------- docker-compose.yml ----------


def test_plain_compose_up_still_starts_only_the_database_and_redis() -> None:
    services = compose()["services"]
    assert "profiles" not in services["db"] and "profiles" not in services["redis"]
    for name in APP_SERVICES:
        assert services[name]["profiles"] == ["app"], name


def test_everything_comes_back_after_docker_restarts() -> None:
    """The app once came back without its database: every request failed until someone noticed."""
    for name, service in compose()["services"].items():
        assert service.get("restart") == ("no" if name == "migrate" else "unless-stopped"), name


def test_every_published_port_listens_on_localhost_only() -> None:
    for name, service in compose()["services"].items():
        for port in service.get("ports", []):
            assert str(port).startswith(LOOPBACK), f"{name} publishes {port} to the network"


def test_every_published_port_also_listens_on_ipv6_loopback() -> None:
    """On Windows "localhost" tries ::1 first. With only 127.0.0.1 published, a connection to
    localhost:15433 waits for a timeout instead of failing over, and without one hangs."""
    for name, service in compose()["services"].items():
        ports = [str(p) for p in service.get("ports", [])]
        for port in ports:
            if port.startswith("127.0.0.1:"):
                assert port.replace("127.0.0.1:", "[::1]:", 1) in ports, f"{name}: {port} has no ::1 twin"


def test_api_and_worker_start_only_after_migrations_succeed() -> None:
    services = compose()["services"]
    for name in ("api", "worker"):
        assert services[name]["depends_on"]["migrate"] == {
            "condition": "service_completed_successfully"
        }


def test_containers_reach_the_database_and_redis_by_service_name() -> None:
    for name in ("migrate", "api", "worker"):
        env = compose()["services"][name]["environment"]
        assert "@db:5432/" in env["DATABASE_URL"] and env["REDIS_URL"].startswith("redis://redis:")


KEY_TARGET = "/run/secrets/github-app.pem"


def test_the_github_key_file_is_mounted_read_only_where_the_api_looks() -> None:
    # The host path in .env (often a Windows path) becomes a read-only bind mount; inside the
    # container the API is pointed at the mount, and only when .env names a file at all.
    for name in ("migrate", "api", "worker"):
        service = compose()["services"][name]
        assert (
            service["environment"]["GITHUB_APP_PRIVATE_KEY_PATH"]
            == "${GITHUB_APP_PRIVATE_KEY_PATH:+" + KEY_TARGET + "}"
        )
        (mount,) = [v for v in service["volumes"] if v["target"] == KEY_TARGET]
        assert mount["type"] == "bind" and mount["read_only"] is True
        assert mount["bind"] == {"create_host_path": False}
        assert mount["source"] == "${GITHUB_APP_PRIVATE_KEY_PATH:-./infra/docker/no-github-key}"
    assert "volumes" not in compose()["services"]["web"]  # the web app never sees the key


def test_the_no_key_placeholder_is_an_empty_folder_but_for_its_note() -> None:
    folder = ROOT / "infra" / "docker" / "no-github-key"
    assert sorted(p.name for p in folder.iterdir()) == ["README.md"]


@pytest.mark.parametrize("dockerfile", [API / "Dockerfile", WEB / "Dockerfile"])
def test_the_running_image_gets_debians_security_fixes(dockerfile: Path) -> None:
    """The pinned base image is as old as its pin; a scan found fixed flaws in its system packages."""
    runtime = dockerfile.read_text(encoding="utf-8").split(" AS runtime", 1)[1]
    upgrade = runtime.index("apt-get upgrade")
    assert upgrade < runtime.index("\nUSER "), "only root can upgrade packages"


def test_the_web_image_runs_without_npm() -> None:
    """The server is `node server.js`. npm only brought its own vulnerable packages along."""
    runtime = (WEB / "Dockerfile").read_text(encoding="utf-8").split(" AS runtime", 1)[1]
    assert "rm -rf /usr/local/lib/node_modules" in runtime
    assert 'CMD ["node"' in runtime


def test_the_api_image_does_not_log_what_people_type() -> None:
    """Uvicorn's own access line holds the query string (search text, filters). Ours doesn't."""
    command = (API / "Dockerfile").read_text(encoding="utf-8").rsplit("\nCMD ", 1)[1]
    assert "--no-access-log" in command
