# Pull request reviews

An AI review of a pull request: what it changes, how risky it is, and a list of findings (bugs, security
risks, performance problems, missing error handling). Each finding names a file, the lines, a severity, an
explanation, a suggested fix and a confidence.

**A review is never posted to GitHub.** It needs a person to decide what to do with it. Use **Copy as
Markdown** to paste a review into a GitHub comment yourself. The one thing DevPilot can post is the merge
brief, and only when a person confirms it (see "Posting the brief to GitHub" below).

How many known bugs a review catches, and how often it finds fault with good code, is measured in
[`REVIEW_SCORE.md`](REVIEW_SCORE.md).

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
3. The diff is shown to the model with the **new file's line numbers**, so it can cite exact lines. Unchanged
   lines that the diff leaves out are named, so the model doesn't take them for missing.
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
- A pull request with no file the review can read (only lockfiles, generated or binary files) gets no risk level.
  It says **Not reviewed**, because nothing is known about whether it is safe.

## Limits

- It sees the diff, not the whole codebase. A question that only code it can't see can answer belongs in the
  **Not assessed** note under the review, not in a finding. Treat findings as leads to check, not verdicts.
- It is told to report only what can really go wrong, not improvements to code that works. That means fewer
  false alarms and can also mean a real problem is left out; [`REVIEW_SCORE.md`](REVIEW_SCORE.md) measures both.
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

## Automatic reviews

An admin can have every pull request in a repository reviewed without anyone clicking **Review**:
open the repository, and under **Automatic reviews** click **Turn on**. It is off for every
repository until an admin turns it on (`PUT /api/v1/orgs/{org}/repos/{repo}/auto-review` with
`{"enabled": true}`; audited as `repository.auto_review_changed`). Members and viewers see whether it
is on but cannot change it.

When it is on, GitHub's `pull_request` webhook starts a review when a pull request is **opened**,
**reopened** or marked **ready for review**, and again when new commits are pushed to it
(**synchronize**). Other actions (edited, labelled, closed and so on) don't.

- **Drafts and closed pull requests are skipped.** Marking a draft ready for review starts one.
- **Nothing is posted to GitHub.** An automatic review is the same as one a person starts: it is stored
  in DevPilot, checked against the real diff, and marked **automatic** in the list and on the review.
- **Each one uses one of the workspace's daily AI requests** (`AI_ORG_DAILY_REQUEST_LIMIT`, or the plan's
  cap with billing on). There is no person behind it, so the per-person rate doesn't apply. When the
  cap is reached the review is skipped and the webhook is still recorded; nothing retries it later, so
  start it by hand the next day if you want it.
- **New commits replace a review still running on the old ones**: the running review is cancelled
  and a new one starts. A review still waiting in the queue is left alone, because it reads the latest
  code when it starts. Code whose latest review finished is not reviewed again: closing and reopening
  a pull request, or marking a reviewed draft ready, uses no AI request unless there are new commits.
  The commit decides this, not GitHub's "last updated" time, so the commit being reviewed is saved as
  soon as a review starts.
- **Events can arrive together or out of order.** Events for one repository's pull requests are taken one at
  a time, a late event never puts older data back and starts a review only for code that has none, and a person clicking **Review** at the same moment as
  an event gets one review, not two.
- **On a public repository anyone can open a pull request**, so strangers can use up the workspace's
  daily AI requests. The daily cap is the limit; leave this off for public repositories if that matters.
- It needs the AI provider set up (`docs/AI.md`). Without it the event is recorded and no review starts.
- The audit log shows each one as started by DevPilot (`review.auto_requested`), with the trigger
  and whether it replaced a running review.

The delivery's outcome in the webhook log says what happened, for example
`automatic review queued`, `automatic review skipped: draft or closed`,
`automatic review skipped: daily AI cap reached` or `automatic review not needed (cached)`.

The review is reserved in the same database transaction that records the webhook delivery and is
queued only after it commits, so a redelivered webhook never starts a second one. If the job queue
is down at that moment the reserved review is marked failed with a message, and **Retry** starts it.

