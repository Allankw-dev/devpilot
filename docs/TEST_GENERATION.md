# Test drafts

Ask DevPilot to draft a test file for one source file. The draft is grounded in that file and
cites its lines the same way answers do ([`ASK.md`](ASK.md)).

It is a **preview you read, never something DevPilot runs**. DevPilot reads the file from GitHub
and shows you proposed tests. It doesn't run them and has no sandbox to run them in (see the
roadmap). It writes nothing to the repository, opens no pull request and doesn't store the draft.
**Copy code** and **Copy as Markdown** put it on your clipboard. Running it is up to you, on your
own machine, after you have read it.
**Task history** records that a draft ran, but not the draft itself
([`TASK_HISTORY.md`](TASK_HISTORY.md)).

## Try it

1. Open a repository, then the **Files** tab, then a source file (Python, TypeScript, Go, Java
   and the other languages listed below).
2. Click **Draft tests**. Members, admins and owners see the button; viewers don't.
3. You get:
   - a suggested location for the test file, such as `tests/test_charge.py`, and the framework;
   - the complete test file as text, with **Copy code**;
   - what each test checks, citing the lines of the file that show that behaviour;
   - the assumptions it made (fixtures, fakes);
   - a **Check before running** box when there is something to look at twice (below);
   - the sources it cites, linking to the exact lines.

Only one draft is shown at a time. Closing it discards it, because nothing is saved.

The button isn't shown for files that are already tests, for documentation or configuration
(Markdown, JSON, YAML...), or for files whose names say they hold credentials. The API refuses
those too, before anything is read or any AI is used.

## How a draft is made

1. The file is read from GitHub at the default branch with the installation's read-only token
   (`GET /repos/{owner}/{repo}/contents/{path}`). That is the only GitHub call.
2. Lines that look like credentials are withheld before anything else sees the file (the same
   check as the file viewer). Binary, empty and very large files are refused.
3. If code search is set up (PostgreSQL with pgvector and an embedding model), the start of the
   file is used to find related indexed code in the same repository. A couple of existing test
   pieces go first, so the draft follows the project's style. Pieces of the file itself are left
   out, because the file is sent whole. Without code search the file alone is used; a draft
   doesn't need the repository to be indexed.
4. The model gets the file in numbered pieces of 60 lines, the related code, and the paths of
   existing test files, all wrapped as untrusted text (`untrusted()`, see [`AI.md`](AI.md)). It
   is told to use only what it was shown, to cite it, and to write tests that don't reach the
   network, start programs, delete files or read environment variables.
5. The server checks the answer before you see it:
   - **Citations:** a citation to a source the model wasn't given is removed, and the rest are
     renumbered in reading order.
   - **Names:** every function, class or method it says it tests is looked up in the file as a
     whole word. Names that aren't there are listed under **Check before running**.
   - **Location:** the suggested path must be a plain relative path inside the repository. It
     can't be the file under test or a name like `.env`. When it is unusable, no location is
     shown and a note says why. When a file with that path is already indexed, a note says to
     merge by hand.
   - **Syntax:** Python drafts are parsed with Python's own parser. Parsing doesn't import or run
     anything. Other languages aren't checked, and the draft says so.
   - **Risky calls:** code that starts other programs, runs code from a string, deletes files,
     contacts an address other than `localhost` or `example.com`, or reads environment variables
     is named under **Check before running**.
   - **Credentials:** lines of the draft that look like credentials are hidden too.

The draft's links to lines of the file under test point at the default branch, because that is
what was read. Links to related code point at the commit it was indexed at.

## Limits and settings

| What | Setting | Default |
|---|---|---|
| Drafts per person per minute | `TEST_DRAFT_RATE_LIMIT_PER_MINUTE` | 5 |
| Characters of the file sent to the model | `TEST_DRAFT_MAX_SOURCE_CHARS` | 40,000 |
| Characters of related code and existing tests | `TEST_DRAFT_MAX_CONTEXT_CHARS` | 12,000 |
| Output tokens (includes hidden reasoning) | `TEST_DRAFT_MAX_OUTPUT_TOKENS` | 16,384 |
| Characters of the draft shown | `TEST_DRAFT_MAX_CODE_CHARS` | 60,000 |

A draft takes a usage slot before the file is read, and counts toward the workspace's daily cap
(`AI_ORG_DAILY_REQUEST_LIMIT`). Usage shows up as **Test drafts** on the usage page. When only
the start of a long file fits, the draft says so.

Languages: C, C++, C#, Dart, Go, Groovy, Java, JavaScript, Kotlin, Lua, PHP, Python, R, Ruby,
Rust, Scala, shell, Svelte, Swift, TypeScript and Vue.

## The API

`POST /api/v1/orgs/{org_id}/repos/{repo_id}/test-draft` with `{"path": "billing/charge.py"}`.
Members and above. Answers:

- 200 with the draft;
- 400 for a path that isn't a plain relative path;
- 403 for viewers;
- 404 for a repository outside the workspace or a file GitHub doesn't have;
- 409 when the GitHub installation is suspended;
- 422 for a credential file, a test file, a file that isn't code, or a binary, empty or very
  large file;
- 429 when the rate limit or the daily cap is reached (with `Retry-After`);
- 502 or 503 when the AI provider fails.

## Not yet

- Running the tests. That needs a sandbox, and the sandbox needs a written threat model first.
- Coverage, and drafts for a whole folder or a pull request.
- Opening a pull request with the tests. That would be a write to GitHub, which needs explicit
  approval and is a separate decision.
- Syntax checks for languages other than Python.
