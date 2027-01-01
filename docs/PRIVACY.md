# The privacy page

`/privacy` tells the people who use the live site what is kept about them. Its text is in `apps/web/lib/privacy.ts` and `apps/web/app/privacy/page.tsx`.

## Switching it on

Both must be set when the web app is built, together with `NEXT_PUBLIC_SITE_URL`. Without them `/privacy` answers 404 and nothing links to it.

| Setting | Value |
|---|---|
| `NEXT_PUBLIC_SITE_OPERATOR` | who runs the site, such as a name people can look up |
| `NEXT_PUBLIC_PRIVACY_CONTACT` | an email address or an `https://` address where people can write to you. Everyone can see it, so use one made for this |

**The text describes the live site**: the free setup on Vercel, Render, Neon and Supabase ([`DEPLOY_RENDER_FREE.md`](DEPLOY_RENDER_FREE.md)), without billing and without an AI key of its
own. If you run DevPilot elsewhere, leave the two settings empty or change the text first.

## Keeping it true

- `apps/api/tests/test_privacy_page.py` names the entry that covers each database table. A new table fails it: decide which entry covers it, and change the text if it says too little.
- Change `CHANGED` in `privacy.ts` with every change of meaning. The page links to the file's history.
- Before billing is switched on, add an entry for the subscription and Paddle to the services.
- The times come from the services' own pages, read in January 2027: Neon's free plan brings back 6 hours, Render's Hobby plan keeps logs for 7 days, Sentry's Developer plan keeps
  errors for 30 days. On another plan they differ.

## When someone asks

Answer within a month. First make sure that the request comes from the person: ask them to write from the address of their account.

**Delete an account:**

1. Look for workspaces they are the only owner of. Ask whether to delete those, or who should own them.
2. In Supabase, open **Authentication**, **Users**, and delete the user.
3. In the database (Neon's **SQL Editor**), with their address in the first line:

```sql
BEGIN;
CREATE TEMP TABLE leaving ON COMMIT DROP AS SELECT 'someone@example.com'::text AS email;
DELETE FROM users WHERE email = (SELECT email FROM leaving);
DELETE FROM invitations WHERE email = (SELECT email FROM leaving);
UPDATE audit_logs SET details = (details::jsonb - 'email')::json WHERE details ->> 'email' = (SELECT email FROM leaving);
COMMIT;
```

Their memberships and conversations go with the first line that deletes. What they did stays in the history, without a name or an address.

**See or get a copy:** their row in `users`, their memberships, conversations and messages, and the audit entries with their id or address.
