import logging

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.error_tracking import start_error_tracking
from app.core.logging import configure_logging
from app.core.middleware import (
    REQUEST_ID_HEADER,
    BodySizeLimitMiddleware,
    RequestContextMiddleware,
    RequestIdMiddleware,
)
from app.version import __version__

logger = logging.getLogger(__name__)


async def invalid_request(_request: Request, exc: Exception) -> JSONResponse:
    """FastAPI's 422 without `input`: it would send back what was posted, which may be a secret."""
    assert isinstance(exc, RequestValidationError)
    errors = [{k: v for k, v in e.items() if k != "input"} for e in exc.errors()]
    return JSONResponse({"detail": jsonable_encoder(errors)}, status_code=422)


class UnsafeSettingsError(RuntimeError):
    """The API was started in production with settings that are only fit for a laptop."""


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)
    problems = settings.unsafe_settings()
    if problems and settings.is_production:
        raise UnsafeSettingsError(
            "Refusing to start with ENVIRONMENT=production. Fix: " + "; ".join(problems)
        )
    for problem in problems:
        logger.warning("Unsafe setting (allowed outside production): %s", problem)
    start_error_tracking(settings, "api")

    # The interactive docs are for development; a production API doesn't advertise its routes.
    docs = not settings.is_production
    app = FastAPI(
        title=settings.product_name,
        version=__version__,
        docs_url="/docs" if docs else None,
        redoc_url="/redoc" if docs else None,
        openapi_url="/openapi.json" if docs else None,
    )
    # Innermost: a body that is too large is refused before any route reads it, and the refusal
    # still gets a request id, security headers and CORS headers from the layers around it.
    app.add_middleware(
        BodySizeLimitMiddleware,
        max_bytes=settings.max_request_body_bytes,
        path_limits={f"{settings.api_v1_prefix}/webhooks/github": settings.webhook_max_body_bytes},
    )
    # Added next, so it sits inside CORS: error responses and security headers still get CORS
    # headers, and the browser can read the request id.
    app.add_middleware(RequestContextMiddleware, hsts=settings.is_production)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", REQUEST_ID_HEADER],
        expose_headers=[REQUEST_ID_HEADER],
    )
    # Outermost: CORS answers preflight requests itself, so the request id (and the security
    # headers) for those come from here. Every other response already has them from inside.
    app.add_middleware(RequestIdMiddleware, hsts=settings.is_production)
    app.add_exception_handler(RequestValidationError, invalid_request)
    app.include_router(api_router, prefix=settings.api_v1_prefix)
    return app


app = create_app()
