# AI usage

The **Analytics** page shows where your AI requests, tokens and errors went, next to your CI runs and reviews, so you can see why you're hitting
limits before you hit them. Everyone in the organization can see it. Nothing about prompts or replies is stored or shown: only counts, token
numbers, model names and error types.

## What you see

| Item | Meaning |
|---|---|
| **The dark panel** | four tracks on the same days: CI runs, AI work finished, AI calls, tokens. Point at a day and every figure beside the tracks is that day's. Click to keep it, or use the arrow keys |
| **AI calls** | requests actually sent to the provider, **repeated tries included**. This is the number your quota counts |
| **Requests** | things DevPilot asked the AI to do (a review, an analysis, a question) |
| **Requests failed** | requests that ended in an error |
| **Tokens sent / received** | what went to the provider and came back. Received includes the model's hidden thinking |
| **AI calls, last 24 hours** | against your daily limit if you set one |
| **Average AI answer** | average time of the successful requests |
| **Where the AI calls went** | calls by purpose, or by model. Provider daily limits are usually **per model** |
| **What went wrong** | error types: daily quota used up, rate limited, provider unavailable, timeout, API key rejected, and so on |
| **Every day in numbers** | the same days as a table |

When the provider says a daily quota is used up, a warning appears for 24 hours with when it was last
seen. DevPilot stops retrying at that point (`docs/AI.md`), so one bad day doesn't burn requests.

## Show your limit

DevPilot can't read your quota from the provider, so you tell it. In `apps/api/.env`:

```
AI_DAILY_REQUEST_LIMIT=20
```

Use the number from your provider's rate-limits page (the Google AI Studio free tier is small). The
**AI calls, last 24 hours** bar then fills up and turns red at the limit. Leave it unset to hide the bar.
A workspace that uses its own AI keys (`docs/AI.md`) doesn't see the bar: the number is about the server's key.
Restart the API after changing it.

## Limits DevPilot enforces itself

These stop one person, or one workspace, from using up your AI allowance. They are separate from
the provider's own limits and from the bar for the last 24 hours above.

