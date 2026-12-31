# Invitations

Everyone joins a workspace by invitation, including people who already have an account. Nobody
is put into a workspace without agreeing to it, and a mistyped address adds no stranger.

## How it works

1. An admin or owner opens **Team**, types an email address, picks a role and clicks **Invite**.
   Admins can invite members and viewers; only owners can invite admins and owners.
2. DevPilot emails the person a link, if email is set up (below). Either way the admin sees the
   link once, with a **Copy link** button, to send another way.
3. The person opens the link, signs in or creates an account **with the invited email address**,
   and joins with the role they were invited with. They land in the new workspace.

Invitations waiting to be accepted are listed under **Waiting to accept**, with **Send again** (a new
link and expiry; the old link stops working) and **Withdraw**.

## What keeps it safe

- **The link's secret comes after `#`**, so it never reaches a server log, and the database keeps
  only its SHA-256. Someone who reads the table can't join with it.
- **The secret alone isn't enough.** Accepting needs an account signed in with the invited address.
  A forwarded link does nothing for anyone else. The database enforces this too: row-level security
  shows a person only the invitations sent to their own address.
- **Links expire** after `INVITATION_EXPIRY_DAYS` (7). Inviting the same address again replaces the
  link. A withdrawn, replaced or expired link stops working.
- **Limits:** `INVITE_RATE_LIMIT_PER_MINUTE` (10) per admin and `INVITE_ORG_DAILY_LIMIT` (50) per
  workspace per UTC day, so the product can't be used to spam addresses or burn your email quota.
- **With billing on**, pending invitations count toward the plan's member limit, so inviting can't
  get round it. Withdrawing one frees its place; an expired one holds none.
- **Emails are plain text.** A workspace or person's name can't become markup or a link, and line
  breaks are removed so it can't add email headers. Logs never contain addresses, links or the SMTP
  server's replies.
- Every invitation, resend, withdrawal and acceptance is in the audit log (`docs/AUDIT.md`).

**Turn on "Confirm email" in Supabase before launch** (`docs/AUTH.md` step 5). With it off, anyone
could sign up as any address without owning it; with it on, signing up as the invited address
proves the person reads that inbox.

## Setting up email with Resend

Without email settings invitations still work: admins copy the link. To send them:

1. Create an account at [resend.com](https://resend.com) and add a **domain you own** under
   Domains. Add the DNS records Resend shows (SPF and DKIM) at your domain registrar and wait until
   Resend says the domain is verified. Without a verified domain Resend only delivers test mail to
   your own address.
2. Create an **API key** with sending access.
3. In the root `.env`:

   ```
   SMTP_HOST=smtp.resend.com
   SMTP_PORT=587
   SMTP_SECURITY=starttls
   SMTP_USERNAME=resend
   SMTP_PASSWORD=re_...                      # the API key
   EMAIL_FROM=DevPilot <invites@yourdomain.com>
   WEB_APP_URL=https://app.yourdomain.com    # where the links point; locally http://localhost:3009
   ```

   Port 465 with `SMTP_SECURITY=ssl` works too.
4. Restart the API (or rebuild Docker). Invite yourself at another address to check delivery.

Resend's free plan allowed 3,000 emails a month and 100 a day when this was written; check its
pricing page. Any other SMTP service works with the same settings (host, port, security, username,
password).

In production the API refuses to start with `SMTP_SECURITY=none` (the password would travel
unencrypted) or a `WEB_APP_URL` that isn't `https://`.

## API

| Route | Who | What |
|---|---|---|
| `GET /orgs/{org_id}/invitations` | admin | invitations not yet accepted or withdrawn, newest first |
| `POST /orgs/{org_id}/invitations` | admin | `{email, role}`: invite, or invite again. Returns the invitation, the `link` (once), `email_sent` and `email_error` |
| `DELETE /orgs/{org_id}/invitations/{id}` | admin | withdraw |
| `POST /invitations/accept` | the invited person, signed in | `{token}`: join. 404 if the link doesn't fit this account, 410 if it expired, 402 if the plan is full |

The old `POST /orgs/{org_id}/members` (adding someone directly) is gone.
