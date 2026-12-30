"""render.yaml (the Render Blueprint) against the code it deploys. A typo in a setting name there
would silently leave a setting at its default in production, so these tests read the file."""

import re
from pathlib import Path
from typing import Any

import pytest
import yaml  # type: ignore[import-untyped]  # PyYAML ships no type hints; only safe_load is used
from pydantic import SecretStr

from app.core.config import Settings
from app.services.llm.workspace import PROVIDERS
from tests.test_security_hardening import ALL_ROUTES

REPO = Path(__file__).resolve().parents[3]
BLUEPRINT = yaml.safe_load((REPO / "render.yaml").read_text(encoding="utf-8"))
ENV = BLUEPRINT["projects"][0]["environments"][0]
SERVICES = {s["name"]: s for s in ENV["services"]}
GROUPS = {g["name"]: g for g in ENV["envVarGroups"]}
SETTING_NAMES = {name.upper() for name in Settings.model_fields}
# Set by Render or read by the server process itself, not by Settings.
PLATFORM = {"PORT"}


def keys(entries: list[dict[str, Any]]) -> list[str]:
    return [e["key"] for e in entries if "key" in e]


def env_of(service: str) -> list[dict[str, Any]]:
    return list(SERVICES[service]["envVars"])


def test_the_blueprint_has_the_five_parts() -> None:
    assert {(s["type"], s["name"]) for s in ENV["services"]} == {
        ("web", "devpilot-web"),
        ("web", "devpilot-api"),
        ("worker", "devpilot-worker"),
        ("keyvalue", "devpilot-redis"),
    }
    assert [d["name"] for d in ENV["databases"]] == ["devpilot-db"]


@pytest.mark.parametrize("service", ["devpilot-api", "devpilot-worker"])
def test_every_api_setting_named_is_a_real_setting(service: str) -> None:
    named = keys(env_of(service)) + keys(GROUPS["devpilot-config"]["envVars"])
    unknown = sorted(set(named) - SETTING_NAMES - PLATFORM)
    assert unknown == [], f"not settings of the API: {unknown}"


def test_every_web_value_reaches_the_build() -> None:
    """NEXT_PUBLIC_* values are compiled in, so the Dockerfile must declare each as a build arg
    (Render passes a service's variables to the build as build args)."""
    dockerfile = (REPO / "apps/web/Dockerfile").read_text(encoding="utf-8")
    declared = set(re.findall(r"^ARG (NEXT_PUBLIC_[A-Z_]+)", dockerfile, re.M))
    named = set(keys(env_of("devpilot-web"))) - PLATFORM
    assert named and named <= declared
    assert "NEXT_PUBLIC_BILLING_PROVIDER" in declared  # billing can be switched on in the image
    assert "NEXT_PUBLIC_SENTRY_DSN" in declared  # and so can crash reports


def test_no_secret_is_written_in_the_blueprint() -> None:
    secret_settings = {
        name.upper()
        for name, field in Settings.model_fields.items()
        if field.annotation in (SecretStr, SecretStr | None)
    }
    assert "GEMINI_API_KEY" in secret_settings  # the check sees the secrets
    entries = [e for s in ENV["services"] for e in s.get("envVars", [])]
    entries += [e for g in ENV["envVarGroups"] for e in g["envVars"]]
    written = {e["key"] for e in entries if "key" in e and "value" in e}
    assert written & secret_settings == set()


def test_secrets_come_from_the_dashboard_group_on_both_api_and_worker() -> None:
    assert "devpilot-settings" not in GROUPS  # defined in the dashboard, never in this file
    for service in ("devpilot-api", "devpilot-worker"):
        groups = [e["fromGroup"] for e in env_of(service) if "fromGroup" in e]
        assert groups == ["devpilot-config", "devpilot-settings"]


def test_api_and_worker_reach_the_same_database_and_redis() -> None:
    for service in ("devpilot-api", "devpilot-worker"):
        by_key = {e["key"]: e for e in env_of(service) if "key" in e}
        assert by_key["DATABASE_URL"]["fromDatabase"] == {
            "name": "devpilot-db",
            "property": "connectionString",
        }
        assert by_key["REDIS_URL"]["fromService"] == {
            "type": "keyvalue",
            "name": "devpilot-redis",
            "property": "connectionString",
        }


