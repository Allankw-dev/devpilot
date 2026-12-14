"""Fill the throwaway database with made-up workspaces, and write down what the checks need to know.

Runs inside the API image (see compose.yml). It refuses to touch a database that has people in it.
"""

import json
import os
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import jwt
from sqlalchemy import create_engine, func, insert, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db import models as m
from app.main import app

WORKSPACES, PEOPLE_EACH = 60, 5
REPOS, PULLS, COMMITS, RUNS, ISSUES, FILES = 8, 40, 100, 40, 25, 150
RESULTS = Path("/results")
NOW = datetime.now(UTC)


def new_id(*parts: object) -> uuid.UUID:
    return uuid.uuid5(uuid.NAMESPACE_URL, "/".join(str(p) for p in parts))


def ago(hours: int) -> datetime:
    return NOW - timedelta(hours=hours)


def sha(*parts: object) -> str:
    return (new_id(*parts).hex * 2)[:40]


def workspace(w: int) -> tuple[dict[type, list[dict[str, Any]]], dict[str, Any]]:
    rows: dict[type, list[dict[str, Any]]] = {}

    def add(table: type, **values: Any) -> uuid.UUID:
        rows.setdefault(table, []).append(values)
        return values.get("id") or uuid.UUID(int=0)

    org, inst = new_id("org", w), new_id("inst", w)
    people = [new_id("user", w, p) for p in range(PEOPLE_EACH)]
    for p, person in enumerate(people):
        add(m.User, id=person, email=f"person{w}-{p}@example.com", display_name=f"Person {w}-{p}")
    add(m.Organization, id=org, name=f"Workspace {w}", slug=f"workspace-{w}", created_by=people[0])
    for p, person in enumerate(people):
        add(m.Membership, org_id=org, user_id=person, role="owner" if p == 0 else "member")
    add(
        m.GithubInstallation, id=inst, org_id=org, installation_id=1000 + w, account_id=5000 + w,
        account_login=f"company-{w}", account_type="Organization", last_synced_at=ago(1),
    )  # fmt: skip
    repos, pulls, reviewed = [], [], []
    for r in range(REPOS):
        repo, name = new_id("repo", w, r), f"company-{w}/service-{r}"
        url = f"https://github.com/{name}"
        repos.append(repo)
        add(
            m.Repository, id=repo, installation_id=inst, github_id=w * 100 + r, full_name=name, name=f"service-{r}",
            owner_login=f"company-{w}", default_branch="main", description="A made-up service", html_url=url,
            language="Python", pushed_at=ago(r),
        )  # fmt: skip
        add(
            m.RepositoryIndex, repo_id=repo, status="mapped", finished_at=ago(2), map_commit_sha=sha("map", w, r),
            mapped_at=ago(2), files_mapped=FILES,
        )  # fmt: skip
        for f in range(FILES):
            add(m.MappedFile, repo_id=repo, path=f"app/module_{f}.py")
            for n in (1, 2):
                if f >= n:
                    add(
                        m.CodeImport, id=new_id("import", w, r, f, n), repo_id=repo, path=f"app/module_{f}.py",
                        spec=f"app.module_{(f - 1) // n}", names="run", line=n, language="python",
                    )  # fmt: skip
        for n in range(1, PULLS + 1):
            pull, opened = new_id("pull", w, r, n), n % 4 != 0
            pulls.append(pull)
            add(
                m.PullRequest, id=pull, repo_id=repo, number=n, title=f"Change number {n}",
                state="open" if opened else "closed", merged=not opened, head_sha=sha("pull", w, r, n),
                author_login=f"dev{n % 7}", html_url=f"{url}/pull/{n}", gh_created_at=ago(n * 5), gh_updated_at=ago(n),
            )  # fmt: skip
            if n % 3 == 0:
                continue
            review = new_id("review", w, r, n)
            reviewed.append(pull)
            add(
                m.PullRequestReview, id=review, pr_id=pull, requested_by=people[n % PEOPLE_EACH], status="ready",
                queued_at=ago(n), started_at=ago(n), finished_at=ago(n), pr_updated_at=ago(n),
                head_sha=sha("pull", w, r, n), model="made-up", summary="A made-up review.", risk="medium",
                files_total=3, files_reviewed=3, input_tokens=1000, output_tokens=300,
            )  # fmt: skip
            for k in range(3):
                add(
                    m.ReviewFinding, id=new_id("finding", w, r, n, k), review_id=review,
                    file_path=f"app/module_{n + k}.py", start_line=5, end_line=8, category="bug",
                    severity=("high", "medium", "low")[k], confidence="medium", title="A made-up problem",
                    explanation="Words about the problem. " * 10, suggestion="Words about the fix.", origin="ai",
                )  # fmt: skip
        for n in range(COMMITS):
            add(
                m.Commit, id=new_id("commit", w, r, n), repo_id=repo, sha=sha("commit", w, r, n),
                message_headline=f"Commit {n}", author_login=f"dev{n % 7}", committed_at=ago(n * 3),
            )  # fmt: skip
        for n in range(RUNS):
            add(
                m.WorkflowRun, id=new_id("run", w, r, n), repo_id=repo, run_id=n + 1, name="CI", event="push",
                status="completed", conclusion="failure" if n % 5 == 0 else "success", head_branch="main",
                run_number=n + 1, gh_created_at=ago(n * 4), gh_updated_at=ago(n * 4),
            )  # fmt: skip
        for n in range(1, ISSUES + 1):
            add(
                m.Issue, id=new_id("issue", w, r, n), repo_id=repo, number=1000 + n, title=f"Issue {n}", state="open",
                html_url=f"{url}/issues/{1000 + n}", gh_created_at=ago(n * 6), gh_updated_at=ago(n * 2),
            )  # fmt: skip
    known = {
        "org": str(org),
        "people": [{"id": str(p), "email": f"person{w}-{i}@example.com"} for i, p in enumerate(people)],
        "repos": [str(r) for r in repos],
        "pulls": [str(p) for p in pulls[:40]],
        "reviewed": [str(p) for p in reviewed[:40]],
    }
    return rows, known


