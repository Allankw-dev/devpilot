# Task history

**Task history** (in the sidebar, under Engineering) lists every issue plan, test draft and docs
draft run in the workspace, newest first:

- what ran (an issue plan, a test draft or a docs draft);
- what it ran on: the file, which links back to it in the file viewer, or the issue, which links to
  the repository's Issues tab;
- the repository it ran in;
- who ran it and when;
- how long it took;
- whether it finished.

The runs hang as slips on a rail: the longer a run took, the longer its slip, and red ones failed. The
figures above them count the runs that are loaded (**Latest runs** when there are older ones). Below is
the same list by day.

Choose a run, in the list or on the rail, to see its receipt. A finished task also shows how many steps,
tests or names it produced, the model's confidence, the model and the tokens used. A failed task shows
the reason the app gave. The link on the receipt leads back to where the run can be started again.

Filter by kind, by repository, to **Only mine**, or to **Only failed**. **Load older tasks** pages
back through the history.

Every member can see the history, viewers included. It never holds a plan, a draft, code, a prompt
or a reply. Those are still not stored ([`PLANNING.md`](PLANNING.md),
[`TEST_GENERATION.md`](TEST_GENERATION.md), [`DOC_GENERATION.md`](DOC_GENERATION.md)). To see a
plan or draft again, run it again from the link.

## What counts as a task

A task is recorded once it has taken its usage slots, the point where it starts to cost something.
So these are recorded:

- a plan or draft that finished;
- one that failed after starting: the AI provider failed, GitHub no longer has the file or issue,
  or the repository isn't indexed (for plans).

These aren't recorded, because nothing ran:

- refusals: a viewer, a path that isn't code, a credential file, an unknown repository or issue;
- rate limits: the per-person limit or the workspace's daily cap.

A failed task shows only the app's own message, the one the person saw. Provider error details
never reach that message (`app/api/llm_http.py`). An unexpected server error is shown as "Something
went wrong on the server."

If the history row itself can't be saved, the plan or draft still comes back, and the problem is
logged.

## Data

One table, `ai_tasks`, protected by row-level security like the rest of a workspace's data
(`app/db/tenancy.py`):

- the kind and the status;
- the failure message;
- the repository (its id, and its name kept as text so the history survives the repository being
  removed);
- the file path, or the issue's id and number. The issue's title is read from the synced issue when
  the history is shown, so it is current;
- who ran it, when, and how long it took;
- the model, the token counts, the confidence and the number of items.

Deleting a workspace deletes its history. Removing a member keeps their rows, shown as "A removed
member".

## The API

`GET /api/v1/orgs/{org_id}/tasks`, for any member. Query parameters:

| Parameter | Meaning |
|---|---|
| `kind` | `issue_plan`, `test_draft` or `doc_draft` |
| `repository_id` | one repository |
| `mine` | `true`: only tasks you ran |
| `failed` | `true`: only failed tasks |
| `limit` | 1 to 100, default 50 |
| `before` | `next_before` from the previous page |

It returns `items` (newest first) and `next_before`, which is null on the last page.

## Not yet

- Reviews, CI analyses and Ask questions. They already have their own pages and history.
- Keeping a plan or draft to read later. That would mean storing model output from private code,
  and it needs its own decision about retention and who may see it.
- A limit on how long rows are kept.
