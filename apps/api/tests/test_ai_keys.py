"""A workspace's own AI provider keys (docs/AI.md, "Workspace keys"): how they are stored, who may manage
them, and that a workspace which has any of its own never runs on the server's."""

import json
import logging
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from typing import Any

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from httpx2 import Response
from pydantic import SecretStr
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import get_llm, get_llm_getter
from app.api.v1 import ai_keys
from app.core.config import Settings, get_settings
from app.core.secrets import SecretBox, SecretUnreadable, secret_box
from app.db.models import AiKey, LlmUsage
from app.db.tenancy import act_for_org
from app.main import app
from app.services.github.client import GitHubClient
from app.services.llm import (
    CallContext,
    LLMNotConfigured,
    LLMProvider,
    LLMService,
    factory,
    workspace,
)
from app.services.llm.base import GenerationRequest, GenerationResult
from app.services.llm.errors import (
    LLMAuthError,
    LLMBadRequest,
    LLMError,
    LLMQuotaExhausted,
    LLMRateLimited,
    LLMTimeout,
    LLMUnavailable,
)
from app.services.llm.workspace import AiSetup, ai_setup, workspace_llm, workspace_llm_getter
from tests.conftest import Person, World
from tests.github_helpers import FakeGitHub
from tests.index_helpers import make_env
from tests.llm_helpers import FakeEmbedder, FakeProvider, reply, user_request
from tests.member_helpers import join
from tests.review_helpers import make_review_env, review_json
from tests.test_audit_log import entries as audit_entries

API = "/api/v1"
PersonFactory = Callable[[str], Person]
GEMINI_KEY = "AIzaSy-workspace-gemini-key-0001"
CLAUDE_KEY = "sk-ant-workspace-claude-key-0002"
GROQ_KEY = "gsk_workspace-groq-key-0003"
SERVER_KEY = "AIzaSy-the-operators-own-key-9999"
KEYS = (GEMINI_KEY, CLAUDE_KEY, GROQ_KEY)


class Stub(LLMProvider):
    """Stands in for a provider's SDK; remembers which key and model it was built with."""

    def __init__(self, name: str, key: str, model: str, calls: "Calls") -> None:
        self.name, self.key, self.model, self._calls = name, key, model, calls

    def generate(self, request: GenerationRequest, *, timeout: float) -> GenerationResult:
        self._calls.made.append((self.name, self.key, self.model))
        problem = self._calls.fail.get(self.name)
        if problem is not None:
            raise problem
        return reply(self._calls.text)

    def embed(self, *_: Any, **__: Any) -> Any:
        raise AssertionError("answers only")


@dataclass
class Calls:
    made: list[tuple[str, str, str]] = field(default_factory=list)
    fail: dict[str, LLMError] = field(default_factory=dict)
    embedding_keys: list[str] = field(default_factory=list)
    text: str = "OK"

    @property
    def keys(self) -> list[str]:
        return [key for _, key, _ in self.made]


@pytest.fixture
def calls(monkeypatch: pytest.MonkeyPatch) -> Calls:
    """Every provider the app builds is a Stub, so no test can reach the network."""
    seen = Calls()

    def build(name: str, settings: Settings) -> LLMProvider | None:
        key, model = getattr(settings, f"{name}_api_key"), getattr(settings, f"{name}_model")
        return Stub(name, key.get_secret_value(), model, seen) if key and model else None

    def build_embedding(settings: Settings) -> LLMProvider | None:
        if settings.embedding_missing_settings():
            return None
        assert settings.gemini_api_key is not None
        seen.embedding_keys.append(settings.gemini_api_key.get_secret_value())
        return FakeEmbedder()

    monkeypatch.setattr(factory, "build_provider", build)
    monkeypatch.setattr(factory, "build_embedding_provider", build_embedding)
    return seen


@pytest.fixture
def secret() -> str:
    return Fernet.generate_key().decode()


@pytest.fixture
def settings(gh_settings: Settings, secret: str) -> Settings:
    """A server that lets workspaces add keys and has none of its own (model names only)."""
    return gh_settings.model_copy(
        update={
            "secrets_encryption_key": SecretStr(secret),
            "gemini_model": "gemini-default",
            "gemini_embedding_model": "embed-default",
            "anthropic_model": "claude-default",
            "ai_test_rate_limit_per_minute": 100,
        }
    )


@pytest.fixture
def api(client: TestClient, settings: Settings, calls: Calls) -> TestClient:
    app.dependency_overrides[get_settings] = lambda: settings
    return client