def test_production_settings_from_the_blueprint_pass_the_startup_check() -> None:
    """With what the Blueprint sets and the values the guide asks for, the API starts."""
    config = {e["key"]: e["value"] for e in GROUPS["devpilot-config"]["envVars"]}
    settings = Settings(
        _env_file=None,
        environment=config["ENVIRONMENT"],
        log_level=config["LOG_LEVEL"],
        database_role=config["DATABASE_ROLE"],
        job_backend=config["JOB_BACKEND"],
        # the shape of Render's connectionString
        database_url="postgresql://devpilot:Zq81kLm2vR7xNw4pT6yB@dpg-abc123-a/devpilot",
        cors_origins=["https://devpilot-web.onrender.com"],
        web_app_url="https://devpilot-web.onrender.com",
        supabase_url="https://abcd.supabase.co",
    )
    assert settings.is_production
    assert settings.database_url.startswith("postgresql+psycopg://")
    assert settings.unsafe_settings() == []


def test_the_api_migrates_before_deploy_and_is_checked_on_its_ready_route() -> None:
    api = SERVICES["devpilot-api"]
    assert api["preDeployCommand"] == "python -m app.db.prepare"
    assert (REPO / "apps/api/app/db/prepare.py").is_file()
    paths = {path for path, _route in ALL_ROUTES}
    assert api["healthCheckPath"] in paths
    assert api["healthCheckPath"].endswith("/health/ready")


def test_the_worker_runs_the_celery_app() -> None:
    command = SERVICES["devpilot-worker"]["dockerCommand"].split()
    assert command[:4] == ["celery", "-A", "app.jobs.celery_app", "worker"]
    assert (REPO / "apps/api/app/jobs/celery_app.py").is_file()


def test_the_database_and_redis_are_private_and_redis_keeps_the_queue() -> None:
    redis = SERVICES["devpilot-redis"]
    assert redis["ipAllowList"] == []
    assert redis["maxmemoryPolicy"] == "noeviction"
    assert ENV["databases"][0]["ipAllowList"] == []


def test_everything_is_in_one_region_and_on_the_postgres_version_used_locally() -> None:
    regions = {s["region"] for s in ENV["services"]} | {d["region"] for d in ENV["databases"]}
    assert regions == {"frankfurt"}
    compose = (REPO / "docker-compose.yml").read_text(encoding="utf-8")
    assert "pgvector/pgvector:pg16" in compose
    assert ENV["databases"][0]["postgresMajorVersion"] == "16"


def test_each_app_builds_only_from_its_own_folder() -> None:
    for name, folder in [
        ("devpilot-web", "apps/web"),
        ("devpilot-api", "apps/api"),
        ("devpilot-worker", "apps/api"),
    ]:
        service = SERVICES[name]
        assert service["dockerContext"] == f"./{folder}"
        assert service["dockerfilePath"] == f"./{folder}/Dockerfile"
        assert service["buildFilter"]["paths"] == [f"{folder}/**"]
        assert service["branch"] == "main"


def test_the_guide_lists_only_real_settings() -> None:
    """docs/DEPLOY_RENDER.md lists what goes in the devpilot-settings group; a misspelt name
    there would be ignored by the API."""
    guide = (REPO / "docs/DEPLOY_RENDER.md").read_text(encoding="utf-8")
    block = guide.split("<!-- devpilot-settings -->", 2)[1]
    names = re.findall(r"^([A-Z][A-Z0-9_]+)=", block, re.M)
    assert "SECRETS_ENCRYPTION_KEY" in names and "SUPABASE_URL" in names
    assert sorted(set(names) - SETTING_NAMES) == []


