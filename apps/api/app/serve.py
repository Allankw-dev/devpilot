"""Prepare the database, then start the API: `python -m app.serve`.

For hosts that can't run a step before each deploy, such as Render's free plan (render.free.yaml).
It runs `app.db.prepare` (safe to repeat) and, only if that worked, replaces itself with uvicorn
started exactly as the Dockerfile's CMD starts it, so uvicorn receives the stop signal directly.
"""

from __future__ import annotations

import os

from app.db import prepare

# The Dockerfile's CMD; tests/test_render_blueprint.py keeps the two identical.
UVICORN = [
    "uvicorn",
    "app.main:app",
    "--host",
    "0.0.0.0",  # inside the container; the host decides what reaches it
    "--port",
    "8000",
    "--no-server-header",
    "--no-access-log",
]


def main() -> int:
    status = prepare.main()
    if status != 0:
        return status
    os.execvp(UVICORN[0], UVICORN)  # does not return


if __name__ == "__main__":
    raise SystemExit(main())