## Merge brief

The first thing on a pull request's page (`GET /api/v1/orgs/{org}/pull-requests/{pr}/brief`, any member):
which files to look at first, and why. It puts together the latest review's open findings and the impact
described below. No AI decides the order and no AI request is made. The rules, in order:

1. files with a critical, then high, then medium finding;
2. files others depend on that no indexed test reaches, and removed files that are still imported;
3. files that 10 or more others depend on, even when tests reach them;
4. files with only low or info findings.

Within a place, the widest reach comes first. Test files are listed here only if they have a finding.
Everything else is under "Also changed", or "Reach unknown" when the file isn't in the import map.

The brief is never a verdict: when nothing stands out it says that this isn't a sign the change is safe. It
also says when there is no finished review, when the pull request changed after the review, and which commits
the review and the import map describe. Each look is one read of the file list on GitHub; nothing is stored.

A review counts as out of date when the pull request has a new commit. A new comment or label alone, which also
changes GitHub's "updated" time, doesn't make it so, as long as both commits are known.

## Posting the brief to GitHub

The only thing DevPilot writes to GitHub: the merge brief, as one comment on the pull request.

1. **The app's permission.** The GitHub App needs **Pull requests: Read and write** (`docs/GITHUB.md`).
2. **An admin allows it** for the repository, under **Posting briefs to GitHub** on its Overview tab. Off by
   default (`PUT /api/v1/orgs/{org}/repos/{repo}/brief-comments`).
3. **A person posts it, every time.** A member clicks **Post to GitHub** on an open pull request, reads the exact
   comment, and confirms. Automatic reviews never post.

What holds it to that:

- **The confirmed text is the posted text.** `GET .../brief/comment` returns the comment and its digest; `POST
  .../brief/comment` takes only the digest, works the brief out again, and posts nothing if it changed.
- **No model text and no code** is in it: only fixed sentences, counts, severities, commit ids and file names.
  File names come from the repository, so they are written as inert code text: one can't mention people, add
  headings or HTML.
- **One comment per pull request.** Posting again updates it. If GitHub's answer was lost, the next try finds the
  comment by a hidden marker, trusted only on a comment GitHub says this app wrote. Adding a comment is never
  retried by itself. If someone deletes it on GitHub, posting again adds a new one.
- **The smallest token.** Each post uses a fresh token for that one repository that can only write to pull
  requests. Everything else uses a token reduced to reading, even after the app is given the write permission.
- **Audited** as `brief.posted`, in the same transaction as the saved comment id, and limited per person
  (`BRIEF_COMMENT_RATE_LIMIT_PER_MINUTE`, 5).

**Anyone who can read the repository can read the comment.** On a public repository that is everyone, and the
comment says which files have serious findings. The confirmation step says so. Turning the setting off stops new
posts; comments already on GitHub stay there.

## Impact

**Show impact** on a pull request's page (`GET /api/v1/orgs/{org}/pull-requests/{pr}/impact`, any member)
lists the files that depend on each changed file, nearest first, and the changed files that no test
reaches. It is worked out on the spot from the import statements stored while indexing
(`docs/INDEXING.md`): no AI request, nothing stored, and one read of the pull request's file list on GitHub.

What it doesn't know, it says:

- It works from the dependency map, which needs no AI (`docs/INDEXING.md`).
- It describes the default branch as last indexed, and shows that commit. New files are "not in the index yet".
- Only Python, JavaScript and TypeScript imports are read. Other files are "unknown", never "0 affected".
- A test "reaches" a file when it imports it, directly or through other files. That doesn't mean the test
  checks the change. Code reached some other way (a URL, a queue, a name looked up at run time) isn't seen.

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
| "This workspace has no AI key yet" | an admin adds one under **Integrations** (`docs/AI.md`, "Workspace keys") |
| 503 "high demand" from Google | busy: wait and click Retry |
| No pull requests listed | click **Sync now** on the GitHub section |
