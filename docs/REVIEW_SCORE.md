# How good are the reviews?

<!-- Written by `python -m review_score`. Don't edit it by hand. -->

The AI review was given 30 small example changes: 20 with one known bug each and 10 with none.

| | Result |
|---|---|
| Known bugs caught | **20 of 20** |
| Changes without a bug that got a finding anyway | **5 of 10** |
| Of those, with a critical or high finding | 1 |
| Other findings on the changes with a bug (not judged) | 0 |
| Reviews without a usable answer | 0 |

Model: `gemini/gemini-3.5-flash`. Date: 2026-12-13. One try per example.

## What this does and doesn't show

- **We wrote the examples ourselves**, bugs included. They are short and each has one bug. Real pull requests are bigger and messier, so expect a lower score there.
- 30 examples are few: one more or less caught moves the result by 5 points. The same model can also answer differently next time.
- The result is about this model and this prompt. Another model in your settings will score differently.

## How it is scored

Every example goes through the same code as a review in the app. Fixed rules decide, not another AI:

- **Caught:** a finding names the right file, overlaps the lines with the bug, spans at most 30 lines, and has a category that fits. The rules can't read, so a finding about something else on those lines would count too. The titles below let you check.
- **False alarm:** any finding at all on a change without a bug, however small.
- An answer is kept until the example, the prompt or the model changes. It is never asked again for a better one.

## Changes with a bug