| Limit | Setting | Default |
|---|---|---|
| Questions per person per minute | `ASK_RATE_LIMIT_PER_MINUTE` | 10 |
| Reviews started per person per minute | `REVIEW_RATE_LIMIT_PER_MINUTE` | 5 |
| CI analyses started per person per minute | `CI_RATE_LIMIT_PER_MINUTE` | 5 |
| Issue plans per person per minute | `ISSUE_PLAN_RATE_LIMIT_PER_MINUTE` | 5 |
| Test drafts per person per minute | `TEST_DRAFT_RATE_LIMIT_PER_MINUTE` | 5 |
| Documentation drafts per person per minute | `DOC_DRAFT_RATE_LIMIT_PER_MINUTE` | 5 |
| Code searches per person per minute (each embeds the query) | `SEARCH_RATE_LIMIT_PER_MINUTE` | 20 |
| Indexes started per person per minute (each embeds the repository's changed files) | `INDEX_RATE_LIMIT_PER_MINUTE` | 5 |
| Connection tests per admin per minute (Integrations → Test AI connection) | `AI_TEST_RATE_LIMIT_PER_MINUTE` | 3 |
| Invitations per admin per minute, and per workspace per UTC day (not AI, but each may send an email) | `INVITE_RATE_LIMIT_PER_MINUTE`, `INVITE_ORG_DAILY_LIMIT` | 10, 50 |
| Ask, search, review, CI, issue-plan, test-draft, docs-draft and index requests per **workspace** per UTC day | `AI_ORG_DAILY_REQUEST_LIMIT` | 0 (no cap) |
| AI **tokens** per **workspace** per UTC day, indexing included | `AI_ORG_DAILY_TOKEN_LIMIT` | 0 (no budget) |
| AI provider calls running at the same time, across all servers and workers | `AI_MAX_CONCURRENT_CALLS` | 0 (no cap) |

**With billing on** (`BILLING_PROVIDER=paddle`, [`BILLING.md`](BILLING.md)), a workspace's daily
request cap and token budget come from its plan (Free, Starter or Team) instead of the two
`AI_ORG_DAILY_*` settings, and a plan's 0 means none at all, not unlimited. The per-person limits and
the cap on simultaneous calls stay as set.

Automatic pull request reviews ([`REVIEWS.md`](REVIEWS.md#automatic-reviews)) each take one of the
workspace's daily requests too. They have no person behind them, so the per-person limits don't
apply, and on a day the cap is reached they are skipped rather than queued for later.

The connection test is left out of the daily workspace cap, so an admin can still check the
connection on a day the cap has been reached.

There is also a general limit on every signed-in request, AI or not, per person per minute: 600
reads (`API_READ_RATE_LIMIT_PER_MINUTE`) and 120 changes (`API_WRITE_RATE_LIMIT_PER_MINUTE`). It
stops a script or a stuck page from hammering the API; 0 turns either off. See
[`SECURITY.md`](SECURITY.md).

How they behave:

- **A slot is taken before any AI work starts**, with one atomic database statement. Fifty requests
  arriving at the same moment get exactly as many slots as are left, and no more. (Before, the
  count only grew after the AI had answered, so a burst all got through.) A test with real
  concurrent connections on PostgreSQL checks this.
- **Every attempt that gets past permission checks counts**, even if the answer then comes from an
  earlier review, or the AI call later fails. A blocked request costs nothing.
- **Windows are fixed, not sliding:** "this minute" and "this UTC day". Right at a boundary someone can
  use up to twice the limit across two windows.
- **The workspace cap counts requests, not provider calls.** One review can make several model
  calls, and one index embeds every changed file. The token budget below covers what they cost.
- **They work across several API servers**, because the counters live in the database, as long as the
  servers' clocks agree to within a few seconds.
- A blocked request gets a 429 with a message and a `Retry-After` header (seconds until the window
  ends), and nothing is queued.

## The daily token budget

`AI_ORG_DAILY_TOKEN_LIMIT` caps what one workspace's AI work costs per UTC day, in tokens (input and
output, embeddings included). Request caps can't do that: one request can cost a hundred tokens or
a million.

- **Each provider call reserves its tokens before it runs**, with one atomic database statement, so
  parallel jobs can't all see room and pass the budget together. The reservation is an estimate
  (about four characters per token of input, plus the most output the call may produce) and is
  corrected to what the provider reported once the call returns. Gemini doesn't report embedding
  tokens, so embeddings keep the estimate. A call that fails gives its reservation back.
- **When the budget is spent**, the call is refused before it reaches the provider. Ask and the
  other request routes return a 429 that says the budget resets at midnight UTC, with a
  `Retry-After` header. Indexing, reviews and CI analyses stop with the same message; an index keeps
  the files it already saved, and when it is started again those are reused, not embedded again.
- **Set it well above one call.** A single question can reserve about 15,000 tokens (its context
  plus `ASK_MAX_OUTPUT_TOKENS`). A budget smaller than one call refuses that call every time.
- Calls made for no workspace (an admin's connection test) are not counted. The counters live in
  `rate_counters` under `org:<id>:ai-tokens`.

## The cap on simultaneous AI calls

`AI_MAX_CONCURRENT_CALLS` caps how many provider calls run at once across every API server and
worker. A burst of indexing and questions then queues briefly instead of all being rate limited by
the provider and all retrying.

- Each attempt holds a slot only while it runs, not while it waits to retry.
- A call that finds no free slot waits up to `AI_CALL_WAIT_SECONDS` (20). Then a request gets a 503
  ("DevPilot is handling a lot of AI work right now") with `Retry-After`, and a background job
  tries again later, as it does for a provider rate limit.
- Slots live in Redis and expire on their own after `LLM_TIMEOUT_SECONDS` + 30 seconds, so a worker
  that crashes while holding one frees it within that time.
- If Redis can't be reached the call goes ahead without a slot (logged as a warning): the cap smooths
  load, and losing it for a moment must not stop AI features working.

## Why the numbers may differ from your provider's

- DevPilot counts **only requests it sent**. If the same API key is used by other apps, the provider
  counts those too.
- Days here are **UTC**. A provider may reset its day at another time (some use midnight Pacific),
  so the 24-hour bar is a guide, not the exact quota state.
- **Retries count.** One slow review that retries three times is three provider calls. That is
  usually why a small quota runs out faster than the operation count suggests.

## Tips for a small quota

- Look at **By feature**: reviews and indexing use the most calls.
- Don't click Analyze or Review repeatedly while a request is queued.
- Check **By model**: a different model has its own daily allowance.
- Turn on billing with your provider for real use.
