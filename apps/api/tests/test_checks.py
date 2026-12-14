"""The load and security checks (docs/CHECKS.md) must stay harmless and keep working."""

import importlib.util
import json
import re
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
import yaml  # type: ignore[import-untyped]  # PyYAML ships no type hints; only safe_load is used
from sqlalchemy import func, insert, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.db.models import PullRequest, User

CHECKS = Path(__file__).resolve().parents[3] / "infra" / "checks"


@pytest.fixture(scope="module")
def compose() -> dict[str, Any]:
    data: dict[str, Any] = yaml.safe_load((CHECKS / "compose.yml").read_text(encoding="utf-8"))
    return data


@pytest.fixture(scope="module")
def seed() -> ModuleType:
    spec = importlib.util.spec_from_file_location("checks_seed", CHECKS / "seed.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_copy_is_cut_off_from_everything_else(compose: dict[str, Any]) -> None:
    assert compose["networks"]["inside"]["internal"] is True
    for name, service in compose["services"].items():
        assert "ports" not in service, name  # nothing on the computer's own addresses
        assert "env_file" not in service, name  # never the real .env
        if name not in ("testdb", "tests"):  # these install packages, and no attack runs there
            assert service["networks"] == ["inside"], name


def test_the_tools_are_pinned(compose: dict[str, Any]) -> None:
    script = (CHECKS / "checks.ps1").read_text(encoding="utf-8")
    tools = re.findall(r'^\$(?:GITLEAKS|TRIVY|ZAP) = "(.+)"', script, re.MULTILINE)
    assert len(tools) == 3
    for image in (*tools, compose["services"]["load"]["image"]):
        assert re.search(r":[\w.\-]+@sha256:[0-9a-f]{64}$", image), image


def test_the_made_up_data_still_fits_the_database(seed: ModuleType, engine: Engine) -> None:
    rows, known = seed.workspace(0)
    with Session(engine) as db:
        for table, values in rows.items():
            db.execute(insert(table), values)
        assert db.scalar(select(func.count()).select_from(User)) == len(known["people"])
        assert db.scalar(select(func.count()).select_from(PullRequest)) == seed.REPOS * seed.PULLS


def test_the_attack_uses_real_ids_and_spares_what_it_stands_on(
    seed: ModuleType, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(seed, "RESULTS", tmp_path)
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "made-up-" * 8)
    _, known = seed.workspace(0)
    seed.attack_plan(known)
    paths = json.loads((tmp_path / "openapi.json").read_text(encoding="utf-8"))["paths"]
    assert "delete" not in paths[f"/api/v1/orgs/{known['org']}"]
    # The made-up data has none of these.
    unknown = {"{team_id}", "{invitation_id}", "{conversation_id}", "{message_id}"}
    assert {name for path in paths for name in re.findall(r"{\w+}", path)} <= unknown
