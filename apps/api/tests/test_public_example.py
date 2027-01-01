"""The example review anyone can open without signing in (`/example` in the web app).

The shop, the change and the findings are made up and written here. Everything else on that page is what the
API really answers: this test sends the change through the same routes as a real pull request and compares the
answers with the file the page is built from, so the example can't show what DevPilot doesn't do.

After changing something here or in the routes, write the file again (from `apps/api`):

    $env:WRITE_EXAMPLE = "1"; python -m pytest tests/test_public_example.py; Remove-Item Env:WRITE_EXAMPLE
"""

import json
import os
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.models import CodeImport, MappedFile, PullRequest, RepositoryIndex
from app.services.github.client import GitHubClient
from app.services.indexing.languages import language_of
from app.services.indexing.relationships import extract_imports, names_column
from tests.conftest import World
from tests.github_helpers import FakeGitHub, make_pr_file
from tests.review_helpers import finding, make_review_env, review_json
from tests.test_pr_impact import index

PAGE_DATA = Path(__file__).resolve().parents[2] / "web" / "lib" / "example-review.json"
ORG, REPO_ID, PR_ID, REVIEW_ID = "example", "example-shop", "example-pull", "example-review"

# The shop before the change: what each file imports. Nothing else about them matters here.
SHOP: dict[str, list[str]] = {
    "src/lib/time.ts": [],
    "src/lib/db.ts": [],
    "src/auth/session.ts": ["../lib/db", "../lib/time"],
    "src/auth/cookies.ts": ["cookie", "../lib/time"],
    "src/api/login.ts": ["../auth/session", "../auth/cookies"],
    "src/api/logout.ts": ["../auth/cookies"],
    "src/api/users.ts": ["../auth/session"],
    "src/api/billing.ts": ["../auth/session", "../orders/invoice"],
    "src/api/admin.ts": ["../auth/session"],
    "src/orders/invoice.ts": ["../lib/db", "../lib/time"],
    "src/orders/reminder.ts": ["../lib/time"],
    "src/api/orders.ts": ["../orders/reminder"],
    "src/reports/daily.ts": ["../lib/time"],
    "tests/time.test.ts": ["../src/lib/time"],
    "tests/cookies.test.ts": ["../src/auth/cookies"],
    "tests/invoice.test.ts": ["../src/orders/invoice"],
    "README.md": [],
}

SESSION = """@@ -1,16 +1,16 @@
 import { db } from "../lib/db";
-import { HOUR } from "../lib/time";
+import { DAY } from "../lib/time";
 export async function readSession(id: string) {
   const session = await db.sessions.find(id);
   if (!session) return null;
-  if (session.expires < Date.now()) return null;
+  if (session.expires > Date.now()) return null;
   return session.user;
 }
 
 export async function startSession(user: User) {
   const id = crypto.randomUUID();
-  const expires = Date.now() + 24 * HOUR;
+  const expires = Date.now() + 30 * DAY;
   await db.sessions.add({ id, user, expires });
   return id;
 }"""

COOKIES = """@@ -1,11 +1,11 @@
 import { serialize } from "cookie";
-import { HOUR } from "../lib/time";
+import { DAY } from "../lib/time";
 
 export function sessionCookie(id: string) {
   return serialize("session", id, {
     httpOnly: true,
     secure: true,
-    maxAge: (24 * HOUR) / 1000,
+    maxAge: 30 * DAY,
   });
 }"""

LOGIN = """@@ -4,9 +4,9 @@ import { sessionCookie } from "../auth/cookies";
 export async function login(form: FormData) {
   const user = await checkPassword(form);
   if (!user) return failed("Wrong email or password");
 
   const id = await startSession(user);
   return redirect("/", {
     cookie: sessionCookie(id),
-    message: "Signed in for today",
+    message: "Signed in for 30 days",
   });"""

TIME = """@@ -1,2 +1,3 @@
 export const MINUTE = 60 * 1000;
 export const HOUR = 60 * MINUTE;
+export const DAY = 24 * HOUR;"""

README = """@@ -12,3 +12,3 @@
 ## Signing in
 
-You stay signed in for one day.
+You stay signed in for 30 days."""

CHANGE = [
    make_pr_file("README.md", README, deletions=1),
    make_pr_file("src/api/login.ts", LOGIN, deletions=1),
    make_pr_file("src/auth/cookies.ts", COOKIES, deletions=2),
    make_pr_file("src/auth/session.ts", SESSION, deletions=3),
    make_pr_file("src/lib/time.ts", TIME),
]

