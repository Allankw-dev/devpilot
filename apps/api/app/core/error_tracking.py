"""Reports unexpected errors to Sentry when SENTRY_DSN is set (docs/ERROR_TRACKING.md).

DevPilot holds other people's code, prompts and tokens, so nothing is sent unless it is named here:

- Reports come from the log: every `logger.error` and `logger.exception` line, which is where
  crashed requests and jobs already end up. Sentry's own hooks into FastAPI, SQLAlchemy, the AI
  libraries and so on stay off; they would collect headers, bodies, queries and prompts, and would
  add headers to calls to GitHub and the AI providers.
- `only_safe_fields` then builds the report from scratch: the kind of error, where in the code it
  happened, the route's pattern and the request id. The error's message stays in the server log
  (search it for the request id), except for a few wordings of Python's own about code, not data.
"""

from __future__ import annotations

import logging
import re
from typing import TYPE_CHECKING, Any, Literal

import sentry_sdk
from sentry_sdk.integrations.atexit import AtexitIntegration
from sentry_sdk.integrations.dedupe import DedupeIntegration
from sentry_sdk.integrations.logging import LoggingIntegration
from sentry_sdk.utils import Dsn

from app.core.request_context import get_request_id
from app.version import __version__

if TYPE_CHECKING:
    from sentry_sdk.types import Event, Hint

    from app.core.config import Settings

logger = logging.getLogger(__name__)

Service = Literal["api", "worker"]

MESSAGE_KEPT_OUT = "(message kept out of Sentry; see the server log)"
# What Python itself says about broken code: only names from the code and types can be in it. The
# whole message must match, because a library can put anything in, say, a TypeError.
_NAME = r"'[\w.]{1,80}'"
_ABOUT_CODE = re.compile(
    "|".join(
        (
            rf"{_NAME} object has no attribute {_NAME}",
            rf"(type object|module) {_NAME} has no attribute {_NAME}",
            rf"{_NAME} object is not (subscriptable|iterable|callable)",
            rf"unsupported operand type\(s\) for [^\w\s]{{1,3}}: {_NAME} and {_NAME}",
            rf"[\w.<>]{{1,80}}\(\) missing \d+ required [a-z -]+ arguments?: "
            rf"{_NAME}(,? (and )?{_NAME})*",
            rf"name {_NAME} is not defined",
            rf"No module named {_NAME}",
            r"(list|tuple|string) index out of range",
            r"division by zero",
            r"maximum recursion depth exceeded",
        )
    )
)
_EVENT_FIELDS = (
    "event_id",
    "timestamp",
    "platform",
    "level",
    "logger",
    "environment",
    "release",
    "sdk",
)
_FRAME_FIELDS = ("filename", "module", "function", "lineno", "in_app")


def is_valid_dsn(dsn: str) -> bool:
    try:
        Dsn(dsn)
    except ValueError:  # BadDsn is one; a bad port or host raises a plain one
        return False
    return True


def start_error_tracking(settings: Settings, service: Service) -> bool:
    """Switch reporting on for this process. False when no usable SENTRY_DSN is set."""
    dsn = settings.sentry_dsn_value
    if dsn is None:
        return False
    if not is_valid_dsn(dsn):
        logger.warning("SENTRY_DSN is not a valid DSN, so errors are not reported")
        return False

    release = f"devpilot@{__version__}"
    if settings.render_git_commit:
        release += f"+{settings.render_git_commit[:12]}"
    sentry_sdk.init(
        dsn=dsn,
        environment=settings.environment,
        release=release,
        before_send=only_safe_fields,
        default_integrations=False,
        integrations=[
            # Only errors, and only as error reports: `level` would send every log line.
            LoggingIntegration(level=None, breadcrumb_level=None, event_level=logging.ERROR),
            DedupeIntegration(),
            AtexitIntegration(callback=lambda _pending, _timeout: None),
        ],
        # only_safe_fields drops all of this too; not collecting it is cheaper and a second lock.
        data_collection={"stack_frame_variables": False, "frame_context_lines": 0},
        max_breadcrumbs=0,
        auto_session_tracking=False,
        send_client_reports=False,
        spotlight=False,
    )
    sentry_sdk.get_global_scope().set_tag("service", service)
    return True


def only_safe_fields(event: Event, hint: Hint) -> Event | None:
    """A new report with only the fields named in this file. If this fails, Sentry's library drops
    the report, so a surprise here can lose a report but never leak one."""
    source: dict[str, Any] = dict(event)
    safe: dict[str, Any] = {name: source[name] for name in _EVENT_FIELDS if name in source}

    tags = {"service": (source.get("tags") or {}).get("service")}
    tags["request_id"] = get_request_id()
    safe["tags"] = {name: value for name, value in tags.items() if value}

    errors = (source.get("exception") or {}).get("values") or []
    if errors:
        safe["exception"] = {"values": [_safe_error(error) for error in errors]}

    record = hint.get("log_record")
    if isinstance(record, logging.LogRecord):
        route = getattr(record, "route", None)
        if isinstance(route, str):
            safe["transaction"] = route
        # Our own messages are fixed text with placeholders. Other libraries may build theirs
        # from data, so for those the logger's name has to do.
        if record.name.startswith("app.") and isinstance(record.msg, str):
            safe["logentry"] = {"message": record.msg}
    return safe  # type: ignore[return-value]


def _safe_error(error: dict[str, Any]) -> dict[str, Any]:
    message = error.get("value")
    builtin = error.get("module") in (None, "builtins")
    about_code = builtin and isinstance(message, str) and _ABOUT_CODE.fullmatch(message)
    safe: dict[str, Any] = {
        "type": error.get("type"),
        "module": error.get("module"),
        "value": message if about_code else MESSAGE_KEPT_OUT,
    }
    frames = (error.get("stacktrace") or {}).get("frames") or []
    if frames:
        safe["stacktrace"] = {
            "frames": [{k: frame[k] for k in _FRAME_FIELDS if k in frame} for frame in frames]
        }
    return safe