def use(settings: Settings, **changes: Any) -> Settings:
    changed = settings.model_copy(update=changes)
    app.dependency_overrides[get_settings] = lambda: changed
    return changed


def url(w: World, suffix: str = "") -> str:
    return f"{API}/orgs/{w.org_id}/ai/keys{suffix}"


def add(
    client: TestClient,
    w: World,
    provider: str,
    key: str | None,
    model: str | None = None,
    who: Person | None = None,
) -> Response:
    body = {k: v for k, v in (("api_key", key), ("model", model)) if v is not None}
    return client.put(url(w, f"/{provider}"), json=body, headers=(who or w.owner).headers)


def saved(client: TestClient, w: World, provider: str, key: str, model: str | None = None) -> None:
    res = add(client, w, provider, key, model)
    assert res.status_code == 200, res.text


def listing(client: TestClient, w: World) -> dict[str, Any]:
    res = client.get(url(w), headers=w.owner.headers)
    assert res.status_code == 200, res.text
    body: dict[str, Any] = res.json()
    return body


def rows(factory_: sessionmaker[Session]) -> list[AiKey]:
    with factory_() as db:
        found = list(db.scalars(select(AiKey).order_by(AiKey.position)))
        db.expunge_all()
        return found


def second_workspace(client: TestClient, person: PersonFactory) -> World:
    other = person("other@example.com")
    res = client.post(f"{API}/orgs", json={"name": "Globex"}, headers=other.headers)
    return World(owner=other, org_id=res.json()["id"])


# ---------- encryption ----------


def test_a_secret_can_only_be_opened_for_what_it_was_sealed_for(secret: str) -> None:
    box = SecretBox([secret])
    sealed = box.seal("the key", "org-1", "gemini")
    assert "the key" not in sealed and sealed != box.seal("the key", "org-1", "gemini")
    assert box.open(sealed, "org-1", "gemini") == "the key"
    for context in (("org-2", "gemini"), ("org-1", "groq"), ("org-1",)):
        with pytest.raises(SecretUnreadable):
            box.open(sealed, *context)
    with pytest.raises(SecretUnreadable):
        SecretBox([Fernet.generate_key().decode()]).open(sealed, "org-1", "gemini")
    with pytest.raises(SecretUnreadable):
        box.open("not a token", "org-1", "gemini")


def test_an_old_encryption_key_still_opens_what_it_sealed(secret: str) -> None:
    sealed = SecretBox([secret]).seal("the key", "org")
    new = Fernet.generate_key().decode()
    rotated = Settings(_env_file=None, secrets_encryption_key=SecretStr(f"{new}, {secret}"))
    box = secret_box(rotated)
    assert box is not None and box.open(sealed, "org") == "the key"
    assert SecretBox([new]).open(box.seal("again", "org"), "org") == "again"  # the first one seals


@pytest.mark.parametrize("value", [None, "", "  ", "too-short", "x" * 44 + "!"])
def test_without_a_valid_encryption_key_there_is_no_box(value: str | None) -> None:
    configured = Settings(
        _env_file=None, secrets_encryption_key=SecretStr(value) if value is not None else None
    )
    assert secret_box(configured) is None
    named = [p for p in configured.unsafe_settings() if "SECRETS_ENCRYPTION_KEY" in p]
    assert len(named) == (1 if value and value.strip() else 0)  # wrong is a problem, unset is not
    assert value is None or not value.strip() or value not in str(named)


# ---------- adding a key ----------


def test_a_key_is_checked_with_the_provider_and_then_stored_encrypted(
    api: TestClient, world: World, calls: Calls, session_factory: sessionmaker[Session], secret: str
) -> None:
    res = add(api, world, "gemini", f"  {GEMINI_KEY}\n")
    assert res.status_code == 200, res.text
    assert res.json() == {"provider": "gemini", "model": "gemini-default", "note": None}
    assert calls.made == [("gemini", GEMINI_KEY, "gemini-default")]
    [row] = rows(session_factory)
    assert GEMINI_KEY not in row.encrypted_key
    assert SecretBox([secret]).open(row.encrypted_key, world.org_id, "gemini") == GEMINI_KEY
    assert row.created_by == world.owner.id
    with session_factory() as db:  # the check is an AI call like any other
        [usage] = db.scalars(select(LlmUsage))
        assert usage.feature == "ai_test" and usage.provider == "gemini"
        assert str(usage.org_id) == world.org_id