SUMMARY = (
    "People stay signed in for 30 days instead of one. On the way, the check for expired sessions was turned "
    "around: it now refuses everyone who just signed in and accepts sessions that have run out. Four other files "
    "rely on that check. The cookie gets its lifetime in the wrong unit."
)
FINDINGS = [
    finding(
        "src/auth/session.ts", 6, 6, category="bug", severity="high", confidence="high",
        title="The expiry check is the wrong way round",
        explanation="`session.expires > Date.now()` is true for every session that is still valid, so "
        "`readSession` returns null for people who just signed in. Sessions that have expired get through.",
        suggestion="Turn the comparison back: `if (session.expires < Date.now()) return null;`",
    ),
    finding(
        "src/auth/cookies.ts", 8, 8, category="bug", severity="medium", confidence="high",
        title="The cookie’s lifetime is in milliseconds, but maxAge counts seconds",
        explanation="`DAY` is 86,400,000 milliseconds. The old line divided by 1000, the new one doesn’t, so this "
        "asks the browser to keep the cookie a thousand times too long: about 82 years.",
        suggestion="Divide again: `maxAge: (30 * DAY) / 1000`",
    ),
    finding(
        "src/api/login.ts", 8, 8, category="bug", severity="medium", confidence="medium",
        title="startSession can be called without a user",
        explanation="`checkPassword` returns null when the password is wrong. `startSession(user)` would then save "
        "a session that belongs to nobody.",
        suggestion="Check that there is a user before starting the session.",
    ),
]  # fmt: skip


def import_rows(path: str, specs: list[str]) -> list[dict[str, Any]]:
    """What indexing stores about a file, read from real import lines by the same code."""
    text = "\n".join(f'import {{ x }} from "{spec}";' for spec in specs)
    language = language_of(path)
    return [
        {
            "path": path,
            "language": language,
            "spec": i.spec,
            "names": names_column(i.names),
            "line": i.line,
        }
        for i in extract_imports(text, language)
    ]


def test_the_public_example_is_what_the_api_answers(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    gh_settings: Settings,
) -> None:
    env = make_review_env(client, world, fake_github, gh_client, session_factory, gh_settings)
    env.set_pr(
        1, title="Keep people signed in for 30 days", files=CHANGE, head_sha="e6a41d7" + "0" * 33
    )
    index(env)
    with session_factory() as db:
        pr = db.get(PullRequest, env.prs[1])
        assert pr is not None
        repo_id = pr.repo_id
        db.query(CodeImport).filter_by(repo_id=repo_id).delete()
        db.query(MappedFile).filter_by(repo_id=repo_id).delete()
        db.add_all(MappedFile(repo_id=repo_id, path=p) for p in SHOP)
        db.add_all(
            CodeImport(repo_id=repo_id, **row)
            for p, specs in SHOP.items()
            for row in import_rows(p, specs)
        )
        db.execute(
            update(RepositoryIndex)
            .where(RepositoryIndex.repo_id == repo_id)
            .values(map_commit_sha="4c9b2f0" + "0" * 33)
        )
        db.commit()
    env.script(review_json(FINDINGS, summary=SUMMARY, risk="high"))
    assert env.run() == "ready"

    base = f"/api/v1/orgs/{world.org_id}/pull-requests/{env.prs[1]}"

    def answer(part: str) -> Any:
        response = client.get(base + part, headers=world.owner.headers)
        assert response.status_code == 200, response.text
        return response.json()

    row, review, brief = answer(""), answer("/review"), answer("/brief")
    impact, files = answer("/impact"), answer("/files")

    # Who, when and where: this pull request exists nowhere, and no model was asked.
    row |= {
        "id": PR_ID, "repository_id": REPO_ID, "repository": "example/shop", "number": 42, "author": "maya",
        "title": "Keep people signed in for 30 days", "html_url": "", "updated_at": None,
    }  # fmt: skip
    row["review"] |= {"id": REVIEW_ID, "finished_at": None}
    review |= {
        "id": REVIEW_ID, "pull_request_id": PR_ID, "model": None, "input_tokens": 0, "output_tokens": 0,
        "queued_at": None, "finished_at": None,
    }  # fmt: skip
    for number, found in enumerate(review["findings"], start=1):
        found["id"] = f"example-{number}"
    files["files_url"] = ""
    now = {"row": row, "review": review, "brief": brief, "impact": impact, "files": files}

    if os.environ.get("WRITE_EXAMPLE"):
        PAGE_DATA.write_text(
            json.dumps(now, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n"
        )
    assert json.loads(PAGE_DATA.read_text(encoding="utf-8")) == now, (
        "run it with WRITE_EXAMPLE=1 (see the top)"
    )

    # What the page says about it.
    assert [f["path"] for f in brief["files"] if f["look_first"]] == [
        "src/auth/session.ts", "src/auth/cookies.ts", "src/api/login.ts", "src/lib/time.ts",
    ]  # fmt: skip
    first = brief["files"][0]
    assert (first["total"], first["tests"], first["worst"]) == (4, 0, "high")
    assert [(f["file"], f["start_line"]) for f in review["findings"]] == [
        ("src/auth/session.ts", 6), ("src/api/login.ts", 8), ("src/auth/cookies.ts", 8),
    ]  # fmt: skip