def test_the_guide_makes_each_workspace_bring_its_own_ai_key() -> None:
    """A workspace without a key uses the server's. Online that would let anyone who signs up spend
    the operator's quota, so the guide's settings have no provider key, and what is left must be
    enough for a workspace to add its own."""
    guide = (REPO / "docs/DEPLOY_RENDER.md").read_text(encoding="utf-8")
    block = guide.split("<!-- devpilot-settings -->", 2)[1]
    required = re.findall(r"^([A-Z][A-Z0-9_]+)=", block.split("Optional,")[0], re.M)
    listed = set(re.findall(r"^([A-Z][A-Z0-9_]+)=", block, re.M))
    provider_keys = {f"{name.upper()}_API_KEY" for name in PROVIDERS}
    assert provider_keys <= SETTING_NAMES  # the check names real settings
    assert listed & provider_keys == set()
    in_blueprint = {e["key"] for e in GROUPS["devpilot-config"]["envVars"] if "key" in e}
    for service in ("devpilot-api", "devpilot-worker"):
        in_blueprint |= set(keys(env_of(service)))
    assert in_blueprint & provider_keys == set()
    # Keys can be stored, and Gemini's models are offered (code search needs the embedding one).
    assert {"SECRETS_ENCRYPTION_KEY", "GEMINI_MODEL", "GEMINI_EMBEDDING_MODEL"} <= set(required)


# --- render.free.yaml: the free setup (docs/DEPLOY_RENDER_FREE.md) ---------------------------------

FREE = yaml.safe_load((REPO / "render.free.yaml").read_text(encoding="utf-8"))
FREE_ENV = FREE["projects"][0]["environments"][0]
FREE_SERVICES = {s["name"]: s for s in FREE_ENV["services"]}
FREE_GROUPS = {g["name"]: g for g in FREE_ENV["envVarGroups"]}


def free_env_of(service: str) -> list[dict[str, Any]]:
    return list(FREE_SERVICES[service]["envVars"])


def test_the_free_blueprint_has_only_the_api_and_its_redis() -> None:
    """Free plans have no worker, a free Render database is deleted after 30 days, and the web app
    runs on Vercel so that it doesn't use up the free hours all Render services share."""
    assert {(s["type"], s["name"]) for s in FREE_ENV["services"]} == {
        ("web", "devpilot-api"),
        ("keyvalue", "devpilot-redis"),
    }
    assert "databases" not in FREE_ENV


def test_everything_in_the_free_blueprint_is_free_and_in_one_region() -> None:
    assert {s["plan"] for s in FREE_ENV["services"]} == {"free"}
    assert {s["region"] for s in FREE_ENV["services"]} == {"frankfurt"}


def test_the_free_api_runs_jobs_itself_and_takes_the_database_from_the_dashboard() -> None:
    config = {e["key"]: e["value"] for e in FREE_GROUPS["devpilot-config"]["envVars"]}
    assert config["JOB_BACKEND"] == "inline"
    by_key = {e["key"]: e for e in free_env_of("devpilot-api") if "key" in e}
    assert by_key["DATABASE_URL"] == {"key": "DATABASE_URL", "sync": False}
    assert by_key["REDIS_URL"]["fromService"] == {
        "type": "keyvalue",
        "name": "devpilot-redis",
        "property": "connectionString",
    }


def test_both_blueprints_set_the_same_config_but_the_job_backend() -> None:
    """The free setup must not quietly drift from the paid one (DATABASE_ROLE above all)."""
    free = {e["key"]: e["value"] for e in FREE_GROUPS["devpilot-config"]["envVars"]}
    paid = {e["key"]: e["value"] for e in GROUPS["devpilot-config"]["envVars"]}
    assert free.keys() == paid.keys()
    assert {k: v for k, v in free.items() if k != "JOB_BACKEND"} == {
        k: v for k, v in paid.items() if k != "JOB_BACKEND"
    }


def test_every_free_api_setting_named_is_a_real_setting() -> None:
    named = keys(free_env_of("devpilot-api")) + keys(FREE_GROUPS["devpilot-config"]["envVars"])
    assert sorted(set(named) - SETTING_NAMES - PLATFORM) == []


