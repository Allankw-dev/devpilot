"""What a job needs to run. A worker has no web request, so it builds these for itself."""

from dataclasses import dataclass
from functools import lru_cache

from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.db.session import get_session_factory
from app.services.github.client import GitHubClient
from app.services.llm.workspace import LLMGetter, workspace_llm_getter


@dataclass
class JobResources:
    factory: sessionmaker[Session]
    github: GitHubClient
    get_llm: LLMGetter
    settings: Settings


@lru_cache
def _default() -> JobResources:
    settings = get_settings()
    factory = get_session_factory()
    return JobResources(
        factory, GitHubClient(settings), workspace_llm_getter(settings, factory), settings
    )


_override: JobResources | None = None


def resources() -> JobResources:
    return _override or _default()


def set_resources(value: JobResources | None) -> None:
    """For tests: run tasks against fakes."""
    global _override
    _override = value
