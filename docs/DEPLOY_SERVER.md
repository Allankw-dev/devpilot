# Running DevPilot on one server (Oracle Cloud, free)

This puts DevPilot on the internet with HTTPS, on one small Linux server. It is written for Oracle
Cloud's Always Free server, which costs nothing, and from step 4 on it works the same on any
Ubuntu 24.04 server. Plan two hours the first time. Commands for your own computer are for
Windows PowerShell.

| Part | What | Reachable from the internet |
|---|---|---|
| `caddy` | gets the HTTPS certificate, passes requests on | yes, ports 80 and 443 |
| `web`, `api` | the app and its API, on the same address | only through `caddy` |
| `worker` | background jobs: indexing, reviews, CI analyses, GitHub syncs | no |
| `db`, `redis` | PostgreSQL 16 with pgvector, and the job queue | no |

The server holds **no AI key**: each workspace adds its own under **Integrations** (`docs/AI.md`).

Know before you start:

- **One server, no spare.** If it goes down, DevPilot is down until you bring it back. Good enough
  for a first group of developers, not for paying customers.
- **Stay on the free account.** Don't choose "Upgrade to Pay As You Go": Oracle charges only accounts
  that were upgraded. It asks for a credit card, or a debit card that works like one, to
  check who you are; it doesn't accept prepaid or virtual cards.
- **Oracle may stop a free server that does almost nothing.** It does so when processor, network
  *and* memory all stay under 20% for 7 days. That is why step 2 picks 3 GB of memory and not the 12 GB that are free:
  DevPilot and Ubuntu should keep more than 20% of 3 GB in use. Look at the instance's **Metrics** page after a
  few days, and add memory there when more people join. A stopped server keeps its disk and its address:
  start it again in the console.

## 1. Accounts and a name

1. **Oracle Cloud**: sign up at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/). The
   **home region can't be changed later** and free servers exist only there: pick the one nearest your
   users (Johannesburg is the only one in Africa).