def test_no_secret_is_written_in_the_free_blueprint() -> None:
    secret_settings = {
        name.upper()
        for name, field in Settings.model_fields.items()
        if field.annotation in (SecretStr, SecretStr | None)
    }
    entries = [e for s in FREE_ENV["services"] for e in s.get("envVars", [])]
    entries += [e for g in FREE_ENV["envVarGroups"] for e in g["envVars"]]
    written = {e["key"] for e in entries if "key" in e and "value" in e}
    assert "DATABASE_URL" not in written
    assert written & secret_settings == set()
    assert "devpilot-settings" not in FREE_GROUPS
    groups = [e["fromGroup"] for e in free_env_of("devpilot-api") if "fromGroup" in e]
    assert groups == ["devpilot-config", "devpilot-settings"]


def test_production_settings_with_a_neon_database_pass_the_startup_check() -> None:
    config = {e["key"]: e["value"] for e in FREE_GROUPS["devpilot-config"]["envVars"]}
    settings = Settings(
        _env_file=None,
        environment=config["ENVIRONMENT"],
        log_level=config["LOG_LEVEL"],
        database_role=config["DATABASE_ROLE"],
        job_backend=config["JOB_BACKEND"],
        # the shape of Neon's direct connection string
        database_url=(
            "postgresql://neondb_owner:npg_Zq81kLm2vR7x@ep-quiet-sun-a1b2c3d4.eu-central-1"
            ".aws.neon.tech/neondb?sslmode=require&channel_binding=require"
        ),
        cors_origins=["https://devpilot-demo.vercel.app"],
        web_app_url="https://devpilot-demo.vercel.app",
        supabase_url="https://abcd.supabase.co",
    )
    assert settings.database_url.startswith("postgresql+psycopg://")
    assert "sslmode=require" in settings.database_url
    assert settings.unsafe_settings() == []


def test_the_free_api_prepares_the_database_then_starts_like_the_dockerfile() -> None:
    """Free services have no pre-deploy step, so the API's start command prepares the database
    first, then runs exactly the Dockerfile's CMD."""
    import json

    from app import serve

    api = FREE_SERVICES["devpilot-api"]
    assert "preDeployCommand" not in api
    assert api["dockerCommand"] == "python -m app.serve"
    dockerfile = (REPO / "apps/api/Dockerfile").read_text(encoding="utf-8")
    cmd = re.findall(r"^CMD (\[.*\])$", dockerfile, re.M)
    assert len(cmd) == 1
    assert json.loads(cmd[0]) == serve.UVICORN
    assert api["healthCheckPath"] == SERVICES["devpilot-api"]["healthCheckPath"]


def test_the_free_api_builds_only_from_its_own_folder() -> None:
    service = FREE_SERVICES["devpilot-api"]
    assert service["dockerContext"] == "./apps/api"
    assert service["dockerfilePath"] == "./apps/api/Dockerfile"
    assert service["buildFilter"]["paths"] == ["apps/api/**"]
    assert service["branch"] == "main"


def test_the_free_guide_gives_vercel_every_value_the_web_build_needs() -> None:
    """The web app's values aren't in the blueprint any more, so the guide is what names them."""
    guide = (REPO / "docs/DEPLOY_RENDER_FREE.md").read_text(encoding="utf-8")
    block = guide.split("<!-- vercel-settings -->", 2)[1]
    named = set(re.findall(r"`(NEXT_PUBLIC_[A-Z_]+)`", block))
    dockerfile = (REPO / "apps/web/Dockerfile").read_text(encoding="utf-8")
    assert named <= set(re.findall(r"^ARG (NEXT_PUBLIC_[A-Z_]+)", dockerfile, re.M))
    assert set(keys(env_of("devpilot-web"))) - PLATFORM <= named
    assert "NEXT_PUBLIC_SENTRY_DSN" in named


def test_the_free_redis_is_private() -> None:
    assert FREE_SERVICES["devpilot-redis"]["ipAllowList"] == []


def test_serve_starts_the_api_only_after_the_database_is_ready(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import serve

    started: list[list[str]] = []
    monkeypatch.setattr("app.serve.os.execvp", lambda _file, args: started.append(list(args)))

    monkeypatch.setattr("app.db.prepare.main", lambda: 1)
    assert serve.main() == 1
    assert started == []  # a database that couldn't be prepared never gets an API in front of it

    monkeypatch.setattr("app.db.prepare.main", lambda: 0)
    serve.main()
    assert started == [serve.UVICORN]
