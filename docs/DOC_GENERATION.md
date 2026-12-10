# Documentation drafts

Ask DevPilot to draft documentation for one source file: an overview of what the file is for,
and a doc comment for each important function, class, method, type or constant. The draft cites
the file's lines the same way answers do ([`ASK.md`](ASK.md)).

It is a **preview you read**. DevPilot reads the file from GitHub and shows you the draft. It
writes nothing to the repository, opens no pull request and doesn't store the draft. Each comment
has a **Copy** button, and **Copy as Markdown** copies the whole draft for a README, a wiki or a
pull request description.
**Task history** records that a draft ran, but not the draft itself
([`TASK_HISTORY.md`](TASK_HISTORY.md)).

## Try it

1. Open a repository, then the **Files** tab, then a source file (the same languages as
   [test drafts](TEST_GENERATION.md), test files included).
2. Click **Draft docs**. Members, admins and owners see the button; viewers don't.
3. You get:
   - an overview of the file, citing its lines;
   - for each name: its kind, a one-line summary, and a doc comment in the file's style (a Python
     docstring, JSDoc for JavaScript and TypeScript, `//` lines for Go, `///` for Rust and C#,
     Javadoc or KDoc for Java and Kotlin, `#` lines for shell, Ruby and R, `--` lines for Lua);
   - **line N** next to each name, which jumps to that line in the viewer below;
   - a **Check before using** box when there is something to look at twice (below);
   - the sources it cites.

Only one draft is shown at a time, test or docs: starting one closes the other. Closing a draft
discards it, because nothing is saved.

## How a draft is made

The file is read and sent the same way as for test drafts ([`TEST_GENERATION.md`](TEST_GENERATION.md),
"How a draft is made", steps 1 to 4). The file is read live from the default branch, and
credential-looking lines are withheld first. Related indexed code is added when code search is
set up; a draft doesn't need the repository to be indexed.

The model is told to document only behaviour it can see, to skip names that already have a good
doc comment, and to return only the comment text, with no code.

The server then checks the answer:

- **Citations:** a citation to a source the model wasn't given is removed, and the rest are
  renumbered in reading order.
- **Where each name is:** the line comes from the server's own search of the file, never from
  the model. The search prefers a line that defines the name (`def parse`, `export const parse =`,
  `func (p *Parser) Parse(`, `pub fn parse`) over a line that only mentions it, and a top-level
  definition over a method with the same name. `Parser.parse` is the first `parse` defined after
  `class Parser`. A name that isn't in the file is listed under **Check before using**.
- **Only a comment:** each doc comment must be nothing but a comment in the file's language, so
  pasting it can't add code. A Python docstring must parse as one string literal (Python's own
  parser is used; nothing is imported or run). A `/* */` block must close only at its end. Line
  comments must all start with the language's comment marker. A comment that fails is shown with
  a warning border and a note.
- **Credentials:** lines of the draft that look like credentials are hidden too.

## Limits and settings

| What | Setting | Default |
|---|---|---|
| Drafts per person per minute | `DOC_DRAFT_RATE_LIMIT_PER_MINUTE` | 5 |
| Characters of the file sent to the model | `DOC_DRAFT_MAX_SOURCE_CHARS` | 40,000 |
| Characters of related code | `DOC_DRAFT_MAX_CONTEXT_CHARS` | 8,000 |
| Output tokens (includes hidden reasoning) | `DOC_DRAFT_MAX_OUTPUT_TOKENS` | 16,384 |

A draft takes a usage slot before the file is read, and counts toward the workspace's daily cap
(`AI_ORG_DAILY_REQUEST_LIMIT`). Usage shows up as **Documentation drafts** on the usage page.
A draft has at most 40 entries.

## The API

`POST /api/v1/orgs/{org_id}/repos/{repo_id}/doc-draft` with `{"path": "billing/charge.py"}`.
Members and above. The answers are the same as for test drafts, except that test files are
accepted:

- 200 with the draft;
- 400 for a path that isn't a plain relative path;
- 403 for viewers;
- 404 for a repository outside the workspace or a file GitHub doesn't have;
- 409 when the GitHub installation is suspended;
- 422 for a credential file, a file that isn't code, or a binary, empty or very large file;
- 429 when the rate limit or the daily cap is reached (with `Retry-After`);
- 502 or 503 when the AI provider fails.

## Not yet

- Drafts for a whole folder, or a README for a folder.
- Opening a pull request with the comments added. That would be a write to GitHub, which needs
  explicit approval and is a separate decision.
- Telling apart names that already have a doc comment; the model is only asked to skip them.