2. **A free name** for the server: at [duckdns.org](https://www.duckdns.org), sign in and add a
   name, for example `yourname` for `yourname.duckdns.org`. A name on a domain you own works too.
   This guide writes `YOURNAME.duckdns.org`.

## 2. Create the server

In the Oracle console:

1. **Networking, Virtual cloud networks, Start VCN Wizard, Create VCN with Internet Connectivity.**
   Give it a name and keep the rest.
2. Open that network, its **public subnet**, its **default security list**, **Add Ingress Rules**.
   Add two rules with source `0.0.0.0/0`, protocol TCP: destination port `80`, and destination port
   `443`. Port 22, for your own sign-in, is there already.
3. **Compute, Instances, Create instance:**

   | Setting | Choose |
   |---|---|
   | Image | Canonical Ubuntu 24.04 (not "Minimal") |
   | Shape | Ampere, `VM.Standard.A1.Flex`, **2 OCPUs, 3 GB memory** |
   | Network | the one you made, its public subnet, assign a public IPv4 address |
   | SSH keys | generate a key pair, and **save the private key**: it is shown once |
   | Boot volume | 100 GB |

   "Out of capacity" means Oracle has no free machines of that kind left just then. Try another availability
   domain or fault domain, or try again later.
4. Copy the **public IP address** from the instance's page. At duckdns.org, put it in your
   name's IP field and press **update ip**.

## 3. Sign in to the server

Move the key to a safe folder and make it readable by you only, then connect:

```powershell
mkdir $HOME\secrets -Force
move $HOME\Downloads\ssh-key-*.key $HOME\secrets\devpilot-server.key
icacls $HOME\secrets\devpilot-server.key /inheritance:r /grant:r "${env:USERNAME}:R"
ssh -i $HOME\secrets\devpilot-server.key ubuntu@YOURNAME.duckdns.org
```

Answer `yes` the first time. The prompt changes to `ubuntu@...`: from here until you type `exit`,
commands run on the server.

## 4. Install

```bash
sudo git clone https://github.com/Allankw-dev/devpilot.git /opt/devpilot
sudo bash /opt/devpilot/infra/server/setup.sh
```

This installs Docker, adds swap, turns on the nightly backup, adds the `devpilot` command and writes
the settings file with new random secrets. It is safe to run again: existing settings are kept.

## 5. A GitHub App for this address

Make a second GitHub App instead of changing the one you develop with, because an app has one
webhook address. Follow `docs/GITHUB.md`, steps 1 and 2, with these instead:

| Field | Value |
|---|---|
| Homepage URL | `https://YOURNAME.duckdns.org` |
| Callback URL | `https://YOURNAME.duckdns.org/github/callback` |
| Webhook URL | `https://YOURNAME.duckdns.org/api/v1/webhooks/github` |
| Webhook secret | the `GITHUB_WEBHOOK_SECRET` that setup made: `sudo grep GITHUB_WEBHOOK_SECRET /opt/devpilot/infra/server/.env` |
| Where can this app be installed | **Any account**, or nobody but you can connect a repository |

Send the private key it downloads to the server. In a **second** PowerShell window on your computer:

```powershell
scp -i $HOME\secrets\devpilot-server.key $HOME\Downloads\YOUR-APP*.pem ubuntu@YOURNAME.duckdns.org:app.pem
```

Then on the server:

```bash
sudo devpilot github-key app.pem
rm app.pem
```

## 6. Fill in the settings

```bash
sudo nano /opt/devpilot/infra/server/.env
```

Fill in everything under "Fill these in"; the file explains each one. Save with Ctrl+O, Enter, and
leave with Ctrl+X.

**Now keep a copy of this file off the server**, in a password manager. With it and a
backup you can rebuild everything; without it the backups can't be opened and saved AI keys are lost:

```bash
sudo cat /opt/devpilot/infra/server/.env
```

## 7. Start it

```bash
sudo devpilot update
```

The first build downloads a lot and compiles the web app, so give it time. It ends with
`Running at https://...`. If a setting is missing it says which, and starts nothing.

Open `https://YOURNAME.duckdns.org/api/v1/health`. You should see `"status": "ok"`,
`"database": "ok"`, `"redis": "ok"` and `"row_level_security": "enforced"`.

## 8. Sign-in

In Supabase, **Authentication, URL Configuration**:

- Site URL: `https://YOURNAME.duckdns.org`
- Redirect URLs: add `https://YOURNAME.duckdns.org/auth/callback`

Then:

- **Authentication, Providers, GitHub**: turn it on (`docs/AUTH.md`, step 6) and ask your first
  developers to use **Sign in with GitHub**. Supabase's built-in email only reaches members of your
  own Supabase team, and only a few messages an hour, so other people's confirmation emails don't
  arrive until you set up your own email sender there.
- **Authentication, Providers, Email**: keep "Confirm email" **on**. Invitations trust the address a
  person signed up with.

Now sign in, create a workspace, connect GitHub, add your own AI keys under **Integrations** and index a
repository. Ask your first developers to add **two** keys from different providers, for example Google Gemini and
OpenRouter: a free key can run out after a few reviews, and the other one then takes over.

## 9. Backups off the server

A backup is made every night at 00:30 UTC and kept on the server for 7 days. It also has to be
somewhere else, or losing the server loses both. In the Oracle console:

1. **Storage, Object Storage, Buckets, Create bucket**: name it `devpilot-backups`, keep the rest. It is private.
2. Open it, **Management, Pre-authenticated requests, Create**: target **Bucket**, access **Permit
   object writes**, listing off, expiration a year or more ahead. Put a reminder in your
   calendar: after that date backups stop reaching the bucket.
3. Copy the address it shows (it is shown once) into `BACKUP_UPLOAD_URL` in the settings.

That address can only add files: someone who breaks into the server can't read or delete the
backups you already have (a file of the same name could be overwritten). The backups are encrypted before
they leave the server.

Try it, then prove the backup can be restored:

```bash
sudo devpilot backup
sudo devpilot check-backup /var/backups/devpilot/devpilot-DATE.dump.gpg
```

To stop the bucket from filling up (20 GB are free), add a **lifecycle policy rule** to it that deletes objects
after 30 days. Oracle first needs a policy that allows this, in **Identity & Security, Policies**, in the root compartment:
`Allow service objectstorage-REGION to manage object-family in tenancy`, with your region's
identifier, for example `af-johannesburg-1`.

## 10. Know when it breaks

Two free services tell you by email:

- **[UptimeRobot](https://uptimerobot.com)**: an HTTP monitor on
  `https://YOURNAME.duckdns.org/api/v1/health/ready`. It answers 503 when the database or Redis is down.
- **[Healthchecks.io](https://healthchecks.io)**: a check with a period of 1 day and a grace time of
  3 hours. Put its ping address in `BACKUP_PING_URL`. You get an email when a night passes
  without a backup that worked.

## Everyday commands

On the server:

| To | Run |
|---|---|
| install the newest version from `main` | `sudo devpilot update` (backs up first) |
| apply changed settings | `sudo devpilot deploy` |
| see what is running, and the last backup | `sudo devpilot status` |
| follow the logs | `sudo devpilot logs` |
| list the commands | `devpilot help` |

Merging to `main` doesn't change the server; `update` does. The old version keeps running while the new
one is built and the database is brought up to date; if either fails, nothing is replaced. The switch at the
end took about 5 seconds in our trial.

Ubuntu installs its security updates by itself. Some need a restart: `sudo reboot` now and then. Everything
starts again by itself.

## Restoring

`restore` loads the backup next to the database in use, shows what it holds, and replaces the
one in use only after you type `restore`. The previous database is kept under another name.

```bash
sudo devpilot restore /var/backups/devpilot/devpilot-DATE.dump.gpg
```

**A new server after losing the old one:** do steps 2 to 4, put your saved copy of the settings in
`/opt/devpilot/infra/server/.env` in place of the new file, and run `sudo devpilot update`. Download the newest
backup from the bucket in the Oracle console, send it over with `scp` as in step 5, and run
`devpilot restore` on it. Then point the DuckDNS name at the new address.

## If something fails

| You see | Likely cause |
|---|---|
| The address doesn't open at all | the two ingress rules (step 2) are missing, or the DuckDNS name has another IP address |
| The browser warns about the certificate | Caddy couldn't prove the name is yours. Fix the two things above, then see `sudo docker logs devpilot-server-caddy-1`; it keeps trying by itself |
| `these settings are empty` | fill in the ones it names, then `sudo devpilot deploy` |
| `the database could not be prepared` | the lines above it say why; the previous version is still running |
| `it did not start` | `sudo devpilot logs`. "Refusing to start" names the unsafe setting |
| Sign-in sends you to localhost | the Supabase Site URL or Redirect URLs (step 8) |
| GitHub data only changes after **Sync now** | the webhook address or secret of the GitHub App (step 5); its **Advanced** page shows failed deliveries |
| Repositories stay on "Queued" | `sudo devpilot status` should show `worker` as running |
| `could not be sent to BACKUP_UPLOAD_URL` | the pre-authenticated request has expired or was deleted: make a new one |
| The server stopped by itself | Oracle reclaimed it as idle: start it in the console |

Changing `POSTGRES_PASSWORD` in the settings doesn't change it in the database, so leave it alone.

## What was checked

On 2026-12-13, on a throwaway Ubuntu 24.04 system with 3 GB of memory and a firewall that lets in only SSH, like
Oracle's: steps 4, 6 and 7 with made-up settings, updates, a database change that fails halfway, the nightly backup
with its upload, a damaged backup, an expired upload address, a restore, and a restart. Both images were built for
ARM under emulation, and the web image served a page there.

**Not checked yet:** a real Oracle server, a certificate from Let's Encrypt, the bucket, and signing in and
connecting GitHub on such a server.
