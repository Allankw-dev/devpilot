# Code indexing and search

Indexing builds two things for a repository, in this order:

1. The **dependency map**: which files import which. It needs no AI, no key and no quota. The
   Dependencies tab, the impact of a pull request and the merge brief work from it.
2. The **AI search index**: searchable pieces of code, so a question like "where is auth handled?"
   finds the right code without sending whole repositories to an AI model.

## Try it

1. For AI search, make sure AI is set up (`docs/AI.md`), including `GEMINI_EMBEDDING_MODEL`. Without it
   you get the dependency map.
2. Start the **worker** (below), or set `JOB_BACKEND=inline` to run jobs inside the API instead.
3. Open **Repositories**, open a repository, and click **Index** on its Overview tab.
4. When it says "N chunks", open **Code Search** in the sidebar.

Members, admins and owners can index and search. Viewers can see index status only.

## The worker

Indexing and GitHub syncs run as background jobs on a Celery worker, using Redis as the queue
(`docker compose up -d` starts Redis). Run it in its own terminal, from `apps/api` with the
virtual environment active:

```powershell
# Windows (the default process pool does not work on Windows, so use solo)
celery -A app.jobs.celery_app worker --loglevel=info --pool=solo
```

```bash
# Linux / macOS
celery -A app.jobs.celery_app worker --loglevel=info --concurrency=4
```

Restart the worker after changing code or `.env`. If jobs sit in "Queued" the worker is not
running or cannot reach Redis.

**No worker?** Set `JOB_BACKEND=inline` in `.env`. Jobs then run inside the API process right after
the response. That is fine for trying things out, but a job is lost if the API restarts and a
long index occupies a server thread. Use the worker for anything real. After a short problem (a rate
limit, an outage) the API tries a job again by itself, after 1, 2 and 4 minutes. If it restarts in
between, the job keeps saying "Queued": cancel it, or start it again after half an hour.

## What happens during an index run

1. The job is claimed atomically, so a duplicate or stale delivery does nothing.
2. The repository snapshot (default branch tip) is downloaded as one archive and read in memory.
   It is never written to disk and nothing in it is executed. Files are filtered (below).
3. The dependency map is built from the import statements and replaces the old one in one transaction:
   readers see the old map or the new one, never half. This happens before the AI provider is contacted.
4. For AI search the same commit is downloaded once more, split into chunks, and each chunk is embedded.
   Progress is saved in batches. If the run is interrupted (rate limit, crash, timeout) the next run
   continues where it stopped. An automatic retry does not build the map again unless the branch moved.
5. Re-indexing is cheap: each file's content hash is remembered and unchanged files are skipped.
   Only changed files cost embedding tokens. Files removed from the repository are removed from the index.

Failures that may pass (AI rate limit, GitHub outage) are retried automatically with growing delays,
up to 6 times. Failures that will not pass (wrong API key, no access) stop with a message in the table.

## When AI can't be used

The map does not wait for AI:

| Situation | What happens |
|---|---|
| AI isn't set up on the server | only the map is built; the index is `mapped` and says why. The API log names the missing settings |
| The workspace has AI keys of its own, but none for Gemini | only the map is built, and the index says a Gemini key is needed |
| the workspace's AI requests for today are used up | the same; no AI request is counted |
| the provider refuses partway (rate limit, spent quota, wrong key) | the index is `queued` again or `failed`, and the new map is kept |
| the repository needs more than `INDEX_MAX_CHUNKS` | the index is `failed`, and the new map is kept |

A finished AI search index is kept when a later run builds only the map: it answers from the older commit, and
each source links to the commit it was read at. The API reports both: `mapped_at`, `mapped_files` and
`map_commit_sha` for the map, `searchable` for AI search.

## What is stored

Chunk text, its file path and line range, a symbol name where one was found, and its embedding vector.
This is repository content. It is removed when the repository or the GitHub connection is removed, and
it is only ever returned to members of the organization that owns the repository.

## Dependency graph

The dependency map records which files import which, for Python, JavaScript and TypeScript
(`app/services/indexing/relationships.py`). Only the import text is stored (`app.db.models`, `./api`),
never the code around it. Nothing is executed: Python is parsed, not run, and JavaScript is scanned.

Which file an import points at is worked out when the graph is read (`graph.py`), not stored, because
adding or deleting a file changes what an older import means. Two read-only routes serve it to any
member of the organization, viewers included:

- `GET /orgs/{org}/repos/{repo}/graph`: the most depended-on files, the outside packages in use, files
  that import each other in a circle, and counts.
- `GET /orgs/{org}/repos/{repo}/graph/file?path=...`: what one file imports, which files import it, and
  every file that could be affected if it changes, directly or through other files, nearest first.

