import os

# Before anything imports the app: a developer's .env may hold a real SENTRY_DSN, and errors the
# tests cause on purpose must not be reported to it.
os.environ["SENTRY_DSN"] = ""