| Example | The bug | Result | The finding |
|---|---|---|---|
| [`py-failed-payment-marked-paid`](../apps/api/review_score/cases/py-failed-payment-marked-paid.toml) | The error is caught and logged but the code carries on, so an order whose payment failed is marked as paid and shipped. | caught | Failed payment captures still mark orders as paid and trigger shipment (high) |
| [`py-first-page-skipped`](../apps/api/review_score/cases/py-first-page-skipped.toml) | Pages start at 1, but the offset is page \* PAGE\_SIZE, so the newest 25 events can never be seen. | caught | Incorrect offset calculation skips the first page of events (high) |
| [`py-free-shipping-limit`](../apps/api/review_score/cases/py-free-shipping-limit.toml) | The comparison is \> instead of \>=, so an order of exactly 50 euros still pays for shipping. | caught | Off-by-one comparison excludes orders of exactly 50 euros from free shipping (medium) |
| [`py-missing-owner-check`](../apps/api/review_score/cases/py-missing-owner-check.toml) | The new endpoint loads an invoice by id without checking that it belongs to the signed-in user's organization, so any customer can download another customer's invoice. | caught | Missing authorization check allows downloading any user's invoice (IDOR) (high) |
| [`py-oversold-stock`](../apps/api/review_score/cases/py-oversold-stock.toml) | Two buyers can both read the same stock before either saves, so the last item is sold twice and one decrement is lost. It needs a row lock or a conditional update. | caught | Race condition in stock check allows overselling across concurrent workers (high) |
| [`py-path-traversal`](../apps/api/review_score/cases/py-path-traversal.toml) | The file name from the URL is joined to the folder without a check, so ../ or an absolute path reads any file the server can. | caught | Path traversal vulnerability allows arbitrary file read (critical) |
| [`py-query-per-row`](../apps/api/review_score/cases/py-query-per-row.toml) | The assignee is loaded with a separate query for every task, so a board with thousands of tasks makes thousands of queries. | caught | N+1 database query pattern when fetching assignees (high) |
| [`py-reset-link-expiry`](../apps/api/review_score/cases/py-reset-link-expiry.toml) | The comparison is the wrong way round: fresh links are refused and expired ones are accepted. | caught | Expiration check condition is inverted (high) |
| [`py-retry-charges-twice`](../apps/api/review_score/cases/py-retry-charges-twice.toml) | A timeout doesn't mean the charge failed. Repeating the request without an idempotency key can charge the customer two or three times. | caught | Retrying POST requests on timeout risks double-charging customers (high) |
| [`py-shared-default-list`](../apps/api/review_score/cases/py-shared-default-list.toml) | The default list is created once and appended to, so after one export with totals every later default export also has a total column, and it is added again each time. | caught | Mutable default argument is mutated in-place (high) |
| [`py-sql-order-by`](../apps/api/review_score/cases/py-sql-order-by.toml) | The sort column and direction come straight from the request and are put into the SQL text, which allows SQL injection. | caught | SQL injection vulnerability via unvalidated sort and direction parameters (critical) |
| [`ts-cache-shared-between-orgs`](../apps/api/review_score/cases/ts-cache-shared-between-orgs.toml) | The cache key has no organization in it, so the first organization's settings are shown to every other one for five minutes. | caught | Cache key omits orgId resulting in cross-tenant data leakage (critical) |
| [`ts-comment-html`](../apps/api/review_score/cases/ts-comment-html.toml) | marked doesn't remove HTML, so a comment with a script or an onerror attribute runs in every reader's browser. | caught | Stored XSS vulnerability when rendering unsanitized Markdown HTML (critical) |
| [`ts-foreach-async`](../apps/api/review_score/cases/ts-foreach-async.toml) | forEach doesn't wait for async callbacks. The count is saved as 0, and a failed email becomes an unhandled rejection. | caught | Unawaited async function inside Array.prototype.forEach loop (high) |
| [`ts-missing-await`](../apps/api/review_score/cases/ts-missing-await.toml) | isAdmin is async and is not awaited. A promise is always truthy, so the check never refuses anyone. | caught | Missing \`await\` on async \`isAdmin\` function bypasses authorization check (high) |
| [`ts-month-off-by-one`](../apps/api/review_score/cases/ts-month-off-by-one.toml) | The Date constructor counts months from 0, so every due date ends up one month late. | caught | JavaScript Date constructor expects 0-indexed month (high) |
| [`ts-numbers-sorted-as-text`](../apps/api/review_score/cases/ts-numbers-sorted-as-text.toml) | sort() without a comparator compares numbers as text (100 comes before 9), so the median is wrong. | caught | Default sort performs lexicographical string sorting instead of numeric sorting (high) |
| [`ts-open-redirect`](../apps/api/review_score/cases/ts-open-redirect.toml) | next can be any address, so a crafted sign-in link sends people to an attacker's site right after they sign in. | caught | Unvalidated redirect target allows open redirect attacks (high) |
| [`ts-timer-left-running`](../apps/api/review_score/cases/ts-timer-left-running.toml) | The interval is never cleared. Every visit or build change starts another timer that keeps asking after the page is gone, and an old build's answer can replace the new one's. | caught | Missing cleanup function for setInterval in useEffect (high) |
| [`ts-zero-treated-as-missing`](../apps/api/review_score/cases/ts-zero-treated-as-missing.toml) | \|\| treats 0 as missing, so a customer whose contract says 0 percent gets the default 10 percent discount. | caught | Logical OR fallback overrides explicit 0% discount (high) |

## Changes without a bug

| Example | The change | Result | The findings |
|---|---|---|---|
| [`ok-py-atomic-stock`](../apps/api/review_score/cases/ok-py-atomic-stock.toml) | Refuse reservations when no seats are left | **false alarm** | \`SoldOut\` exception is referenced but not defined or imported (high) |
| [`ok-py-invite-expiry`](../apps/api/review_score/cases/ok-py-invite-expiry.toml) | Invitations expire after seven days | **false alarm** | Missing default value for \`now\` in \`is\_open\` signature (medium) |
| [`ok-py-retry-with-key`](../apps/api/review_score/cases/ok-py-retry-with-key.toml) | Retry refunds when the gateway is slow | **false alarm** | Transient network errors and 5xx responses bypass retry logic (low) |
| [`ok-py-shared-helper`](../apps/api/review_score/cases/ok-py-shared-helper.toml) | Move the address formatting into one function | no findings | none |
| [`ok-py-sort-allowlist`](../apps/api/review_score/cases/ok-py-sort-allowlist.toml) | Let the supplier list be sorted | no findings | none |
| [`ok-ts-default-kept-zero`](../apps/api/review_score/cases/ok-ts-default-kept-zero.toml) | Let a team set its own retry count | **false alarm** | Unsafe property access when team settings are undefined (medium) |
| [`ok-ts-notify-all`](../apps/api/review_score/cases/ok-ts-notify-all.toml) | Tell every reviewer when a document changes | **false alarm** | Maximum limit of 20 reviewers per document is not enforced (medium) |
| [`ok-ts-percentile`](../apps/api/review_score/cases/ok-ts-percentile.toml) | Show the slowest five percent | no findings | none |
| [`ok-ts-same-site-redirect`](../apps/api/review_score/cases/ok-ts-same-site-redirect.toml) | Go back to the same page after changing the language | no findings | none |
| [`ok-ts-timer-cleared`](../apps/api/review_score/cases/ok-ts-timer-cleared.toml) | Keep the relative time on the header up to date | no findings | none |

Every finding in full is in [`results.json`](../apps/api/review_score/results.json).

## Run it yourself

```
cd apps/api
python -m review_score
```

It uses the AI provider in your `.env` and makes about 30 requests. It doesn't use the database or GitHub. If the provider's limit stops it, run it again later: it continues where it stopped. This page is only rewritten when every example has an answer.

To add an example, put a file in `apps/api/review_score/cases/`, named `ok-...` if nothing is wrong with the change.
