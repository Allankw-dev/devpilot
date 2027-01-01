import json
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict
from sqlalchemy.engine import make_url

from app.core.error_tracking import is_valid_dsn
from app.core.secrets import secret_box

# Passwords that ship in examples and default images. Fine on a laptop, never on a server.
_WEAK_DB_PASSWORDS = {"devpilot", "postgres", "password", "changeme", "admin", "secret"}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    product_name: str = "DevPilot AI"
    environment: str = "development"
    log_level: str = "INFO"

    # Error reports to Sentry (docs/ERROR_TRACKING.md). Unset: nothing is sent anywhere.
    sentry_dsn: SecretStr | None = None
    render_git_commit: str | None = None  # Render sets it; reports then name the deployed commit

    api_v1_prefix: str = "/api/v1"
    # NoDecode: accept plain "a,b" or a JSON list from env instead of forcing JSON
    cors_origins: Annotated[list[str], NoDecode] = [
        "http://localhost:3000",
        "http://localhost:3009",
        "http://127.0.0.1:3009",
    ]

    # Background jobs. "celery" needs a worker process (docs/INDEXING.md). "inline" runs jobs
    # inside the API process after the response: handy for a quick start and for tests, but
    # jobs are lost if the API restarts.
    job_backend: Literal["celery", "inline"] = "celery"

    # Code indexing (docs/INDEXING.md). The limits exist to cap embedding cost and memory.
    index_max_file_bytes: int = 200_000
    index_max_files: int = 3000
    index_max_chunks: int = 20_000
    index_max_archive_mb: int = 150
    index_max_runtime_seconds: int = 1800
    # Extra patterns to leave out of the index, on top of the built-in ones. Comma separated,
    # e.g. "docs/generated/*,*.snap". A bare name (no * or /) excludes any folder or file so named.
    index_exclude: Annotated[list[str], NoDecode] = []

    database_url: str = "postgresql+psycopg://devpilot@localhost:5432/devpilot"  # no password here
    # Run every database connection as this role (SET ROLE). It must be an unprivileged role (not a
    # superuser, not BYPASSRLS) for row-level security to apply; see docs/SECURITY.md.
    database_role: str | None = None
    db_connect_timeout_seconds: int = 5  # so a database that is down fails fast, not after minutes
    # A single SQL statement that runs longer than this is cancelled by PostgreSQL, so one slow
    # query can't hold a connection (and its locks) forever. 0 turns it off. Migrations don't
    # use it.
    db_statement_timeout_seconds: int = 60
    redis_url: str = "redis://localhost:6379/0"

    # Supabase Auth. SUPABASE_URL is public. Newer projects sign tokens with asymmetric
    # keys (verified via JWKS, no secret needed). The secret is only a legacy HS256 fallback.
    supabase_url: str | None = None
    supabase_jwt_audience: str = "authenticated"
    supabase_jwt_secret: SecretStr | None = None
    # Public. Lets people delete their own sign-in with their account (docs/PRIVACY.md). Unset: they
    # can't. The web app's setting of the same value is taken too, so one line in .env is enough.
    supabase_publishable_key: str | None = None
    next_public_supabase_publishable_key: str | None = None

    # GitHub App (setup: docs/GITHUB.md). All values come from the GitHub App's settings page.
    github_app_id: str | None = None
    github_app_slug: str | None = None
    github_client_id: str | None = None
    github_client_secret: SecretStr | None = None
    github_webhook_secret: SecretStr | None = None
    github_app_private_key: SecretStr | None = None  # PEM text; "\\n" is accepted for newlines
    github_app_private_key_path: str | None = None  # or a path to the .pem file (easier on Windows)
    github_api_url: str = "https://api.github.com"
    github_web_url: str = "https://github.com"
    github_api_version: str = "2022-11-28"

    webhook_delivery_retention_days: int = 7  # GitHub only allows redelivery for a few days

    # Encrypts the AI keys workspaces add themselves (docs/AI.md, "Workspace keys"). One or more
    # Fernet keys, comma separated: the first encrypts, all decrypt. Unset: they can't add any.
    secrets_encryption_key: SecretStr | None = None

    # AI (setup: docs/AI.md). Model names are deliberately required settings with no default:
    # providers retire and rename models, so a name baked into code goes stale silently.
    llm_provider: Literal["gemini", "anthropic", "groq", "openrouter"] = "gemini"
    embedding_provider: Literal["gemini"] = "gemini"
    llm_timeout_seconds: float = 60.0  # per provider call
    llm_max_attempts: int = 3  # calls per operation, retries included
    ai_daily_request_limit: int = 0  # provider's daily request limit, shown on the usage page
    # Cap on Ask, review and CI-analysis requests per organization per UTC day. 0 = no cap.
    ai_org_daily_request_limit: int = 0
    # An organization's AI tokens per UTC day, indexing included (docs/USAGE.md). 0 = no budget.
    ai_org_daily_token_limit: int = Field(default=0, ge=0)
    # AI provider calls running at once across every API server and worker. 0 = no cap.
    ai_max_concurrent_calls: int = Field(default=0, ge=0)
    ai_call_wait_seconds: float = Field(default=20.0, ge=0)  # wait for a free slot, then "busy"

    # Billing (docs/BILLING.md). "none": no plans, nothing is limited by plan (self-hosting).
    billing_provider: Literal["none", "paddle"] = "none"
    paddle_environment: Literal["sandbox", "production"] = "sandbox"
    paddle_api_key: SecretStr | None = None  # server only
    paddle_webhook_secret: SecretStr | None = None  # the notification destination's secret key
    paddle_client_token: str | None = None  # public by design: Paddle.js in the browser uses it
    paddle_webhook_tolerance_seconds: int = Field(default=300, ge=5)
    paddle_price_starter_monthly: str | None = None
    paddle_price_starter_yearly: str | None = None
    paddle_price_team_monthly: str | None = None
    paddle_price_team_yearly: str | None = None
    # What each plan allows. Change them here; Paddle only knows prices.
    plan_free_members: int = Field(default=3, ge=1)
    plan_free_repos: int = Field(default=1, ge=0)
    plan_free_daily_tokens: int = Field(default=100_000, ge=0)
    plan_free_daily_requests: int = Field(default=30, ge=0)
    plan_free_price_label: str = "Free"
    plan_starter_members: int = Field(default=5, ge=1)
    plan_starter_repos: int = Field(default=5, ge=0)
    plan_starter_daily_tokens: int = Field(default=300_000, ge=0)
    plan_starter_daily_requests: int = Field(default=300, ge=0)
    plan_starter_price_label: str = "$29 a month, or $290 a year"
    plan_team_members: int = Field(default=15, ge=1)
    plan_team_repos: int = Field(default=25, ge=0)
    plan_team_daily_tokens: int = Field(default=1_000_000, ge=0)
    plan_team_daily_requests: int = Field(default=1_500, ge=0)
    plan_team_price_label: str = "$99 a month, or $990 a year"
    llm_max_output_tokens: int = 4096
    embedding_dimensions: int = 768  # must match the pgvector column added with indexing

    # Asking questions about code (docs/ASK.md)
    ask_top_k: int = 12  # pieces of code given to the model
    ask_max_chunks_per_file: int = 3  # so one long README can't crowd out the code
    ask_max_context_chars: int = 28_000  # budget for those pieces (about 7k tokens)
    ask_max_output_tokens: int = 8192  # includes the model's hidden reasoning tokens
    ask_rate_limit_per_minute: int = 10  # per user
    ask_use_dependency_graph: bool = True  # add import facts to questions about dependencies
    ask_graph_max_files: int = 3  # best-matching files whose imports are looked up
    ask_graph_max_lines: int = 12  # import statements given to the model, as numbered sources
    ask_follow_up_turns: int = 3  # earlier questions and answers a conversation passes on; 0: none
    ask_follow_up_max_chars: int = 6000  # budget for them

    # Planning a GitHub issue (docs/PLANNING.md); code search and budgets reuse the ask_ settings
    issue_plan_rate_limit_per_minute: int = 5  # per user
    issue_plan_max_body_chars: int = 8000  # of the issue description given to the model
    issue_plan_max_output_tokens: int = 8192  # includes the model's hidden reasoning tokens

    # Test drafts for one file (docs/TEST_GENERATION.md); never run, never stored
    test_draft_rate_limit_per_minute: int = 5  # per user
    test_draft_max_source_chars: int = 40_000  # of the file under test given to the model
    test_draft_max_context_chars: int = 12_000  # of related code and existing tests
    test_draft_max_output_tokens: int = 16_384  # includes the model's hidden reasoning tokens
    test_draft_max_code_chars: int = 60_000  # of the drafted test file shown

    # Documentation drafts for one file (docs/DOC_GENERATION.md); never stored
    doc_draft_rate_limit_per_minute: int = 5  # per user
    doc_draft_max_source_chars: int = 40_000  # of the file given to the model
    doc_draft_max_context_chars: int = 8000  # of related code
    doc_draft_max_output_tokens: int = 16_384  # includes the model's hidden reasoning tokens

    # Pull request reviews (docs/REVIEWS.md)
    review_max_files: int = 40  # files whose diffs are sent to the model
    review_max_diff_chars: int = 60_000  # budget for those diffs (about 15k tokens)
    review_max_output_tokens: int = 8192  # includes the model's hidden reasoning tokens
    review_max_findings: int = 25
    review_rate_limit_per_minute: int = 5  # per user
    brief_comment_rate_limit_per_minute: int = Field(default=5, ge=1)  # per user

    # CI failure analysis (docs/CI.md)
    ci_max_jobs: int = 4  # failed jobs whose logs are read per run
    ci_max_log_bytes: int = 1_000_000  # the end of each job log is kept, up to this much
    ci_max_log_chars: int = 40_000  # budget for log text sent to the model, across all jobs
    ci_max_output_tokens: int = 4096  # includes the model's hidden reasoning tokens
    ci_rate_limit_per_minute: int = 5  # per user
    search_rate_limit_per_minute: int = 20  # per user; each search embeds the query (an AI call)
    index_rate_limit_per_minute: int = 5  # per user; starting an index (it embeds every file)
    ai_test_rate_limit_per_minute: int = 3  # per user; the admin's "Test connection" button
    # Invitations sent (or sent again) per admin per minute, and per workspace per UTC day. Each
    # may send an email, so these also protect your sender's reputation and email quota.
    invite_rate_limit_per_minute: int = Field(default=10, ge=1)
    invite_org_daily_limit: int = Field(default=50, ge=1)

    # Invitations (docs/INVITATIONS.md). Links point at the web app: WEB_APP_URL, or else the first
    # CORS origin.
    web_app_url: str | None = None
    invitation_expiry_days: int = Field(default=7, ge=1, le=30)
    # Email for invitations. Without SMTP_HOST and EMAIL_FROM nothing is emailed: the admin copies
    # the invitation link instead. Any SMTP service works (Resend: docs/INVITATIONS.md).
    smtp_host: str | None = None
    smtp_port: int = Field(default=587, ge=1, le=65535)
    smtp_security: Literal["starttls", "ssl", "none"] = "starttls"
    smtp_username: str | None = None
    smtp_password: SecretStr | None = None
    email_from: str | None = None  # e.g. DevPilot <invites@yourdomain.com>
    smtp_timeout_seconds: float = Field(default=10.0, gt=0, le=60)

    # Every signed-in request, per person per minute: reads (GET) and changes (everything else) are
    # counted apart. They stop a script or a stuck page from hammering the API. 0 turns one off.
    api_read_rate_limit_per_minute: int = 600
    api_write_rate_limit_per_minute: int = 120
    # Largest request body accepted. GitHub sends webhook payloads of up to 25 MB.
    max_request_body_bytes: int = 1_000_000
    webhook_max_body_bytes: int = 26_214_400

    gemini_api_key: SecretStr | None = None
    gemini_model: str | None = None
    gemini_embedding_model: str | None = None

    anthropic_api_key: SecretStr | None = None
    anthropic_model: str | None = None
    groq_api_key: SecretStr | None = None
    groq_model: str | None = None
    groq_base_url: str = "https://api.groq.com/openai/v1"
    openrouter_api_key: SecretStr | None = None
    openrouter_model: str | None = None
    openrouter_base_url: str = "https://openrouter.ai/api/v1"

    def github_private_key(self) -> str | None:
        inline = (
            self.github_app_private_key.get_secret_value().strip()
            if self.github_app_private_key
            else ""
        )
        if inline:
            return inline.replace("\\n", "\n")
        path = self._github_key_file()
        return path.read_text(encoding="utf-8") if path else None

    def _github_key_file(self) -> Path | None:
        """The key file, when the path names a file.

        Docker Desktop turns a mistyped bind source into an empty folder, so a path that isn't a
        file counts as no key rather than a crash.
        """
        text = (self.github_app_private_key_path or "").strip()
        return Path(text) if text and Path(text).is_file() else None

    def github_missing_settings(self) -> list[str]:
        """Names (never values) of required GitHub settings that are not set."""

        def blank(value: str | SecretStr | None) -> bool:
            text = value.get_secret_value() if isinstance(value, SecretStr) else (value or "")
            return not text.strip()

        missing = [
            name
            for name, value in (
                ("GITHUB_APP_ID", self.github_app_id),
                ("GITHUB_APP_SLUG", self.github_app_slug),
                ("GITHUB_CLIENT_ID", self.github_client_id),
                ("GITHUB_CLIENT_SECRET", self.github_client_secret),
                ("GITHUB_WEBHOOK_SECRET", self.github_webhook_secret),
            )
            if blank(value)
        ]
        if blank(self.github_app_private_key) and self._github_key_file() is None:
            missing.append("GITHUB_APP_PRIVATE_KEY_PATH")
        return missing

    def llm_missing_settings(self) -> list[str]:
        """Names (never values) of settings the selected generation provider still needs."""

        def blank(value: str | SecretStr | None) -> bool:
            text = value.get_secret_value() if isinstance(value, SecretStr) else (value or "")
            return not text.strip()

        if self.llm_provider == "anthropic":
            pairs = (
                ("ANTHROPIC_API_KEY", self.anthropic_api_key),
                ("ANTHROPIC_MODEL", self.anthropic_model),
            )
        elif self.llm_provider == "groq":
            pairs = (
                ("GROQ_API_KEY", self.groq_api_key),
                ("GROQ_MODEL", self.groq_model),
            )
        elif self.llm_provider == "openrouter":
            pairs = (
                ("OPENROUTER_API_KEY", self.openrouter_api_key),
                ("OPENROUTER_MODEL", self.openrouter_model),
            )
        else:
            pairs = (("GEMINI_API_KEY", self.gemini_api_key), ("GEMINI_MODEL", self.gemini_model))
        return [name for name, value in pairs if blank(value)]

    def embedding_missing_settings(self) -> list[str]:
        def blank(value: str | SecretStr | None) -> bool:
            text = value.get_secret_value() if isinstance(value, SecretStr) else (value or "")
            return not text.strip()

        return [
            name
            for name, value in (
                ("GEMINI_API_KEY", self.gemini_api_key),
                ("GEMINI_EMBEDDING_MODEL", self.gemini_embedding_model),
            )
            if blank(value)
        ]

    @property
    def sentry_dsn_value(self) -> str | None:
        """The DSN, or None when it is unset or left empty."""
        return (self.sentry_dsn.get_secret_value().strip() or None) if self.sentry_dsn else None

    @property
    def is_production(self) -> bool:
        return self.environment.strip().lower() in {"production", "prod"}

    def unsafe_settings(self) -> list[str]:
        """Settings that are fine on a laptop but unsafe on a server. The API refuses to start in
        production while any remain. Each entry names the setting, never its value."""
        problems: list[str] = []
        if any(o.strip() == "*" for o in self.cors_origins):
            problems.append("CORS_ORIGINS contains '*': list the web app's exact origin instead")
        secret = self.secrets_encryption_key
        if secret and secret.get_secret_value().strip() and secret_box(self) is None:
            problems.append("SECRETS_ENCRYPTION_KEY is not a valid key (docs/AI.md)")
        dsn = self.sentry_dsn_value
        if dsn and not is_valid_dsn(dsn):
            problems.append("SENTRY_DSN is not a valid DSN (docs/ERROR_TRACKING.md)")
        if not self.is_production:
            return problems

        if dsn and is_valid_dsn(dsn) and not dsn.startswith("https://"):
            problems.append("SENTRY_DSN is not https://")

        if any(o.strip() != "*" and not o.startswith("https://") for o in self.cors_origins):
            problems.append("CORS_ORIGINS has an origin that is not https://")
        if self.log_level.strip().upper() == "DEBUG":
            problems.append("LOG_LEVEL is DEBUG: use INFO or WARNING in production")
        if not self.supabase_url or not self.supabase_url.startswith("https://"):
            problems.append("SUPABASE_URL is missing or not https://")
        if self.database_url.startswith("postgresql") and not self.database_role:
            problems.append(
                "DATABASE_ROLE is not set, so row-level security may be skipped (docs/SECURITY.md)"
            )
        try:
            password = make_url(self.database_url).password
        except Exception:
            password = None
        if self.database_url.startswith("postgresql") and (
            not password or str(password).lower() in _WEAK_DB_PASSWORDS
        ):
            problems.append("DATABASE_URL uses a missing or well-known password")
        webhook = self.github_webhook_secret
        if webhook is not None and 0 < len(webhook.get_secret_value()) < 20:
            problems.append("GITHUB_WEBHOOK_SECRET is shorter than 20 characters")
        if self.db_statement_timeout_seconds <= 0:
            problems.append("DB_STATEMENT_TIMEOUT_SECONDS is off")
        if self.smtp_host and self.smtp_security == "none":
            problems.append("SMTP_SECURITY is none: the SMTP password would be sent unencrypted")
        if self.web_app_url and not self.web_app_url.strip().startswith("https://"):
            problems.append("WEB_APP_URL is not https://")
        return problems

    @property
    def web_base_url(self) -> str:
        """Where links into the web app (invitations) point."""
        base = self.web_app_url or (self.cors_origins[0] if self.cors_origins else "")
        return base.strip().rstrip("/")

    @property
    def email_configured(self) -> bool:
        return bool(self.smtp_host and self.email_from)

    @property
    def supabase_issuer(self) -> str | None:
        return f"{self.supabase_url.rstrip('/')}/auth/v1" if self.supabase_url else None

    @property
    def supabase_jwks_url(self) -> str | None:
        issuer = self.supabase_issuer
        return f"{issuer}/.well-known/jwks.json" if issuer else None

    @field_validator("cors_origins", "index_exclude", mode="before")
    @classmethod
    def split_origins(cls, v: object) -> object:
        if isinstance(v, str):
            value = v.strip()
            if value.startswith("["):
                return json.loads(value)
            return [o.strip() for o in value.split(",") if o.strip()]
        return v

    @field_validator("database_url", mode="before")
    @classmethod
    def use_psycopg(cls, v: object) -> object:
        """Hosts such as Render hand out `postgresql://` (or `postgres://`) URLs, which SQLAlchemy
        would open with psycopg2, which isn't installed. Point them at psycopg 3."""
        if isinstance(v, str):
            value = v.strip()
            for prefix in ("postgres://", "postgresql://"):
                if value.startswith(prefix):
                    return "postgresql+psycopg://" + value[len(prefix) :]
            return value
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()