def attack_plan(first: dict[str, Any]) -> None:
    """The API's own description with real ids filled in, so the scan gets past "not found"."""
    ids = {
        "org_id": first["org"],
        "repo_id": first["repos"][0],
        "pr_id": first["reviewed"][0],
        "user_id": first["people"][1]["id"],
        "issue_id": str(new_id("issue", 0, 0, 1)),
        "run_pk": str(new_id("run", 0, 0, 0)),
        "finding_id": str(new_id("finding", 0, 0, 1, 0)),
        "installation_pk": str(new_id("inst", 0)),
        "provider": "gemini",
    }
    spec = app.openapi()
    paths: dict[str, Any] = {}
    for path, methods in spec["paths"].items():
        for name, value in ids.items():
            path = path.replace("{" + name + "}", value)
        kept = {}
        for method, details in methods.items():
            if method == "delete" and path.endswith((ids["org_id"], ids["installation_pk"])):
                continue  # these would remove what the rest of the scan is looking at
            asked = [p for p in details.get("parameters", []) if not (p["in"] == "path" and p["name"] in ids)]
            kept[method] = {**details, "parameters": asked}
        if kept:
            paths[path] = kept
    (RESULTS / "openapi.json").write_text(json.dumps({**spec, "paths": paths}), encoding="utf-8")
    token = jwt.encode(
        {
            "sub": first["people"][0]["id"], "email": first["people"][0]["email"], "aud": "authenticated",
            "iss": "http://signin.invalid/auth/v1", "exp": NOW + timedelta(hours=12),
        },
        os.environ["SUPABASE_JWT_SECRET"],
        algorithm="HS256",
    )  # fmt: skip
    (RESULTS / "attack.env").write_text(f"ZAP_AUTH_HEADER_VALUE=Bearer {token}\n", encoding="utf-8")


def main() -> None:
    engine = create_engine(get_settings().database_url)  # not through DATABASE_ROLE: it fills every workspace
    known, total = [], 0
    with Session(engine) as db:
        if db.scalar(select(func.count()).select_from(m.User)):
            raise SystemExit("This database already has people in it. Run `checks.ps1 clean` first.")
        for w in range(WORKSPACES):
            rows, about = workspace(w)
            for table, values in rows.items():
                db.execute(insert(table), values)
                total += len(values)
            known.append(about)
        db.commit()
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as db:
        db.exec_driver_sql("ANALYZE")
    (RESULTS / "world.json").write_text(json.dumps(known), encoding="utf-8")
    attack_plan(known[0])
    print(f"{WORKSPACES} workspaces, {WORKSPACES * PEOPLE_EACH} people, {total:,} rows")


if __name__ == "__main__":
    main()
