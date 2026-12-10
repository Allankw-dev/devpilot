# Pull request reviews

An AI review of a pull request: what it changes, how risky it is, and a list of findings (bugs, security
risks, performance problems, missing error handling). Each finding names a file, the lines, a severity, an
explanation, a suggested fix and a confidence.

**Nothing is posted to GitHub.** DevPilot's GitHub app is read-only, and a review needs a person to decide
what to do with it. Use **Copy as Markdown** to paste a review into a GitHub comment yourself.

## Try it

1. Sync GitHub (**Sync now**) so your pull requests appear.
2. Open **Code Reviews** and click **Review** on one.
3. It goes Queued, then Reviewing, then shows the summary, a risk level and the findings. Click a
   file name to open those exact lines on GitHub.
4. **Dismiss** a finding you don't agree with. It stays hidden for everyone (use **Show dismissed**
   to see it, **Restore** to bring it back).

Members, admins and owners can start a review. Viewers can read reviews and dismissals are not
available to them. Reviews need the worker running (`docs/INDEXING.md`), or `JOB_BACKEND=inline`.

## How a review is made

1. DevPilot fetches the pull request's title, description and changed files from GitHub (needs the
   app's *Pull requests: read* permission, which it already has).
2. It chooses what to review: source code first, then tests, config and docs, within a file and size budget.
   Lockfiles, generated and binary files are skipped. Deleted files are only listed.
3. The diff is shown to the model with the **new file's line numbers**, so it can cite exact lines.
4. DevPilot checks every finding against the real diff (below) before storing it.

## What is checked

- A finding for a file that is not in the diff is **dropped**: the model cannot point at something it was
  not shown.
- A finding whose lines are not in the changed code becomes a **file-level** finding instead of
  pretending to be on a line that doesn't exist. A range that is partly outside is trimmed.
- Duplicates (same place, same kind of problem) collapse to the most severe. At most
  `REVIEW_MAX_FINDINGS` are kept, worst first.
- The review says plainly what it covered ("Reviewed 18 of 52 changed files. Not reviewed: ...").

## Credentials

- **Credential-looking lines are never sent to the AI.** Any diff line that looks like a key, token or
  password (added, removed or unchanged) is replaced before the model sees the diff. A private key
  is replaced whole, even when GitHub's hunk shows only part of its body (a rotated key), and the pull
  request's title and description are checked the same way. A removed key
  matters too: deleting a leaked key from the code does not revoke it. Added ones are also reported by
  DevPilot itself as a **security finding** (marked "found by the credential scanner") with the line
  number.
- Files that usually hold secrets (`.env`, `*.pem`, `id_rsa`, `credentials.json`, ...) are not read at
  all. If a pull request adds or changes one, that is flagged too.
- The scan covers every changed file, even ones the review budget leaves out.
- A pull request with a possible credential is never rated "low risk".

## Limits

- It sees the diff, not the whole codebase. Where code it can't see decides the question, it should say so
  and use low confidence. Treat findings as leads to check, not verdicts.
- It cannot run your code or tests, and says nothing about test results.
- Large pull requests are partly reviewed (see the note under the review). Review big ones in pieces.
- Each review is a single request to the model. Re-running costs tokens again; if the pull request
  hasn't changed since the last review, the stored one is shown instead (use **Re-run** to force it).
- Descriptions and code are treated as untrusted text and wrapped so the model reads them as data. This
  reduces prompt-injection risk but doesn't remove it. The model can only produce text: nothing it says
  is executed or sent anywhere.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `REVIEW_MAX_FILES` | 40 | files whose diffs are sent to the model |
| `REVIEW_MAX_DIFF_CHARS` | 60000 | size budget for those diffs (about 15k tokens) |
| `REVIEW_MAX_OUTPUT_TOKENS` | 8192 | review size, including the model's hidden reasoning |
| `REVIEW_MAX_FINDINGS` | 25 | findings kept per review |
| `REVIEW_RATE_LIMIT_PER_MINUTE` | 5 | reviews one person can start a minute (see `docs/USAGE.md`) |

## Cancelling

`POST /api/v1/orgs/{org}/pull-requests/{pr}/review/cancel` stops the latest review of a pull request
while it is queued or running (member and above; audited as `review.cancelled`). A queued review
never starts. A running one stops before the AI call or, if the call is already under way, throws
its result away instead of saving it. Cancelling twice answers 200, cancelling a finished review
answers 409, and a cancelled review can be started again with **Review**. In the app, **Cancel** appears next to
"Reviewing…" in the list and on the review page, for members and above.

## Changed files

Below the review, **Show changed files** shows each changed file with its diff. Every open finding
is marked on the lines it is about: an amber edge on the lines, then the finding's severity and
title after them. A file with findings opens by itself. Findings about the whole file, or about
lines outside the diff, are listed at the top of the file.

- **Read live, never stored.** The diff is read from GitHub when you click, through
  `GET /api/v1/orgs/{org}/pull-requests/{pr}/files`, and cached in your browser for 5 minutes.
  DevPilot keeps no copy and writes nothing. Everyone in the workspace can see it, viewers
  included, like the review itself.
- **Credentials stay hidden.** A line that looks like a credential is replaced before it leaves the
  server, whether it was added or removed. A private key block is hidden from its first line to its
  last. A DevPilot member may not have access to the repository on GitHub, so the viewer never
  shows more than the review is allowed to. The page says how many lines were hidden.
- **Size limits:**
  - at most 300 files;
  - 2,000 lines per file and 15,000 lines in all, with longer files cut and later files left out;
  - 1,000 characters per line.

  Binary and very large files have no diff (GitHub sends none). Each case is said on the page,
  with a link to the pull request's files on GitHub.
- **Line numbers.** Each line shows its old and new line number. Findings use the new ones. If the
  pull request changed after the review, the page says some findings may point at lines that
  have moved.

## Troubleshooting

| You see | Likely cause |
|---|---|
| Stuck on "Queued…" | worker not running, or it can't reach Redis |
| "GitHub denied access to this pull request" | the app needs *Pull requests: read*, or the repository is no longer shared |
| "cut off before the JSON was complete" | raise `REVIEW_MAX_OUTPUT_TOKENS` |
| "AI isn't set up on the server yet" | fill in `GEMINI_API_KEY` and `GEMINI_MODEL` (`docs/AI.md`) |
| 503 "high demand" from Google | busy: wait and click Retry |
| No pull requests listed | click **Sync now** on the GitHub section |
