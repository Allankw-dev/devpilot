import json
import logging
import sys
from datetime import UTC, datetime

from app.core.request_context import get_request_id


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "ts": datetime.fromtimestamp(record.created, tz=UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        request_id = get_request_id()
        if request_id:  # lets one request be followed through every line it caused
            payload["request_id"] = request_id
        http = getattr(record, "http", None)
        if isinstance(http, dict):
            payload["http"] = http
        audit = getattr(record, "audit", None)
        if isinstance(audit, dict):
            payload["audit"] = audit
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


class _WithoutUrlQueries(logging.Filter):
    """Cuts the query off every address in a log line. A signed link carries its secret there."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(_without_query(arg) for arg in record.args)
        return True


def _without_query(arg: object) -> object:
    text = str(arg)
    return text.split("?", 1)[0] if text.startswith(("http://", "https://")) else arg


_without_url_queries = _WithoutUrlQueries()
_HTTP_CLIENT_LOGGERS = ("httpx", "httpx2")  # each logs the full address of every request


def hide_url_queries() -> None:
    for name in _HTTP_CLIENT_LOGGERS:
        logging.getLogger(name).addFilter(_without_url_queries)  # adding it again changes nothing


def configure_logging(level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(level.upper())
    hide_url_queries()