def test_several_providers_are_used_in_the_order_they_were_added(
    api: TestClient, world: World
) -> None:
    saved(api, world, "anthropic", CLAUDE_KEY)
    saved(api, world, "gemini", GEMINI_KEY, "gemini-other")
    saved(api, world, "groq", GROQ_KEY, "llama")
    body = listing(api, world)
    assert [(k["provider"], k["model"]) for k in body["keys"]] == [
        ("anthropic", "claude-default"), ("gemini", "gemini-other"), ("groq", "llama"),
    ]  # fmt: skip
    assert body["available"] is True
    assert {p["provider"]: p["default_model"] for p in body["providers"]} == {
        "gemini": "gemini-default", "anthropic": "claude-default", "groq": None, "openrouter": None,
    }  # fmt: skip
    assert [p["embeddings"] for p in body["providers"]] == [True, False, False, False]

    res = api.post(url(world, "/groq/main"), headers=world.owner.headers)
    assert res.status_code == 204
    assert [k["provider"] for k in listing(api, world)["keys"]] == ["groq", "anthropic", "gemini"]


def test_replacing_a_key_keeps_its_place(
    api: TestClient, world: World, session_factory: sessionmaker[Session], secret: str
) -> None:
    saved(api, world, "gemini", GEMINI_KEY)
    saved(api, world, "anthropic", CLAUDE_KEY)
    saved(api, world, "gemini", GEMINI_KEY + "-new", "gemini-newer")
    first, _ = rows(session_factory)
    assert (first.provider, first.model) == ("gemini", "gemini-newer")
    opened = SecretBox([secret]).open(first.encrypted_key, world.org_id, "gemini")
    assert opened == GEMINI_KEY + "-new"


def test_the_model_can_be_changed_without_typing_the_key_again(
    api: TestClient, world: World, calls: Calls
) -> None:
    saved(api, world, "gemini", GEMINI_KEY)
    res = add(api, world, "gemini", None, "gemini-newer")
    assert res.status_code == 200, res.text
    assert calls.made[-1] == ("gemini", GEMINI_KEY, "gemini-newer")  # checked with the stored key
    assert listing(api, world)["keys"][0]["model"] == "gemini-newer"


def test_a_first_key_must_come_with_a_key_and_a_model(
    api: TestClient, world: World, calls: Calls
) -> None:
    res = add(api, world, "gemini", None, "gemini-x")
    assert res.status_code == 422 and "key" in res.json()["detail"]
    res = add(api, world, "groq", GROQ_KEY)  # the server names no default Groq model
    assert res.status_code == 422 and "model" in res.json()["detail"]
    assert calls.made == []


@pytest.mark.parametrize(
    ("problem", "status", "words"),
    [
        (LLMAuthError("no"), 422, "rejected"),
        (LLMBadRequest("no"), 422, "model"),
        (LLMTimeout("slow"), 502, "Nothing was saved"),
        (LLMUnavailable("down"), 502, "Nothing was saved"),
    ],
)
def test_a_key_that_does_not_work_is_not_saved(
    api: TestClient,
    world: World,
    calls: Calls,
    session_factory: sessionmaker[Session],
    problem: LLMError,
    status: int,
    words: str,
) -> None:
    calls.fail["gemini"] = problem
    res = add(api, world, "gemini", GEMINI_KEY)
    assert res.status_code == status and words in res.json()["detail"]
    assert rows(session_factory) == [] and len(calls.made) == 1  # not retried
    assert "ai_key.saved" not in [e["action"] for e in audit_entries(api, world.owner, world.org_id)]


def test_a_failed_replacement_leaves_the_working_key(api: TestClient, world: World, calls: Calls) -> None:
    saved(api, world, "gemini", GEMINI_KEY)
    calls.fail["gemini"] = LLMAuthError("no")
    assert add(api, world, "gemini", "AIzaSy-a-mistyped-key", "other").status_code == 422
    assert listing(api, world)["keys"][0]["model"] == "gemini-default"


@pytest.mark.parametrize("problem", [LLMQuotaExhausted("spent"), LLMRateLimited("slow down")])
def test_a_key_whose_quota_is_spent_is_saved_with_a_note(
    api: TestClient, world: World, calls: Calls, problem: LLMError
) -> None:
    calls.fail["gemini"] = problem
    res = add(api, world, "gemini", GEMINI_KEY)
    assert res.status_code == 200 and "limit" in res.json()["note"]
    assert len(listing(api, world)["keys"]) == 1


