# Plans and billing

DevPilot sells three plans per workspace through [Paddle](https://www.paddle.com/), which is the
merchant of record: Paddle takes the payment, charges and pays sales tax and VAT in the buyer's
country, and pays you out. DevPilot never sees card details.

Billing is **off by default** (`BILLING_PROVIDER=none`). With it off, as on a self-hosted install,
there are no plans and nothing is limited by plan; the older global limits apply as before.

## The plans

| | Free | Starter | Team |
|---|---|---|---|
| Price | $0 | $29 a month, or $290 a year | $99 a month, or $990 a year |
| Members | 3 | 5 | 15 |
| Indexed repositories | 1 | 5 | 25 |
| AI tokens per day | 100,000 | 300,000 | 1,000,000 |
| AI requests per day | 30 | 300 | 1,500 |

- **Prices live in Paddle.** The amounts above are what the price IDs you configure should charge.
  The page shows `PLAN_<NAME>_PRICE_LABEL`; Paddle's checkout shows the exact price with tax.
- **Limits live in settings**: `PLAN_<FREE|STARTER|TEAM>_<MEMBERS|REPOS|DAILY_TOKENS|DAILY_REQUESTS>`.
  Change them without code. They were sized so a team using its full token budget every day costs
  about a third of its price or less in AI calls, at Gemini Flash-class prices for 2027 (about
  $1.20 per million tokens, mostly input). Check your model's prices.
- **What a limit does when reached:**
  - members: adding one more is refused (402) with a message naming the limit;
  - repositories: indexing a repository that was never indexed is refused (402). A repository
    indexed before can always be indexed again, even after a downgrade;
  - tokens and requests per day: see `docs/USAGE.md` (429 with when it resets).
- **Who counts:** members are everyone in the workspace, viewers included, plus invitations
  still waiting to be accepted ([`INVITATIONS.md`](INVITATIONS.md)). Withdrawing an invitation frees
  its place; an expired one holds none.

## How a payment flows

1. An admin or owner clicks **Upgrade** in Settings → Plan and billing.
2. The API creates a Paddle transaction for the plan's price and stamps it with the workspace id
   (`custom_data.org_id`). The stamp is set **on the server**: a browser can't attach a payment to
   another workspace, or pick a price that isn't configured.
3. The web app loads Paddle.js from Paddle's CDN and opens the checkout for that transaction.
4. Paddle sends `subscription.created` / `subscription.updated` webhooks to
   `POST /api/v1/webhooks/paddle`. The API checks the `Paddle-Signature` (HMAC-SHA256 over
   `timestamp:body`, timestamp within `PADDLE_WEBHOOK_TOLERANCE_SECONDS`, default 300), drops repeats
   by event id, ignores events older than the last one applied, and stores the subscription in
   `subscriptions` (row-level security, like every workspace table). Only then does the plan change.
5. **Switching plan** (Starter ↔ Team, monthly ↔ yearly) goes through the API, prorated: Paddle
   charges or credits the difference at once, and the webhook updates the plan.
6. **Manage billing** opens Paddle's customer portal (payment method, invoices, cancelling) with a
   short-lived link. A cancellation takes effect at the end of the paid period.

A workspace is on its paid plan while the subscription is `active`, `trialing` or `past_due`
(Paddle is retrying a failed payment; plan changes wait until the payment method is fixed). Paused,
cancelled or no subscription means Free. Every change is in the audit log
(`billing.checkout_started`, `billing.plan_change_requested`, `billing.subscription_changed`).

## Setting it up

Start in Paddle's **sandbox** (separate account, test cards, instant domain approval). Go live
only after Paddle has verified your business and approved your domain.

1. In Paddle, create a product with four prices: Starter monthly and yearly, Team monthly and yearly.
2. Developer tools → Authentication: create an **API key** (server) and a **client-side token**
   (browser). Developer tools → Notifications: add a destination for
   `https://<your API>/api/v1/webhooks/paddle` with the `subscription.*` events, and copy its
   **secret key**.
3. Add your web app's domain under Checkout → Website approval.
4. API settings:

   ```
   BILLING_PROVIDER=paddle
   PADDLE_ENVIRONMENT=sandbox          # production once live
   PADDLE_API_KEY=...
   PADDLE_WEBHOOK_SECRET=...
   PADDLE_CLIENT_TOKEN=...             # public by design
   PADDLE_PRICE_STARTER_MONTHLY=pri_...
   PADDLE_PRICE_STARTER_YEARLY=pri_...
   PADDLE_PRICE_TEAM_MONTHLY=pri_...
   PADDLE_PRICE_TEAM_YEARLY=pri_...
   ```

5. Web build setting: `NEXT_PUBLIC_BILLING_PROVIDER=paddle`. This adds Paddle's origins to the
   Content-Security-Policy (`lib/security-headers.mjs`): `https://cdn.paddle.com` for the script,
   `https://buy.paddle.com` and `https://sandbox-buy.paddle.com` for the checkout frame,
   `https://*.paddle.com` for its calls, and allows the Payment Request API (Apple Pay, Google Pay)
   for the checkout frame only. Without it the production CSP blocks the checkout.
6. To test webhooks locally, Paddle must reach your API: use a tunnel, or Paddle's webhook simulator
   against a deployed sandbox API.

**Checked in a browser?** Not yet. The CSP list comes from Paddle's documentation (scripts only
from its CDN) and its checkout domains. Paddle doesn't publish a full CSP list, so open a sandbox
checkout once with the development server (the CSP is report-only there) and look for
`Content-Security-Policy` reports in the browser console before relying on the production build.

## What is not built yet

- Per-seat pricing (prices are flat per workspace).
- Trials and discount codes (Paddle supports both; nothing here prevents adding them).
- A cap on free workspaces per person: someone can create several Free workspaces.
- Emails about failed payments or plan changes beyond what Paddle sends itself.
