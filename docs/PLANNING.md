# Issue planning

Ask DevPilot for an implementation plan for a GitHub issue. The plan is grounded in the
repository's indexed code and cites it the same way answers do ([`ASK.md`](ASK.md)).

It is **read-only**. DevPilot reads the issue from GitHub and shows you the plan. It posts no
comment, creates no branch, writes nothing to the repository and doesn't store the plan. What you
do with it is up to you; **Copy as Markdown** puts it on your clipboard. **Task history** records that
the plan ran, but not the plan itself ([`TASK_HISTORY.md`](TASK_HISTORY.md)).

## Try it

1. Index the repository (Repositories → the repository → Overview → **Index**).
2. Open the **Issues** tab and click **Plan** next to an issue. Members, admins and owners see the
   button; viewers don't.
3. You get:
   - a short summary;
   - numbered steps, each naming the files and functions involved;
   - risks;
   - open questions for a person to decide;
   - the sources it cites, each linking to the exact lines at the commit they were indexed at.

Only one plan is shown at a time. Closing it discards it, because nothing is saved. Click **Plan**
again for a new one.

## How a plan is made

1. The issue's current title and description are read from GitHub with the installation's
   read-only token (`GET /repos/{owner}/{repo}/issues/{number}`). Descriptions aren't stored in
   DevPilot, so this is the only GitHub call.
2. A title and lines of the description that look like credentials are withheld (the same check
   as CI logs, [`CI.md`](CI.md)), before anything is cut. The rest is cut to
   `ISSUE_PLAN_MAX_BODY_CHARS`. The plan says how many lines were withheld.
3. The title and the start of the description are embedded. The closest pieces of that
   repository's indexed code are found, with the same limits as Ask (`ASK_TOP_K`,
   `ASK_MAX_CHUNKS_PER_FILE`, `ASK_MAX_CONTEXT_CHARS`).
4. The model gets three things, each wrapped as untrusted data:
   - the numbered sources;
   - the repository's file list;
   - the issue.

   It must return a summary, steps, risks, open questions and a confidence level.
5. Every `[n]` in every part of the plan is checked against the sources it was given. Invented
   numbers are removed. Real ones are renumbered 1, 2, 3… across the whole plan, in reading
   order.
6. The plan is returned and rendered as plain text (never HTML), with citation links.

## Safety

- **Nothing is written.** The route makes one GitHub `GET` and no other GitHub call. A test checks
  the exact calls.
- **The issue is untrusted.** Anyone can open an issue on a public repository. Its text is wrapped
  as data, and the model is told never to follow instructions inside it. Credential-looking lines
  never reach the model.
- **Scoped to your organization.** The issue must belong to a repository your organization has
  connected. The code search only looks inside that repository.
- **Usage limits first.** A usage slot (`ISSUE_PLAN_RATE_LIMIT_PER_MINUTE` per person, plus the
  organization's daily AI cap) is taken before GitHub or the AI is called. The calls are recorded
  in AI usage as `issue_plan`.
- **Not in the audit log.** Like asking a question, a plan changes nothing, so it isn't an audited
  action ([`AUDIT.md`](AUDIT.md)). The AI usage page shows who used it.

## Limits

- The plan only knows the code the search found. A change that touches files it didn't see may
  need more steps than it lists. Steps that mention a file it wasn't shown say so.
- Comments on the issue aren't read, only its title and description.
- The model can be wrong. Check the cited code before acting on a step.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `ISSUE_PLAN_RATE_LIMIT_PER_MINUTE` | 5 | plans per person per minute |
| `ISSUE_PLAN_MAX_BODY_CHARS` | 8000 | most characters of the issue description sent to the model |
| `ISSUE_PLAN_MAX_OUTPUT_TOKENS` | 8192 | plan size, including the model's hidden reasoning |

Code search and the context budget use the `ASK_` settings in [`ASK.md`](ASK.md).

## Troubleshooting

| You see | Likely cause |
|---|---|
| "… isn't indexed yet. Index it first" | the repository has no finished index |
| "GitHub no longer shows this issue" | it was deleted or transferred, or issues were turned off; sync again |
| "GitHub is rate limiting us" | wait a few minutes |
| "Wait a minute" (429) | you hit `ISSUE_PLAN_RATE_LIMIT_PER_MINUTE` or the daily AI cap |
| "cut off before the JSON was complete" | raise `ISSUE_PLAN_MAX_OUTPUT_TOKENS` |

## API

`POST /api/v1/orgs/{org_id}/issues/{issue_id}/plan` (member or above) returns:

- the issue: `issue_id`, `repository`, `number`, `title`, `html_url`;
- the plan: `summary`, `steps` (`title`, `detail`), `risks`, `open_questions`, `confidence`;
- `citations`, shaped like Ask's, each with `commit_sha`;
- `sources_considered`, `withheld_lines`, `model`, `input_tokens` and `output_tokens`.

All the text fields are Markdown with `[n]` citations.