def test_checking_keys_is_rate_limited(api: TestClient, world: World, settings: Settings) -> None:
    use(settings, ai_test_rate_limit_per_minute=1)
    saved(api, world, "gemini", GEMINI_KEY)
    assert add(api, world, "gemini", GEMINI_KEY).status_code == 429


def test_only_known_providers_are_accepted(api: TestClient, world: World, calls: Calls) -> None:
    assert add(api, world, "evil", GEMINI_KEY, "m").status_code == 422
    assert calls.made == []


# ---------- a key is never shown, echoed or logged ----------


@pytest.mark.parametrize(
    "body",
    [
        {"api_key": GEMINI_KEY, "model": "bad model name"},
        {"api_key": GEMINI_KEY, "model": "../../v1beta/other"},
        {"api_key": GEMINI_KEY, "model": "models/../other"},
        {"api_key": GEMINI_KEY, "model": "m" * 101},
        {"api_key": GEMINI_KEY, "model": 7},
        {"api_key": GEMINI_KEY, "model": "m", "surprise": 1},
        {"api_key": [GEMINI_KEY]},
        {"api_key": {"value": GEMINI_KEY}},
        {"api_key": GEMINI_KEY + " two words"},
        {"api_key": GEMINI_KEY + "\r\nX-Header: 1"},
        {"api_key": GEMINI_KEY * 20},
        {"api_key": GEMINI_KEY[:5]},
        [GEMINI_KEY],
    ],
)
def test_a_refused_request_does_not_echo_the_key(
    api: TestClient, world: World, calls: Calls, body: Any, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    res = api.put(url(world, "/gemini"), json=body, headers=world.owner.headers)
    assert res.status_code == 422, res.text
    assert GEMINI_KEY[:5] not in res.text and GEMINI_KEY[:5] not in caplog.text
    assert calls.made == []


def test_no_response_log_or_audit_entry_holds_a_key(
    api: TestClient, world: World, calls: Calls, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    answers = [add(api, world, "gemini", GEMINI_KEY), add(api, world, "anthropic", CLAUDE_KEY)]
    calls.fail["groq"] = LLMAuthError("no")
    answers.append(add(api, world, "groq", GROQ_KEY, "llama"))
    for path in ("ai", "ai/keys", "ai/usage", "audit-log"):
        answers.append(api.get(f"{API}/orgs/{world.org_id}/{path}", headers=world.owner.headers))
    assert [a.status_code for a in answers[-4:]] == [200, 200, 200, 200]
    everything = caplog.text + "".join(a.text for a in answers)
    assert not any(key in everything for key in KEYS)
    assert "encrypted" not in everything


def test_key_changes_are_audited_with_the_provider_and_model_only(
    api: TestClient, world: World
) -> None:
    saved(api, world, "gemini", GEMINI_KEY)
    saved(api, world, "anthropic", CLAUDE_KEY)
    api.post(url(world, "/anthropic/main"), headers=world.owner.headers)
    api.delete(url(world, "/gemini"), headers=world.owner.headers)
    log = [e for e in audit_entries(api, world.owner, world.org_id) if e["action"].startswith("ai_key")]
    assert [(e["action"], e["details"]) for e in reversed(log)] == [
        ("ai_key.saved", {"provider": "gemini", "model": "gemini-default", "replaced": False}),
        ("ai_key.saved", {"provider": "anthropic", "model": "claude-default", "replaced": False}),
        ("ai_key.made_main", {"provider": "anthropic"}),
        ("ai_key.removed", {"provider": "gemini"}),
    ]


# ---------- who may manage keys ----------


def test_only_admins_can_see_add_reorder_or_remove_keys(
    api: TestClient, world: World, person: PersonFactory, calls: Calls
) -> None:
    saved(api, world, "gemini", GEMINI_KEY)
    calls.made.clear()
    for role in ("viewer", "member"):
        who = person(f"{role}@example.com")
        join(api, world.org_id, who, role, world.owner.headers)
        assert api.get(url(world), headers=who.headers).status_code == 403
        assert add(api, world, "groq", GROQ_KEY, "m", who).status_code == 403
        assert api.post(url(world, "/gemini/main"), headers=who.headers).status_code == 403
        assert api.delete(url(world, "/gemini"), headers=who.headers).status_code == 403
        status = api.get(f"{API}/orgs/{world.org_id}/ai", headers=who.headers).json()
        assert status["configured"] is True and status["own_keys"] is True
    admin = person("admin@example.com")
    join(api, world.org_id, admin, "admin", world.owner.headers)
    assert add(api, world, "groq", GROQ_KEY, "m", admin).status_code == 200
    stranger = person("stranger@example.com")
    assert api.get(url(world), headers=stranger.headers).status_code == 404
    assert api.put(url(world, "/groq"), json={"api_key": GROQ_KEY, "model": "m"}).status_code == 401
    assert calls.keys == [GROQ_KEY]


def test_removing_a_key_removes_it(
    api: TestClient, world: World, session_factory: sessionmaker[Session]
) -> None:
    saved(api, world, "gemini", GEMINI_KEY)
    assert api.delete(url(world, "/gemini"), headers=world.owner.headers).status_code == 204
    assert rows(session_factory) == []
    assert api.delete(url(world, "/gemini"), headers=world.owner.headers).status_code == 404
    assert api.post(url(world, "/gemini/main"), headers=world.owner.headers).status_code == 404


def test_deleting_the_workspace_deletes_its_keys(
    api: TestClient, world: World, session_factory: sessionmaker[Session]
) -> None:
    saved(api, world, "gemini", GEMINI_KEY)
    res = api.delete(f"{API}/orgs/{world.org_id}", headers=world.owner.headers)
    assert res.status_code == 204 and rows(session_factory) == []


def test_a_server_without_an_encryption_key_says_so_and_works_as_before(
    api: TestClient, world: World, settings: Settings, calls: Calls
) -> None:
    use(settings, secrets_encryption_key=None)
    assert listing(api, world)["available"] is False
    res = add(api, world, "gemini", GEMINI_KEY)
    assert res.status_code == 503 and "SECRETS_ENCRYPTION_KEY" in res.json()["detail"]
    assert calls.made == []
    status = api.get(f"{API}/orgs/{world.org_id}/ai", headers=world.owner.headers).json()
    assert status["own_keys_available"] is False and status["missing"] == ["GEMINI_API_KEY"]


# ---------- whose key is used ----------


def ask_ai(client: TestClient, w: World) -> Response:
    return client.post(f"{API}/orgs/{w.org_id}/ai/test", headers=w.owner.headers)


def with_server_key(settings: Settings) -> Settings:
    return use(
        settings,
        gemini_api_key=SecretStr(SERVER_KEY),
        groq_api_key=SecretStr(SERVER_KEY),
        groq_model="server-llama",
    )


def test_each_workspace_runs_on_its_own_key(
    api: TestClient, world: World, person: PersonFactory, calls: Calls
) -> None:
    other = second_workspace(api, person)
    saved(api, world, "gemini", GEMINI_KEY)
    saved(api, other, "anthropic", CLAUDE_KEY)
    calls.made.clear()
    assert ask_ai(api, world).json()["provider"] == "gemini"
    assert ask_ai(api, other).json()["provider"] == "anthropic"
    assert calls.keys == [GEMINI_KEY, CLAUDE_KEY]
    assert [k["provider"] for k in listing(api, other)["keys"]] == ["anthropic"]


def test_a_workspace_with_its_own_key_never_uses_the_servers(
    api: TestClient, world: World, settings: Settings, calls: Calls
) -> None:
    with_server_key(settings)
    saved(api, world, "anthropic", CLAUDE_KEY)
    calls.made.clear()
    calls.fail["anthropic"] = LLMQuotaExhausted("spent")
    assert ask_ai(api, world).status_code == 429  # not answered by the server's Groq fallback
    assert calls.keys == [CLAUDE_KEY]
    body = api.get(f"{API}/orgs/{world.org_id}/ai", headers=world.owner.headers).json()
    assert body["provider"] == "anthropic" and body["fallbacks"] == []
    assert body["embeddings_configured"] is False  # the server's Gemini key is not borrowed
    assert calls.embedding_keys == []


def test_the_next_key_answers_when_the_first_is_out_of_quota(
    api: TestClient, world: World, calls: Calls
) -> None:
    saved(api, world, "gemini", GEMINI_KEY)
    saved(api, world, "anthropic", CLAUDE_KEY)
    body = api.get(f"{API}/orgs/{world.org_id}/ai", headers=world.owner.headers).json()
    assert (body["provider"], body["model"], body["fallbacks"]) == (
        "gemini", "gemini-default", ["anthropic"],
    )  # fmt: skip
    calls.made.clear()
    calls.fail["gemini"] = LLMQuotaExhausted("spent")
    res = ask_ai(api, world)
    assert res.status_code == 200 and res.json()["provider"] == "anthropic"
    assert calls.keys == [GEMINI_KEY, CLAUDE_KEY]


def test_without_any_key_the_answer_says_where_to_add_one(api: TestClient, world: World) -> None:
    res = ask_ai(api, world)
    assert res.status_code == 503
    assert "no AI key" in res.json()["detail"] and "Integrations" in res.json()["detail"]
    assert "GEMINI" not in res.text


def test_a_key_that_can_no_longer_be_decrypted_is_an_error_not_a_fallback_to_the_servers(
    api: TestClient, world: World, settings: Settings, calls: Calls
) -> None:
    saved(api, world, "gemini", GEMINI_KEY)
    calls.made.clear()
    for lost in (Fernet.generate_key().decode(), None):
        use(
            settings,
            secrets_encryption_key=SecretStr(lost) if lost else None,
            gemini_api_key=SecretStr(SERVER_KEY),
        )
        res = ask_ai(api, world)
        assert res.status_code == 503 and "can't be read" in res.json()["detail"]
    assert calls.made == []
    assert add(api, world, "gemini", None, "other").status_code == 503


def test_a_key_moved_to_another_workspace_does_not_open(
    api: TestClient,
    world: World,
    person: PersonFactory,
    session_factory: sessionmaker[Session],
    calls: Calls,
) -> None:
    other = second_workspace(api, person)
    saved(api, world, "gemini", GEMINI_KEY)
    with session_factory() as db:  # what someone who can write to the database might try
        db.execute(update(AiKey).values(org_id=uuid.UUID(other.org_id)))
        db.commit()
    calls.made.clear()
    assert ask_ai(api, other).status_code == 503 and calls.made == []


# ---------- the setup every feature reads ----------


def put_rows(
    factory_: sessionmaker[Session], secret: str, org: str, *keys: tuple[str, str, str]
) -> None:
    box = SecretBox([secret])
    with factory_() as db:
        for position, (provider, model, key) in enumerate(keys):
            db.add(
                AiKey(
                    org_id=uuid.UUID(org),
                    provider=provider,
                    model=model,
                    encrypted_key=box.seal(key, org, provider),
                    position=position,
                )
            )
        db.commit()


def setup_of(factory_: sessionmaker[Session], settings: Settings, org: str) -> AiSetup:
    with factory_() as db:
        return ai_setup(db, settings, uuid.UUID(org))


def test_the_setup_describes_the_workspaces_keys_without_opening_them(
    world: World, settings: Settings, secret: str, session_factory: sessionmaker[Session]
) -> None:
    nothing = setup_of(session_factory, settings, world.org_id)
    assert not nothing.ready and not nothing.own_keys and nothing.missing == ["GEMINI_API_KEY"]
    put_rows(
        session_factory, secret, world.org_id,
        ("groq", "llama", GROQ_KEY), ("gemini", "g", GEMINI_KEY),
    )  # fmt: skip
    lost = settings.model_copy(update={"secrets_encryption_key": None})
    setup = setup_of(session_factory, lost, world.org_id)
    assert setup.ready and setup.own_keys and setup.missing == []
    assert (setup.provider, setup.model, setup.fallbacks) == ("groq", "llama", ("gemini",))
    assert setup.embeddings


def test_the_search_index_uses_the_workspaces_gemini_key_wherever_it_stands(
    world: World,
    settings: Settings,
    secret: str,
    session_factory: sessionmaker[Session],
    calls: Calls,
) -> None:
    put_rows(
        session_factory, secret, world.org_id,
        ("groq", "llama", GROQ_KEY), ("gemini", "g", GEMINI_KEY),
    )  # fmt: skip
    configured = settings.model_copy(update={"gemini_api_key": SecretStr(SERVER_KEY)})
    with session_factory() as db:
        act_for_org(db, world.org_id)  # as a background job does
        llm = workspace_llm(db, configured, uuid.UUID(world.org_id), session_factory)
    assert llm.embedding_model == FakeEmbedder.model and calls.embedding_keys == [GEMINI_KEY]
    ctx = CallContext(feature="t", org_id=uuid.UUID(world.org_id))
    assert llm.generate(user_request(), ctx).text == "OK" and calls.keys == [GROQ_KEY]


def test_a_workspace_without_keys_gets_the_servers_service(
    world: World,
    settings: Settings,
    session_factory: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    servers = LLMService(FakeProvider())
    monkeypatch.setattr("app.services.llm.workspace.get_llm_service", lambda: servers)
    get = workspace_llm_getter(settings, session_factory)
    with session_factory() as db:
        assert get(db, uuid.UUID(world.org_id)) is servers

    def missing() -> LLMService:
        raise LLMNotConfigured(["GEMINI_API_KEY"])

    monkeypatch.setattr("app.services.llm.workspace.get_llm_service", missing)
    off = workspace_llm_getter(
        settings.model_copy(update={"secrets_encryption_key": None}), session_factory
    )
    with session_factory() as db:
        with pytest.raises(LLMNotConfigured, match="no AI key"):
            get(db, uuid.UUID(world.org_id))
        with pytest.raises(LLMNotConfigured, match="GEMINI_API_KEY"):
            off(db, uuid.UUID(world.org_id))


def test_the_service_is_reused_until_the_keys_change(
    world: World, settings: Settings, secret: str, session_factory: sessionmaker[Session], calls: Calls
) -> None:
    """Building the SDK clients is slow, so they are kept, but never past a change of the keys."""
    org = uuid.UUID(world.org_id)
    get = workspace_llm_getter(settings, session_factory)
    put_rows(session_factory, secret, world.org_id, ("groq", "llama", GROQ_KEY))
    with session_factory() as db:
        first = get(db, org)
        assert get(db, org) is first
        db.execute(update(AiKey).values(model="llama-2"))
        second = get(db, org)
        assert second is not first
        second.generate(user_request(), CallContext(feature="t", org_id=org))
        assert calls.made == [("groq", GROQ_KEY, "llama-2")]
        db.execute(delete(AiKey))
        with pytest.raises(LLMNotConfigured):
            get(db, org)
        assert org not in workspace._services  # a removed key doesn't stay in memory


def test_the_kept_services_are_bounded(
    world: World,
    settings: Settings,
    secret: str,
    session_factory: sessionmaker[Session],
    calls: Calls,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(workspace, "MAX_KEPT_SERVICES", 1)
    put_rows(session_factory, secret, world.org_id, ("groq", "llama", GROQ_KEY))
    org = uuid.UUID(world.org_id)
    with session_factory() as db:
        workspace_llm(db, settings, org, session_factory)
        workspace._services[uuid.uuid4()] = workspace._services.pop(org)  # someone else's
        workspace_llm(db, settings, org, session_factory)
    assert list(workspace._services) == [org]


# ---------- background work ----------


def unpin() -> None:
    """The shared helpers hand the API a ready-made service; these tests want the real choice."""
    app.dependency_overrides.pop(get_llm, None)
    app.dependency_overrides.pop(get_llm_getter, None)


@pytest.fixture
def review_env(
    api: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    settings: Settings,
) -> Iterator[Any]:
    e = make_review_env(
        api, world, fake_github, gh_client, session_factory, settings, gemini_api_key=None,
        gemini_model="gemini-default",
    )  # fmt: skip
    unpin()
    yield e


def test_a_review_runs_on_the_workspaces_own_key(review_env: Any, world: World, calls: Calls) -> None:
    client = review_env.client
    path = f"{API}/orgs/{world.org_id}/pull-requests/{review_env.prs[1]}/review"
    refused = client.post(path, headers=world.owner.headers)
    assert refused.status_code == 503 and "no AI key" in refused.json()["detail"]
    saved(client, world, "anthropic", CLAUDE_KEY)
    calls.made.clear()
    calls.text = review_json()
    assert client.post(path, headers=world.owner.headers).status_code in (200, 202)
    assert review_env.review().status == "ready", review_env.review().error
    assert set(calls.keys) == {CLAUDE_KEY}


def test_an_automatic_review_needs_a_key_of_the_workspaces_own_or_the_servers(
    review_env: Any, world: World, calls: Calls
) -> None:
    from tests.test_auto_review import SAME, hook, reviews, switch

    switch(review_env, True)
    assert "AI is not set up" in hook(review_env, "opened", sha=SAME)
    saved(review_env.client, world, "anthropic", CLAUDE_KEY)
    calls.text = review_json()
    assert "review" in hook(review_env, "reopened", sha=SAME)
    [review] = reviews(review_env)
    assert review.status == "ready"


@pytest.fixture
def index_env(
    api: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    settings: Settings,
) -> Any:
    e = make_env(
        api, world, fake_github, gh_client, session_factory, settings,
        {"app/main.py": "import os\n"},
    )  # fmt: skip
    unpin()
    return e


def index(client: TestClient, w: World, repo: Any) -> dict[str, Any]:
    path = f"{API}/orgs/{w.org_id}/repos/{repo}/index"
    assert client.post(path, headers=w.owner.headers).status_code == 202
    body: dict[str, Any] = client.get(path, headers=w.owner.headers).json()
    return body


def test_indexing_needs_a_gemini_key_and_otherwise_builds_the_map(
    index_env: Any, world: World, settings: Settings, calls: Calls
) -> None:
    client = index_env.client
    body = index(client, world, index_env.repo_id)
    assert body["status"] == "mapped" and "Gemini key" in body["error"]

    use(settings, gemini_api_key=SecretStr(SERVER_KEY))
    saved(client, world, "anthropic", CLAUDE_KEY)
    body = index(client, world, index_env.repo_id)
    assert body["status"] == "mapped" and "Gemini key" in body["error"]
    assert calls.embedding_keys == []  # the server's key is not used for a workspace with its own

    saved(client, world, "gemini", GEMINI_KEY)
    body = index(client, world, index_env.repo_id)
    assert body["status"] == "ready", body
    assert set(calls.embedding_keys) == {GEMINI_KEY}
    assert GEMINI_KEY not in json.dumps(body)


def test_a_key_removed_while_a_job_waits_fails_the_job_with_the_reason(
    review_env: Any, world: World, calls: Calls, settings: Settings
) -> None:
    from app.services.review.pipeline import run_review

    review = review_env.request().review
    get = workspace_llm_getter(settings, review_env.factory)
    outcome = run_review(
        review_env.factory, review_env.github, get, settings, review.id, review.run_id
    )
    assert outcome == "failed" and "no AI key" in (review_env.review().error or "")
    assert calls.made == []


def test_the_usage_page_shows_the_servers_daily_limit_only_to_workspaces_on_its_key(
    api: TestClient, world: World, settings: Settings
) -> None:
    use(settings, ai_daily_request_limit=20)
    path = f"{API}/orgs/{world.org_id}/ai/usage"
    assert api.get(path, headers=world.owner.headers).json()["daily_limit"] == 20
    saved(api, world, "gemini", GEMINI_KEY)
    assert api.get(path, headers=world.owner.headers).json()["daily_limit"] is None


def test_one_row_per_provider_even_when_two_admins_save_at_once(
    api: TestClient, world: World, session_factory: sessionmaker[Session], secret: str, calls: Calls
) -> None:
    """The other admin's row lands after this request looked and before it saves."""
    original = Stub.generate

    def generate(self: Stub, request: GenerationRequest, *, timeout: float) -> GenerationResult:
        put_rows(session_factory, secret, world.org_id, ("gemini", "theirs", GEMINI_KEY))
        return original(self, request, timeout=timeout)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(Stub, "generate", generate)
        assert add(api, world, "gemini", GEMINI_KEY + "-mine").status_code == 200
    with session_factory() as db:
        assert db.scalar(select(func.count()).select_from(AiKey)) == 1
    assert listing(api, world)["keys"][0]["model"] == "gemini-default"  # the last one to save wins


def test_two_first_saves_landing_together_end_as_one_row(
    api: TestClient, world: World, session_factory: sessionmaker[Session], secret: str, calls: Calls
) -> None:
    """The other admin's row lands between the last look and the insert: the unique index
    refuses the insert and the save becomes a replacement."""
    look = ai_keys._find
    looks: list[bool] = []

    def find(db: Session, org_id: uuid.UUID, provider: str) -> AiKey | None:
        row = look(db, org_id, provider)
        looks.append(row is not None)
        if len(looks) == 2:
            put_rows(session_factory, secret, world.org_id, ("gemini", "theirs", GEMINI_KEY))
        return row

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(ai_keys, "_find", find)
        assert add(api, world, "gemini", GEMINI_KEY + "-mine").status_code == 200
    assert looks == [False, False, True]
    assert len(rows(session_factory)) == 1
    assert listing(api, world)["keys"][0]["model"] == "gemini-default"


def test_changing_the_model_does_not_bring_back_a_key_removed_meanwhile(
    api: TestClient, world: World, session_factory: sessionmaker[Session], calls: Calls
) -> None:
    saved(api, world, "gemini", GEMINI_KEY)
    original = Stub.generate

    def generate(self: Stub, request: GenerationRequest, *, timeout: float) -> GenerationResult:
        with session_factory() as db:
            db.execute(delete(AiKey))
            db.commit()
        return original(self, request, timeout=timeout)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(Stub, "generate", generate)
        assert add(api, world, "gemini", None, "other").status_code == 409
    assert rows(session_factory) == []