What it cannot see: other languages, imports built at run time, and path aliases other than `@/` and `~/`
(they are listed as external packages). A file in an unread language answers `analyzed: false`, so an empty
list is never mistaken for "nothing depends on this". In a Python package, an outside package with the name
of a file there is linked to that file (Django's `proj/celery.py`); the standard library is not. The impact list is evidence from import statements,
not a guarantee of what will break. Python's standard library shows up among the external packages, because
an import statement alone cannot tell `os` from `fastapi`.

The files of the map are in `mapped_files` and their imports in `code_imports`. Indexes made before migration
0019 keep their graph; one that had failed or been cancelled counts as incomplete until it is indexed again.

## What is left out

Never indexed:
- dependencies and build output: `node_modules`, `vendor`, `dist`, `build`, `target`, `.venv`, `.next`, ...
- lockfiles, minified files, source maps, images, fonts, archives, binaries, notebooks
- files that usually hold credentials: `.env` (but `.env.example` is fine), `*.pem`, `*.key`,
  `id_rsa*`, `*.tfstate`, `*.tfvars`, `credentials.json`, `.npmrc`, ...
- files over `INDEX_MAX_FILE_BYTES`, empty files, binary or non-UTF-8 files, unknown file types

Dropped before embedding: any chunk that looks like a credential (private key blocks, AWS, GitHub,
Google, Anthropic, Slack, Stripe, npm, GitLab and Hugging Face keys, JWTs and bearer tokens, passwords in
connection URLs, and `password = "..."` or `AWS_SECRET_ACCESS_KEY=...` style assignments). The table shows
how many. A file is checked as a whole before it is cut into chunks, so every chunk holding part of a
private key is dropped, not only the one with its first line. A file with a withheld line is read
again when the check changes (`SECRETSCAN_VERSION`), so chunks stored under an older check are
replaced; other files keep what is stored. The same detector protects review diffs and CI logs
(`app/services/indexing/secretscan.py`).
This is a safety net, not a guarantee: still keep real secrets out of repositories.

Add your own exclusions with `INDEX_EXCLUDE` (comma separated):

```
INDEX_EXCLUDE=docs/generated,*.snap,legacy
```

A bare name (`legacy`) excludes any folder or file with that name. `docs/generated` excludes that folder.
`*.snap` is a pattern on the file name or path.

## Limits (cost and memory protection)

| Setting | Default | If exceeded |
|---|---|---|
| `INDEX_MAX_FILES` | 3000 | the run fails and says so |
| `INDEX_MAX_CHUNKS` | 20000 | the run fails before paying for the rest |
| `INDEX_MAX_FILE_BYTES` | 200000 | that file is skipped |
| `INDEX_MAX_ARCHIVE_MB` | 150 | download stops, run fails (unpacked size is capped at 6x this) |
| `INDEX_MAX_RUNTIME_SECONDS` | 1800 | the run pauses and continues automatically |
| `INDEX_RATE_LIMIT_PER_MINUTE` | 5 | starting another index that minute is refused (429); per person, map-only ones included |
| `AI_ORG_DAILY_REQUEST_LIMIT` | 0 (no cap) | starting an index counts as one AI request for the workspace that day; once they are used up, only the map is built |
| `AI_ORG_DAILY_TOKEN_LIMIT` | 0 (no budget) | each embedding batch reserves its tokens; when the workspace's day is spent the run stops with a message, keeping the files already saved |

For a too-big repository, add exclusions rather than raising limits.

## How code is split

Python is split with the real parser into functions, classes and methods (decorators and leading
comments stay with their function). Markdown splits on headings. Other languages use a layout heuristic
that starts a new piece at an unindented line after a blank line. Small neighbours are packed together
and large pieces are cut with a little overlap. Line numbers are exact, so results can link to
`path#L10-L42`. Each indexed file also records the commit it was read at, and results link to that commit,
not the branch, so the lines stay the ones that were indexed. Parser-based splitting for more languages (tree-sitter) is a possible upgrade.

## Which embedding model

`gemini-embedding-001` and `gemini-embedding-2` both work, but they are called differently and
DevPilot handles that for you:

- Every chunk is sent as its own input. (`gemini-embedding-2` merges everything in one input into a
  single vector, so a batch sent as one list gets one vector back: that gives the error
  "asked for N embeddings but received 1".)
- `gemini-embedding-001` is told the task with `task_type`. `gemini-embedding-2` takes no `task_type`;
  the task goes into the text (`title: none | text: ...` for code, `task: code retrieval | query: ...`
  for questions).

## Changing the embedding model

Vectors from different models can not be compared. If you change `GEMINI_EMBEDDING_MODEL`, click
**Re-index** on each repository: everything is re-embedded automatically when the model differs.

The database column is 768 dimensions and `EMBEDDING_DIMENSIONS` must stay 768. Using a model or
size that does not fit needs a new migration and re-indexing every repository.

## Cancelling

`POST /api/v1/orgs/{org}/repos/{repo}/index/cancel` stops an index that is queued or running.
Whoever may start an index (member and above) may stop one, and it is written to the audit log
(`repository.index_cancelled`).

- A queued index never starts: a worker that picks the message up later finds it was cancelled and
  does nothing.
- A running index stops at its next check (before each batch is sent for embedding, and again
  before results are written). Batches already saved stay saved, so **Re-index** continues from them.
- Cancelling twice is fine and answers 200. Cancelling an index that has already finished answers
  409. The status shows as `cancelled`; a cancelled index can be started again.
- In the app: a **Cancel** button appears next to a queued or running index on the repository overview, for members and above.
- A cancel and the final save cannot overlap: on PostgreSQL the last check locks the row until the
  result is committed, so you get either "cancelled" or "finished", never a mix.

## Troubleshooting

| You see | Likely cause |
|---|---|
| Stuck on "Queued…" | worker not running, or it cannot reach Redis |
| "AI search isn't set up on this server" | the API log names the missing settings: fill in `.env`, restart the API and the worker |
| "rejected the API key" | wrong key, or the key cannot use that embedding model |
| "wrong vector size" | the embedding model does not return 768 dimensions |
| "GitHub denied access" | the GitHub App needs Contents: read, or the repo is no longer shared with it |
| "more than N indexable files" | add `INDEX_EXCLUDE` entries |
| 503 "job queue is not reachable" | Redis is down: `docker compose up -d` |
