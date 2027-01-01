# Development log

Newest first. Each entry says what changed, what was run, and what is still open. Test numbers are
from runs that were actually executed.

## Python imports point at the right file (2027-01-01)

- **The standard library is no longer taken for a file of the same name.** In the package `flask`, `import typing` was linked to `flask/typing.py`, so that file seemed to have users
  it doesn't have. Files run as scripts still find each other, unless the package's own file has a standard library name.
- **A missing file of the repository's own package says "file not found"** instead of counting as an outside package. A folder needs an `__init__.py` to count as such a package, because
  `alembic/` and the like often hold only scripts.
- Maps don't have to be built again: which file an import means is decided when the map is read.
- Known: inside a package, an outside package with the name of a file there is still linked to that file. Django's `proj/celery.py` is an example. Imports alone don't tell the two apart.

Checks:

- Read with the old and the new code: DevPilot and four public projects. Wrong matches removed: 26 imports in Flask, 8 in Celery, 4 in DevPilot. Nothing changed in HTTPX and the
  full-stack FastAPI template. No import in them became "file not found".
- API: the whole suite on PostgreSQL 16 (2,194 passed, 11 skipped), migrations, ruff and mypy pass.
- The web app is unchanged, so its tests were not run here; CI runs them.

## Fewer false alarms in reviews (2027-01-01)

In the first measurement, 5 of 10 changes without a bug got a finding anyway.

- **The diff now says what it leaves out.** The model called a class undefined that stood just above the lines it was shown. It now reads "lines 20 to 35 exist but are not shown".
- **The review reports only what can really go wrong**, with an input that can occur. What only unseen code can answer goes under "Not assessed".
- **Measured again with the same 30 examples:** 20 of 20 bugs caught as before, 2 of 10 false alarms instead of 5, none of them critical or high. The review was improved with these
  same examples, so the figure flatters it, and the results page, the README and the home page say so.
- **The results page says which model answered.** `gemini-3.5-flash` was asked and Google reported `gemini-3.6-flash` every time. That wasn't recorded in December, so a part of the
  difference may come from the model.
- Two false alarms are left: one asks for a check the types already make, one asks the code to enforce a limit that only the description mentions.
  That second one is debatable. The examples stay as they are, so that the score can be compared.

Checks:

- The review score was measured with the real provider, one try for each of the 30 examples.
- API: the whole suite on PostgreSQL 16 (2,184 passed, 11 skipped), migrations, ruff and mypy pass.
- Web: lint, types, 929 tests and the production build pass. Tests compare the site's figures and all 30 examples with the results page.
- Not checked: pull requests the review was not improved with. There is one try per example.

## People can delete their own account (2027-01-01)

The privacy page had to say that someone must write an email to have their account deleted.

- **Settings, Delete account…** says first which workspaces go with it, which ones stay without the person's name, and which have to be handed over first. Then it asks for the address.
- **All or nothing.** The data and the sign-in at Supabase go together. If Supabase refuses, nothing is deleted.
- **No powerful key on the server.** The sign-in is deleted with the person's own token, through a function at Supabase that only ever deletes its caller
  (`infra/supabase/delete_own_account.sql`, [`AUTH.md`](AUTH.md) step 8).
- **The person's address leaves the audit log**, also in workspaces they left long ago. What happened stays.
- **An old token can't bring the account back.** It stays valid for up to an hour or more, and every first request used to make a profile. An id without a name is kept for 7 days
  (migration 0021).
- Two owners who leave at the same moment can't leave a workspace without an owner.

Checks:

- API: the whole suite on PostgreSQL 16 (2,178 passed, 11 skipped), migrations, ruff and mypy pass. After that only the shared test settings changed; the tests of this change were run again.
- Among them: a refusal by Supabase undoes everything, two owners leaving at once, row-level security, and the SQL function itself, which deletes its caller and nobody else.
- Web: lint, types, 929 tests and the production build pass.
- In a headless browser (Edge) with sample data, in light or dark at 1440, 1366, 390 and 360 px: a workspace to hand over first, what goes, and a refused deletion. Nothing is wider than the screen.
- Not checked: a real deletion at Supabase, which needs the two steps of `AUTH.md`. A real phone, Safari, Firefox, a screen reader.

## A privacy page for the live site (2027-01-01)

Strangers are about to sign in and share code, and nothing told them what is kept.

- **`/privacy` says for each kind of data** what is kept, who can read it and how it goes away, which services are involved, and what a browser keeps. It says plainly that whoever runs
  the site could read its database.
- **It can't forget a table.** `test_privacy_page.py` fails when the database has one that no entry answers for.
- **It exists only where its owner names themselves** and a way to reach them (`NEXT_PUBLIC_SITE_OPERATOR`, `NEXT_PUBLIC_PRIVACY_CONTACT`). It describes the live site, so a copy on
  another server needs a text of its own (`PRIVACY.md`).
- The sign-in page and the foot of the public pages lead to it. Search engines don't list it.
- There is no button to delete an account yet. The page says so, and `PRIVACY.md` has the steps for when someone asks.

Checks:

- Web: lint, types, 922 tests and the production build pass. API: the two new tests, ruff and mypy pass; the API's own code is unchanged.
- The steps to delete an account were run on a PostgreSQL with sample data: the account and its address were gone, and the history kept its entries.
- In a headless browser (Edge), in light or dark at 1440, 1024, 390 and 360 px. Nothing is wider than the screen.
- Not checked: a lawyer has not read it. A real phone, Safari, Firefox, a screen reader.

## Two GitHub events at once no longer fail (2027-01-01)

Sentry reported an `IntegrityError` from the live server. GitHub tells of a CI run that was requested and of the same run starting almost together. Both events tried to create the run,
and the second failed, so what it said was lost until the next one. Only pull request events were protected against this. The report holds no query by design, so the cause was
found by reproducing it: 14 of 16 new tests failed on PostgreSQL before the change.

- **Whoever comes second uses the row the first one made**: for pull requests, issues, commits and CI runs, and for events as well as syncs (`_rows` in `sync.py`).
- **Events of one repository are taken one at a time**, all of them now and not only those about pull requests.
- **A late event no longer puts old data back.** It could make a finished CI run look unfinished, or a closed issue open.
- A sync saves after each kind of data, so an event never waits while it asks GitHub.
- An account that is disconnected while it is synced is no longer reported as a crash.

Checks:

- API: ruff, mypy and the whole suite on PostgreSQL pass (2149 tests, 11 skipped), 17 of them new. The web app is unchanged.
- Not checked: the live server, which gets this with the next deployment.

## An example review anyone can open (2027-01-01)

To see what DevPilot does you had to sign in and connect a repository. Most people won't do that for a tool they don't know.

- **`/example` is a finished review**: the app's own page with a made-up pull request. Two of its three findings are real bugs and one is wrong on purpose; the page asks which.
- **It can't show what the product doesn't do.** A test sends the change through the API's real routes and compares the answers with the page's file.
- **It needs no server and no account.** It is the second page search engines may list. The home page leads to it.
- **Visits to the home page no longer wake the free server.** Its status box asked for the status on every visit, closed or not. Now it asks once it is opened, and the sign-in page
  wakes the server instead, where the wait is otherwise felt.
- A finding without a place on GitHub shows its file without a link.

Checks:

- Web: lint, types, 911 tests (10 more than before) and the production build pass.
- API: ruff and mypy pass, and the new test with its neighbors (50 tests) passes on PostgreSQL. The API's own code is unchanged, so its whole suite was not run again.
- In a headless browser (Edge), signed out and with no API running, in light or dark at 1440, 1280, 1024, 768, 390 and 360 px: the page, the question answered, the impact and the
  changed files opened. Nothing is wider than the screen. The page has its own title, description, canonical address and sharing picture.
- Not checked: a real phone, Safari, Firefox, a screen reader.

## The live site may be found (2027-01-01)

- The home page of <https://devpilot-online.vercel.app> now asks to be listed: `NEXT_PUBLIC_SITE_URL` is set at Vercel. Checked on the live site: the home page says `index, follow`,
  names its canonical address and has its structured data; sign-in, invitation and missing pages say `noindex`; `robots.txt` names the sitemap, which lists the home page.
- The README no longer says that the free setup was never checked, and the guide names the button as it is now.
- `MARKETING.md` says what Hacker News and DEV allow.
- Not done yet: Google Search Console and Bing.

## The app gets a new look, part 10: task history (2027-01-01)

The task history was a list with everything about every run in one grey line. Which runs failed, or took long, had to be read line by line.

- **Every run is a slip of paper on a rail.** The longer it took, the longer the slip, and red ones failed. Above them: how many ran, how many failed, how long one usually takes
  and the tokens used.
- **The chosen run is a receipt**: what, where, by whom, how long, the result, the model and the tokens, with a stamp, and the way back to run it again.
- **The list is grouped by day** and short: what it ran on, who ran it, when, and how long. The arrow keys move through it.
- A new filter swaps the runs without an empty page in between, and can be cleared when nothing matches. A failed load can be tried again.

With this, every page has the new layout.

Checks:

- Web: lint, types, 901 tests (6 more than before) and the production build pass.
- In a headless browser (Edge) with 34 sample runs, in light or dark at 1440, 1366, 1280, 1024, 390 and 360 px: a finished and a failed run, a run chosen on the rail and in the list,
  a filter that finds something and one that finds nothing. Nothing is wider than the screen.
- The API is unchanged.
- Not checked: a real phone, Safari, Firefox, a screen reader.

## The app gets a new look, part 9: integrations (2027-01-01)

Integrations were five sections of text below each other. Whether something was connected, and what it was for, stood in different places, and the permissions came before the
connection they belong to.

- **The connections are cables with plugs**: GitHub, DevPilot and the AI providers. What is missing hangs loose, beside the button that connects it.
- **You see it work.** While a sync or a test runs, a dot travels along its cable, and an answer comes back along the cable of the provider that gave it.
- **The order of AI keys is numbered.** "Use first" makes a provider hop to the top, in the list and among the cables. A dashed cable steps in when the first can't answer.
- **What DevPilot may do on GitHub is a list**: what it reads and for which feature, and the one thing it may write.
- Questions stand in the page instead of in the browser's own window, and failed loads can be tried again.
- Members no longer see an empty place where the AI keys are: they see who may change them, and the use of the last 30 days.

Still in the old layout: task history.

Checks:

- Web: lint, types, 895 tests (7 more than before) and the production build pass.
- In a headless browser (Edge) with sample data, in light or dark at 1440, 1366, 1280, 1024, 390 and 360 px: everything connected, nothing connected, a sync and a test under way, the
  form for a key, another provider put first, and a member's page. Nothing is wider than the screen.
- The API is unchanged.
- Not checked: a real GitHub connection and a real AI answer on the new page (their calls are unchanged), a real phone, Safari, Firefox, a screen reader.

## The app gets a new look, part 8: settings (2027-01-01)

Settings were five boxes of small text. You found out what a choice did after making it.

- **The workspace's name has a key**: its first letter, large. While a new name is typed, it already stands in the sidebar, the page path and the invitation as others will see them.
- **Light and dark are two small windows of the app.** The chosen one comes to the top, and the new theme opens over the whole page from where you pressed. The button in the top bar
  and the search window do the same. The arrow keys work, as in any group of radio buttons.
- **Plans show your real use on them** (only where billing is on): look at a plan, and the marker on each gauge moves to its limit.
- **Deleting asks first**, then for the name, whose letters turn red as they are typed. Escape takes it back.
- Fixed: "Saved" disappeared as soon as a new name had been saved. A plan that couldn't be loaded lost its heading.

Still in the old layout: integrations and task history.

Checks:

- Web: lint, types, 888 tests (10 more than before) and the production build pass.
- In a headless browser (Edge) with sample data and billing on, in light or dark at 1440, 1366, 1280, 1024, 390 and 360 px: a new name typed and saved (also one of 69 characters),
  another plan looked at, the theme changed from the page and from the top bar, the question before deleting. Nothing is wider than the screen.
- The API is unchanged.
- Not checked: a real phone, Safari, Firefox, a screen reader, and Paddle's own checkout, whose code is unchanged.

## The app gets a new look, part 7: the team page (2027-01-01)

The team page was three forms in boxes. What a role allows stood in a small line of text, and that line was wrong: it said viewers "can read everything", while opening files,
searching and the assistant need the member role.

- **The roles are stairs, with the people standing on them.** Each step lies on the ones it includes and says what it adds. The steps up to a role light up.
- **Inviting happens on the stairs**: pick a step, and the person appears on it while you type. Those who haven't accepted yet stand there with a dashed edge.
- **When a role changes, the person hops to their new step.** Making someone an admin or owner asks first and says what they will be able to do.
- **Teams show their faces.** Open one and press people to put them on it or take them off. A field to find someone appears above 12 people.
- **The audit log is grouped by day.** A failed load can be tried again.
- Questions stand in the page instead of in the browser's own window.
- The API names the first six people of each team (`member_ids`), in the order they joined it.

Still in the old layout: settings, integrations and task history.

Checks:

- Web: lint, types, 878 tests (23 more than before) and the production build pass.
- API: ruff, mypy and 2131 tests pass (11 skipped). The query for the first members was then rewritten with proper types, and the 223 tests for teams, list limits and route
  security were run again on it.
- In a headless browser (Edge) with sample data, in light or dark at 1440, 1366, 1280, 1024, 390 and 360 px: the owner's page, picking a step, the question before a role change,
  an open team, an invitation just sent, and a member's page. A role change was made to see the hop. Nothing is wider than the screen.
- The contrast of the stairs' text was computed: 4.55:1 or more.
- Not checked: a real phone, Safari, Firefox, a screen reader.

## The app gets a new look, part 6: analytics, and visits are counted (2027-01-01)

Analytics had four boxes of figures, four charts and, below them, a second set of figures with its own period. To compare a bad day in CI with what the AI did you looked in four
places.

- **All days stand on one strip**: CI runs, finished AI work, AI calls and tokens above each other. Point at a day, or use the arrow keys, and every figure is that day's.
- **Up is one thing and down the other**: passed and failed, sent and received. Weekends are shaded.
- **Days that stand out** (most failed runs, most work, most tokens) can be picked with one press.
- **One period for the whole page**, 90 days for the AI numbers too. Changing it keeps the old numbers until the new ones arrive.
- **Every day in numbers** is a table for who prefers one, or can't see the drawing.
- Fixed: the AI usage details read "ask" where they meant answers from the assistant. A failed load had no way to try again. The server setting's name was shown to people who can't
  change it.
- **Visits and loading times of the live site at Vercel are counted** (`docs/MARKETING.md`), without cookies, and with the address reduced to the kind of page. A copy you run
  yourself counts nothing.

Still in the old layout: team, settings, integrations and task history.

Checks:

- Web: lint, types, 855 tests (40 more than before) and the production build pass.
- In a headless browser (Edge) with sample data, in light or dark at 1440, 1280, 1024, 390 and 360 px: the whole period, a chosen day, 7 and 90 days, by model, the table. Nothing is
  wider than the screen.
- Vercel's real scripts in that browser, behind a stand-in for Vercel's network: see `docs/SECURITY.md`. **Not checked: the counters on the live site**, which start with the first
  deployment after this change.
- The API is unchanged.
- Not checked: a real phone, Safari, Firefox, a screen reader.

## The app gets a new look, part 5: code search (2026-12-31)

Search listed boxes of code under a form, each with a "match 72%" that wasn't a percentage of anything.

- **A ruler shows how close each result is**: one tick for each, from the closest to the furthest. A gap shows where the good answers end.
- **The code stands beside the list** (under its row on a small window), with its true line numbers and the words of your question marked. The arrow keys move through the results.
- **From a result you can go on**: the whole file, its dependency map, or the exact lines on GitHub.
- **Your last search is still there when you come back** from a file, for half an hour, without a second AI request.
- **Four examples** to start from, and a plain sentence that search always shows the closest code, even when nothing fits.
- Fixed: viewers got a search box that was always refused. They now read why they can't search.
- Fixed: a long piece of code said that fewer lines were left out than really were.

Still in the old layout: analytics, team, settings, integrations and task history.

Checks:

- Web: lint, types, 815 tests (19 more than before) and the production build pass. Search had no tests of its own before.
- In a headless browser (Edge) with sample data, in light or dark at 1440, 1280, 1024, 390 and 360 px: the empty page, searching, the results. Nothing is wider than the screen.
- The results in those pictures are stand-in answers, because the sample workspace has no AI key. No request was sent to an AI provider.
- The API is unchanged.
- Not checked: a real phone, Safari, Firefox, a screen reader.

## The app gets a new look, part 4: the assistant (2026-12-31)

The assistant looked like any chat. What sets it apart, that every answer rests on lines you can check, was a small list under the text.

- **Sources stand in the margin of the answer.** Point at a [n], or tab to it, and a thread runs to the file and lines it names. Point at a source and it leads back to the text.
- **The first page is one large question box in ink**, with the repository to ask about inside it. Below it are questions about the files most others import, taken from the
  dependency map without AI, and four general ones.
- **A conversation reads like a document**: the question as the title, follow-ups as headings, each with its answer. The question box stays at the foot of the window.
- **Your earlier conversations** are grouped by when you last used them and fold into one button on a small screen. Only the newest 50 could be reached before; now the older ones
  load too.
- **Deleting asks in place** instead of in a browser window, and says so when it fails.
- The model's own "high" confidence is no longer green, and "low" is a warning.
- Fixed: "Copied" showed even when the browser refused. If the repositories couldn't be loaded, the page asked you to index one. Enter sent a question while a word was still being
  composed, as in Japanese or Chinese.
- Fixed on every page: a pale strip showed under the sheet at the end of a long page.

Still in the old layout: code search, analytics, team, settings, integrations and task history.

Checks:

- Web: lint, types, 796 tests (24 more than before) and the production build pass.
- In a headless browser (Edge) with sample data, in light or dark at 1440, 1280, 1024, 390 and 360 px: the first page, a conversation, the thread, a question being answered,
  the answer, the folded list, deleting. Nothing is wider than the screen.
- The follow-up answer in those pictures is a stand-in, because the sample workspace has no AI key. No request was sent to an AI provider.
- The API is unchanged.
- Not checked: a real phone, Safari, Firefox, a screen reader.

## The app gets a new look, part 3: a repository (2026-12-31)

A repository's page was a list of settings. The useful part, which file leans on which, was hidden in tables on the last tab.

- **It opens with "What the rest of the code leans on"**: the five files most others import, with a tick for each file that imports them. A repository without a map gets the
  offer to make one there. CI, open work and a few facts stand beside it.
- **A drawn map for every file**: what it uses on one side, what imports it on the other, and how many files could feel a change. Picking a neighbour draws its map. The rest
  of the tab lists what could be affected by how many steps away it is.
- **The index shows its two steps**: the dependency map, then AI search. When a run fails, it says that the earlier map is still in use.
- **Commits by day, issues as rows, folders with the number of files in them.** "Go to file" now works inside folders too, and a source file leads to its map.
- **Plans, test drafts and doc drafts share one frame.** The model's own "high" confidence is no longer green: nothing had checked it.
- **On a phone the chosen tab is always in view.**
- Fixed: "Copied" showed in these drafts even when the browser refused, and on a page without https the button did nothing at all.

The rules for all this are in `DESIGN.md`. Still in the old layout: assistant, code search, analytics, team, settings, integrations and task history.

Checks:

- Web: lint, types, 772 tests (28 more than before) and the production build pass.
- In a headless browser (Edge) with sample data, in light or dark at 1440, 1024, 390 and 360 px: the overview with and without a map, commits, issues with a plan, files, a file
  with both drafts, the map of the repository and of one file. Nothing is wider than the screen.
- The files, plan and drafts in those pictures are stand-in answers, because the sample workspace isn't connected to GitHub and has no AI key. The map comes from the API.
- The API is unchanged.
- Known: an import of a missing file in the repository's own Python package is counted as an outside package. That is in the API and was so before.
- Not checked: a real phone, Safari, Firefox.

## A refused stand-in key no longer stops AI work (2026-12-31)

A CI analysis ended with "The AI provider rejected the API key", though the main key was fine. Gemini had given no answer for a minute, OpenRouter stood in for it, and
OpenRouter refused its key. That refusal hid the temporary problem, and a refused key is never retried.

- **A stand-in that can't help is skipped.** The next one is asked, and if nobody answers, the temporary error decides, so the usual retries ask the main provider again.
  The log names the stand-in. A key the main provider refuses is still reported at once.
- **Signed links stay out of the logs.** The HTTP client logged every address in full, including the signature in GitHub's link to a CI log (valid for 10 minutes).
  The API and the worker now log addresses without their query.

Checks:

- API on Linux with PostgreSQL: 2130 tests pass, 11 skipped. Eleven of the new tests failed before the change. Lint, types and migrations pass.
- The web app is unchanged. No request was sent to an AI provider for this.

## The app gets a new look, part 2: a review and a CI run (2026-12-31)

"Read the findings" on the dashboard led to a page in the old layout. That page is where the product does its job, so it got the same care.

- **It opens with what to look at first**, as a numbered reading order in ink. Each file shows a tick for every file that depends on it, tall ones for tests, and leads to its
  most serious finding.
- **How the review stands is always in view**: a risk gauge, the open findings, what was read, and links to every part of the page. Low risk is neutral, never green.
- **Findings are easier to read**: the most serious first, with severity as a sign and a word, the file and lines, and the suggestion set apart.
- **"See it in the diff"** goes from a finding to its lines, and the note there leads back. The diff and the impact are still read from GitHub only when asked for.
- **Dismissing a finding can be undone** with one press.
- **The page of a failed CI run** opens with the likely cause and the log lines it rests on.
- Fixed: after dismissing a finding, the page kept showing the old number of findings, and the merge brief wasn't read again.
- Fixed: "Copied" showed even when the browser refused to copy. A review or analysis that couldn't be loaded now offers Try again.

The rules for all this are in `DESIGN.md`. Still in the old layout: a repository's own page, assistant, code search, analytics, team, settings, integrations and task history.

Checks:

- Web: lint, types, 744 tests (40 more than before) and the production build pass.
- In a headless browser (Edge) with sample data, light and dark: a review at 1440, 1024, 390 and 360 px, a CI run at the same widths. Nothing is wider than the screen.
  Also looked at: a review that runs, one with low risk and none at all; the impact, the diff and the comment to post opened.
- In the same browser: "See it in the diff" lands on the note, and dismissing a finding and pressing Undo keeps every number on the page in step.
- The merge brief, impact and diff in those pictures are stand-in answers, because the sample workspace isn't connected to GitHub. Their data comes from the API as before.
- The API is unchanged.
- Not checked: a real phone, Safari, Firefox.

## The app gets a new look, part 1 (2026-12-31)

The home page had been redesigned; the app behind it still looked plain. The home page promises "Know what to check before you merge", so the app now opens with exactly that.

- **The dashboard opens with what to read first**: the most pressing pull request with the finding itself, its file and line, and beside it what comes next, each with its
  reason. Fixed rules decide the order (`lib/attention.ts`), never a model. When nothing is waiting, it says that this doesn't make the changes safe to merge.
- **Ctrl+K (⌘K) goes anywhere**: type parts of the name of a page, a repository or an open pull request.
- **A new frame**: ink around the work, which lies on it as a rounded sheet. The marker in the sidebar slides to the page you choose.
- **Lists are easier to scan**: code reviews, CI runs and repositories lead to our own page with a click anywhere on the row, show their state as a mark, and keep statuses in one
  column. GitHub is one icon away. The repository list fits a phone.
- **Risk is a gauge beside the words.** Low risk is neutral, never green.
- Loading now has the shape of what is coming, and charts grow in under half a second instead of 1.5.

The rules for all this are in `DESIGN.md`. Still in the old layout, inside the new frame: a review's own page, a repository's own page, assistant, code search, analytics, team,
settings, integrations and task history.

Checks:

- Web: lint, types, 704 tests (37 more than before) and the production build pass.
- In a headless browser (Edge) with sample data, light and dark, at 1440, 1024, 390 and 360 px: dashboard, repositories, code reviews, CI. Nothing is wider than the screen.
  The other pages were looked at in their new frame at 1440 px.
- The search window by keyboard in the same browser: Ctrl+K, typing, Enter, Escape. Nothing in it moves when the system asks for reduced motion.
- Contrast computed for the new surfaces: every text pair is at least 4.5:1.
- The API is unchanged.
- Not checked: a real phone, Safari, Firefox. In the sample workspace GitHub isn't connected, and an opened assistant conversation wasn't seen.

## Signing in no longer leads to 0.0.0.0 (2026-12-31)

In Docker, coming back from signing in opened `http://0.0.0.0:3000/dashboard`, which no browser can show. The callback built the full address from the one the web server listens
on. It now redirects by path, so the browser stays where it is. The Docker setup and the one-server setup were affected; Vercel was not.

- **A stricter check of `?next=`.** Browsers drop tabs and tidy up dots, so `/<tab>/evil.example` and `/.//evil.example` lead to another site once they are used without the
  site's own address in front. They now go to the dashboard.
- `AUTH.md`, `GITHUB.md` and `SELF_HOSTING.md` named port 3001 for the development server; it is 3009.

Checks:

- Web: lint, types, 667 tests (24 new) and the production build pass. The redirect tests fail on the old code.
- The real Docker image with a stand-in for Supabase: a whole sign-in return ends at `localhost/dashboard`, signed in, and a failed one at the sign-in page. The old image sent
  the browser to `0.0.0.0:3000`.
- The API is unchanged.
- Not checked: a real sign-in with GitHub on the new image.

## The two failures GitHub found (2026-12-31)

GitHub Actions runs again, and its API job failed.

- **What plugins print was read one byte at a time.** The pipe is unbuffered, so every byte was a call to the operating system: about 3.6 seconds for each megabyte. Blank lines also
  went through a queue one by one. On a slow computer a flood of them ended as a timeout, not as too much output. It was stopped either way. Output is now read in blocks,
  and blank lines count towards the limit without entering the queue.
- **The made-up data of the load checks** was written by a test without system mode, so PostgreSQL's row-level security rightly refused it. Only the test was wrong; the
  script itself connects as the database's owner. It went unnoticed because our own PostgreSQL runs covered chosen files, and this one was not among them.

Checks:

- The whole API suite on Linux with PostgreSQL 16, as GitHub runs it: 2117 passed, 11 skipped. Migrations apply, no drift. ruff and mypy clean.
- Three new tests; the two about reading fail on the old code. The third checks that a hidden process that keeps the pipe open can't hang the host.
- The test that failed on GitHub was repeated in a container limited to a third of a processor. With only the queue fixed it still failed 15 times out of 15; with both fixes it
  passed 6 times out of 6.
- One answer of 60 KB took 60,025 reads of the pipe before, and takes fewer than 50 now.
- The web app is unchanged.

## The home page follows one pull request (2026-12-31)

Below the 3D scene the home page was still text in columns and two numbers. Both sections now show the product at work.

- **One pull request, all the way through** replaces "What it does". The hero's change to `session.ts` goes through Impact, a review, a failed CI run and the Assistant, in four
  worked examples joined by a thread. In two of them visitors can try things: press a file to see what depends on it, press a citation to see its source.
- **How good are the reviews?** is a keyboard with one key for each of the 30 examples, false alarms included. Press one to read the change and what the review said.
  The texts are copied from `REVIEW_SCORE.md`; a test fails when they differ.
- The section on what to read first is told by the pinned story above, so it isn't repeated.
- The ink areas now use the bright status colors in the light theme too. The dark ones were hard to read there.

Checks:

- Web: lint, types, 643 tests (14 new) and the production build pass.
- In a real browser: every demo and all 30 keys, light and dark, by mouse and by arrow keys, on screens from 360x740 to 1920x1080 and a phone held sideways. 95% of frames
  within 16.8 ms while scrolling the whole page. Layout shift at most 0.03. The screen keeps its height for every example.
- With motion turned off everything is there at once.
- The first load grows from 223 to 230 KB of compressed scripts. No new packages.
- The API is unchanged.
- Not checked: a real phone, Safari and Firefox.

## The home page shows in 3D what a change can break (2026-12-31)

The illustration at the top of the home page said little: grey bars for code, leaning a few degrees. It is now a 3D scene that tells what DevPilot does, in real code.
One line of `session.ts` changes, threads run to the four files that import it, a pulse lights each import, and the finding lands in front.

- **Flat first.** The server sends a flat picture with the same story. Three.js is downloaded only once the page is quiet and only where it makes sense: not when motion is
  turned off, data is saved, or the device is weak. If the graphics card gives up, the flat picture returns.
- **It draws only while something moves**, and with fewer pixels on a device that can't keep up.
- **Story, timing and drawing are apart** (`hero-story.ts`, `hero-timeline.ts`, `hero-3d.ts`), so tests can hold the code, the finding and the screen reader's text together
  and check the order of events without a graphics card.
- The sign-in page shows the flat picture too.
- Found on the way: asking the graphics card for shader errors held the page for half a second at the first start; that is off now. Browsers call a fast line far from the
  server "3g", so that no longer counts as slow.

Checks:

- Web: lint, types, 629 tests (54 new) and the production build pass.
- In a real browser with a graphics card: the story from start to end, turning, scrolling apart, leaving for the sign-in page, a finger on a phone, and screens
  from 360x640 to 1920x1080. 95% of frames within 16.8 ms while turning and scrolling. Layout shift at most 0.03.
- The first load grows by about 1 KB. The 3D part, 138 KB, comes after the page is quiet. Starting it held the page for up to 0.2 s on this computer.
- With motion turned off, or without WebGL, the flat picture stays and nothing fails.
- The API is unchanged.
- Not checked: a real phone, Safari and Firefox.

## Motion (2026-12-30)

The design guide allowed one quiet movement. At the owner's request the home page now tells its story with motion, and the app moves smoothly between pages.
[`DESIGN.md`](DESIGN.md) has the rules.

- **Home page:** the illustration has three layers with depth that lean towards the mouse and drift apart on scroll. A pinned section, played by scrolling, shows how a merge
  brief is made: files change, the files relying on them light up, a reading order appears. Blocks rise in, and wheel scrolling is smoothed.
- **App:** pages change with a short fade while the sidebar stays, buttons spring back, the phone menu slides in. No scroll effects there.
- **Nothing depends on it.** The server sends the finished page; scripts take it back to the first step. With motion turned off, or on a screen too low to pin, it is one finished picture.
- `motion` and `lenis` are new. GSAP was left out because its licence isn't an open-source one, and Three.js because of its size: the depth is CSS.

Checks:

- Web: lint, types, 575 tests (7 new) and the production build pass; `npm audit` finds nothing.
- In a real browser: each step of the story, the tilt, the page changes, five screen sizes from 360x640 to 1024x768, and the calm version. Scrolling the whole
  page took 16.7 ms a frame (95% within 16.8 ms), layout shift 0.016, main content after 0.3 s, all on this computer.
- The first load grows from 209 to 221 KB of compressed scripts.
- The API is unchanged; its tests ran with the change before this one.
- Not checked: a real slow phone, Safari and Firefox. Browsers without the newer features show the page without those movements.

## The home page can be found, once it should be (2026-12-30)

The public site had no `robots.txt`, sitemap, canonical address or share picture, and described itself as an "AI-powered developer productivity platform".
[`MARKETING.md`](MARKETING.md) now says what DevPilot is, for whom, and what backs it up; the home page and the README follow it.

- **Hidden unless it asks to be listed.** Every page says `noindex`. Only the home page opts in, and only in a build with `NEXT_PUBLIC_SITE_URL`. So the online site
  stays out of search results until its API works, and copies that other people run never compete with it. A wrongly written address stops the build.
- **The home page** leads with the merge brief and Impact, which it didn't mention, and shows the review score with its false alarms. A test compares
  those numbers with `REVIEW_SCORE.md`.
- **Left out on purpose:** `llms.txt` (Google says it ignores it), FAQ markup (no longer shown since May 2026), and rating or software markup, because
  there are no real reviews to show.
- The name is not unique: other products are called DevPilot, one of them an AI coding tool.

Checks:

- Web: lint, types, 568 tests (11 new) and the production build pass.
- Two production builds, with and without a public address, read the way a crawler does: status, title, description, robots, canonical, share picture,
  `robots.txt`, `sitemap.xml`, and the main text in the HTML the server sends. A missing page is a 404.
- In a real browser, desktop and 360 px, light and dark: the security policy blocks nothing, no sideways scroll, layout shift at most 0.02. The main
  content showed within 0.6 s once the browser was warm; that is on this computer, not on a phone network.
- Load, security and attack checks pass on a throwaway copy built from the changed Dockerfile.
- API: 2039 tests pass, 86 skipped. PostgreSQL: the files with tests that need it, 629 passed; migrations apply, no drift. No Python code changed.
- Not checked: Google, Bing or a real share preview. The site isn't listed until its address is set.

## Limit tests no longer depend on the time of day (2026-12-30)

Usage limits count per clock minute. A test that used up a limit failed when a minute happened to end between two of its requests. The limits
themselves are right, and no code of the app changed.

- Making the minute end between any two requests showed 13 tests with this flaw, among them `test_test_drafts.py` (which failed once on 2026-12-18
  without an explanation) and the ones named in earlier entries.
- Every test now sees one fixed time for limits and the AI token budget (`limit_clock` in `tests/conftest.py`), so new tests get it without
  asking. It also covers daily limits when a run passes midnight UTC. Four separate workarounds are gone.
- A new test moves that clock: whoever waits as long as `Retry-After` says gets through, and a second earlier does not.

Checks:

- With a clock that ends the minute between any two requests: 13 tests failed before. Now every test file that touches a limit passes with that clock (1463 tests).
- API: 2039 tests pass, 86 skipped. ruff and mypy clean.
- PostgreSQL: the files with tests that need it, 629 passed; migrations apply, no drift.
- Web, unchanged: lint, types, 557 tests and the production build pass.

## The first visit to a server someone else runs (2026-12-30)

`GETTING_STARTED.md` was written before the free online setup, and some texts in the app spoke to the person who runs the server.

- **The guide** now covers a server that sleeps: a slow first load, keeping the page open while a job runs, automatic retries, a job that was
  lost, and what a crash report holds. The home page, the welcome page and "Connect GitHub" link to it. A test fails when the guide quotes a text the app no longer has.
- **A long first wait is explained.** After five seconds, "Loading your workspace…" and "Accepting the invitation…" add that the server may still be starting.
- **"Failed to fetch" became words people understand**: no answer from the server, wait a minute, reload. It stays apart from the API's own errors,
  so an invitation can still be tried again, and it is not reported as a crash.
- **A queued index** no longer asks a guest whether the worker is running; it says to cancel and start again, and says nothing while an automatic retry is waiting.
- On a phone, the home page's top bar no longer breaks "Sign in" over two lines.

Checks:

- Web: lint, types, 557 tests (19 new) and the production build pass.
- A real browser against the production build, with a stand-in server that took 9 seconds to answer, then one that didn't answer: the home
  page, the wait, the welcome page and the connect page, on a desktop and at 360 px, light and dark.
- API, unchanged: 2038 tests pass, 86 skipped; ruff and mypy clean. PostgreSQL: the files with tests that need it, 628 passed; migrations apply, no drift.
- Not checked: the real online server, which doesn't exist until January 2027, and a real person following the guide.

## Short problems are tried again (2026-12-30)

Most of this existed: AI calls and ordinary GitHub calls were already repeated with growing waits, and a worker already repeated whole jobs.
Three gaps were left.

- **Without a worker** (`JOB_BACKEND=inline`, the free hosting setup) the first try was also the last: a rate limit or an outage failed a
  review for good. The API now tries again after 1, 2 and 4 minutes. The wait holds no thread and no request, and doesn't delay a
  server that stops. A cancelled job stays cancelled.
- **Downloads from GitHub** (repository snapshots, CI logs) were tried once. A lost connection or an error on GitHub's side is now tried up to
  three times, and a log that stops halfway is read once more. A refusal or a rate limit is not repeated.
- **A provider that asks for a longer wait than 20 seconds** was asked again after 20 anyway, was refused again, and on a free key each
  try can count towards the daily limit. The call now ends at once with the time the provider named; a job then waits at least a minute.

GitHub waits also got a random part, so that requests which failed together don't come back together. Posting a merge brief's comment is still
tried once only: a repeat could post it twice.

Checks:

- API: 2038 tests pass, 86 skipped. ruff and mypy clean. 17 tests are new. Breaking each safeguard on purpose (seven ways) made a test fail each time.
- PostgreSQL: the files with tests that need it, 628 passed; migrations apply, no drift.
- Web: unchanged; lint, types, 538 tests and the production build pass.
- A real server with a job waiting for its next try stopped 0.15 s after being asked to.
- Not checked: a real rate limit from Gemini or a real GitHub outage.

## Every list in pages (2026-12-30)

- Repositories, members, invitations, teams and team members were returned whole. They now take `limit` (at most 100) and `offset`, like the
  other lists. Without them the API gives the first 100.
- The web app searches, filters and offers menus over whole lists, so it fetches further pages itself. It keeps a row once when a list
  moves between two requests, and stops when a page brings nothing new: an API older than the web app ignores the page and sends
  everything, which would otherwise have made it ask forever.
- Issues and pull requests were ordered by a number that repeats across repositories; both now end with their id, so nothing can change
  places between pages.
- **Compression was not added to the API.** Render's documentation names Brotli for web services, and the one-server setup compresses in
  Caddy; doing it again would only use processor time. To confirm on the live API. A list of 200 repositories is about 137 KB, and 10 KB
  compressed.
- Left as they are: a person's own workspaces in `/me` and a workspace's GitHub connections, which come inside another answer.

Checks:

- API: 2021 tests pass, 86 skipped. ruff and mypy clean. 11 tests are new, among them one that reads the API's own description and fails for any list
  without a limit; before the change it named exactly these five.
- PostgreSQL: the files with tests that need it, 610 passed; migrations apply, no drift.
- Web: lint, types, 538 tests (9 new) and the production build pass.
- Not checked: a workspace with more than 100 real repositories.

## Fewer free hours: the web app at Vercel (2026-12-30)

The first real deploy on Render's free plan stopped: it made the settings and Redis, then failed on both web services without giving a
reason. Render had suspended every free service in the workspace two days earlier ("Free Tier Usage Exceeded"): they share 750 hours a
month, and uptime monitors had kept two other apps awake.

- The free setup's web app moves to Vercel (`apps/web/vercel.json`: builds only `main`, runs in Frankfurt). `render.free.yaml` keeps
  the API and Redis. The paid `render.yaml` is unchanged.
- The system status asked the API every 30 seconds, which kept it awake while a page was open. It now asks when the page opens and when
  someone comes back to it. Pages that follow a running job still ask every few seconds, only while it runs.

Checks:

- API: 2010 tests pass, 86 skipped. ruff and mypy clean. No Python code of the app changed.
- Web: lint, types, 529 tests (2 new) and the production build pass. Before the change, a page left open for an hour asked the API
  121 times; now once.
- Vercel's branch rule was checked with the matcher its docs name: `**` covers branches like `feat/x`, a single `*` would not.
- Not checked: a real deploy at Vercel and Render. Render's free hours for December are used up, so the API waits for January.

## Error tracking with Sentry (2026-12-30)

Crashes of the API, the worker and the browser can go to Sentry ([`ERROR_TRACKING.md`](ERROR_TRACKING.md)). Off until a DSN is set.

- A report is built from a fixed list of fields. Sentry's own integrations are off: by default they collect headers, bodies, query
  values, variables and AI prompts, and add headers to calls to other services.
- The API and worker report from the log, where crashed requests and jobs already end up, so no route or job changed.
- The browser uses `@sentry/browser`, downloaded on the first crash only, instead of `@sentry/nextjs`, which brings build tools and
  OpenTelemetry. A page that fails on the web server is reported by the browser with the code that finds it in the server's log.
- A page that crashes now shows an error page with **Try again**.

A review of the finished change found five problems that the first tests had missed, all fixed here with tests: a multi-line message and a
page's address could reach a browser report through its stack; some browser and library messages quote data; the route's pattern
lacked `/api/v1`; some mistyped DSNs crashed the API without naming the setting.

Found on the way: per-minute limit tests can fail when a minute ends between two requests (seen once in this update's runs, in
`test_invitations.py`). The limits themselves are right. Not fixed here.

Checks:

- API: 2009 tests pass, 86 skipped; 47 are new and read what a stand-in Sentry receives over HTTP. Taking the main protections
  away one at a time made them fail. ruff and mypy clean.
- PostgreSQL: the files with tests that need it, 591 passed; migrations apply, no drift.
- Web: lint, types, 527 tests (28 new) and the production build pass.
- Production images against a stand-in Sentry: a crashed page and an unhandled error in Edge, under the enforced security policy, and
  a crashed job in a real Celery worker. Each arrived once, with none of the planted secrets.
- Load (30 people), security and attack checks pass on a throwaway copy: no failed request, nothing from another workspace, 95% of answers within 0.45 s.
- `pip-audit` and `npm audit`: no known vulnerabilities.
- Not checked: Sentry itself (no project exists yet), so neither its display nor that it fetches the source maps.

## SQLAlchemy 2.1 (2026-12-30)

SQLAlchemy 2.0.58 to 2.1.10, IBM Plex Mono 5.3.2 to 6.0.1 and anthropic 2.23.0 to 2.25.0.

- None of the features 2.1 changes in behavior that we looked for (enums, computed columns, composites, loader options, `filter_by`)
  are used here. `greenlet` is no longer installed: only the asyncio part of SQLAlchemy needs it, which we don't use.
- mypy found 25 errors, all from columns whose type 2.1 can't work out (`case` sums, subquery columns, the pgvector distance). They now
  state their type. The queries are the same.
- The font drops the old WOFF files, which only browsers without WOFF2 needed. Every special character the web app's code uses is still in it.

Checks:

- API: 1962 passed, 86 skipped, the same as on SQLAlchemy 2.0, without SQLAlchemy deprecation warnings. ruff and mypy clean.
- PostgreSQL: every file with tests that need it, 591 passed; migrations apply, no drift.
- Load, throwaway copy: alternating with the current version on the same computer. 30 people: 95% of answers within 0.21 to 0.22 s, against 0.31 and 0.60 s. 100 people on one process: 3.5 s, against 4.6 s; both miss the check's 1 s limit, as documented in `docs/CHECKS.md`. No failed requests and no data from another workspace in any run.
- Web: lint, types, 499 tests and the production build pass. Both Docker images build and start.
- `pip-audit` and `npm audit`: no known vulnerabilities.
- Not checked: a real Anthropic answer with the new library, and Neon's or Render's own database.

## Dependency updates (2026-12-30)

The API installs from `requirements.lock`, but Dependabot's Python pull requests change only `uv.lock`. Merging its FastAPI
update (#87) had therefore left FastAPI at 0.165.2. This update moves the files the app really installs from, and `uv.lock` with them.

Moved: FastAPI 0.168.0, SQLAlchemy 2.0.58, google-genai 3.12.0, anthropic 2.23.0, ruff 0.17.8, pytest 9.2.0, supabase-js
2.121.0, eslint-config-next 16.5.3, jsdom 31.3.0, user-event 14.6.15, `actions/checkout` and `actions/setup-node` 7. Not moved
here: SQLAlchemy 2.1 and IBM Plex Mono 6, which are major versions and get their own update.

Checks:

- API: 1962 passed, 86 skipped, the same as before the updates. ruff and mypy clean.
- PostgreSQL: the 18 files with tests that need it, 589 passed, 49 skipped (Linux-only); migrations apply, no drift.
- Web: lint, types, 499 tests and the production build pass.
- Both Docker images build and start: the API imports its code, the web app answers its sign-in page.
- `pip-audit` and `npm audit`: no known vulnerabilities (before: one in pytest, one in a web development tool).
- Not checked: a real answer from Gemini or Anthropic with the new libraries, and the two GitHub Actions updates, because
  CI doesn't run on this account at the moment.

## A free way to put DevPilot online (2026-12-18)

Oracle refused the cards available, so the Oracle server has to wait. `render.free.yaml` runs the web app and the API on
Render's free plan and keeps the database at Neon, whose free plan doesn't delete it after 30 days the way Render's does.

- **No worker**: Render has no free one. `JOB_BACKEND=inline` runs the jobs inside the API; a job running when the API
  restarts or sleeps is lost and is started again from its page.
- **No pre-deploy step** on free services: `python -m app.serve` prepares the database (role, migrations) and only then
  replaces itself with uvicorn, started exactly as the Dockerfile's CMD (a test compares them). A `sh -c "..."` command
  was avoided because Render's docs and forum disagree on how it splits a quoted command.
- Tests keep the free Blueprint in step with the paid one: the same `devpilot-config` but the job backend, the same web
  values, no secrets, every setting real.

Checks:

- API, full suite: 1962 passed, 86 skipped; the doc-reading tests again after the last edit, 830 passed, with one unrelated, timing-dependent failure (test drafts' rate limit) that passed 3 of 3 times alone. ruff and mypy clean.
- 11 new tests. Breaking the free setup on purpose (a paid plan, the worker backend, a different start command,
  starting without a prepared database) made 4 of them fail, one for each break.
- `render.free.yaml` and `render.yaml` pass Render's published Blueprint schema.
- The API image, started with `python -m app.serve` under the free plan's limits (512 MB, 0.1 CPU), against PostgreSQL 16
  whose login user has Neon's kind of rights: first start 145 s, restart 79 s, at most 104 MB; row-level security
  enforced; a failed preparation stops the start. The web image answered its sign-in page after 21 s with 49 MB.
- Not checked: a real deploy on Render and Neon.

## Load and security checks (2026-12-14)

DevPilot had never been load-tested or attacked. `infra/checks/checks.ps1` now does both against a throwaway copy with made-up
data, and looks for secrets and known vulnerabilities. Guide: `docs/CHECKS.md`. It found:

- **The API froze with 100 people.** A request held a database connection while it waited for a second one (its rate
  counter) or for a thread. With 15 connections and 40 threads, a crowd ended up waiting for each other for 30 seconds
  while the processor was idle. Now 15 requests work at a time per process, the others wait without holding anything, and
  5 connections stay spare.
- **Uvicorn's access line was still on in the image.** It holds the query string, so search text reached the log.
- **Old system packages in both images**, and `npm` with its own vulnerable packages in the web image, which never used it.
- **Each signed-in request deleted old rate counters.** Now only the first one of a minute does.

The secret scan's 107 reports were 13 made-up test values and ordinary code; none matched a real key.

Checks:

- API on SQLite, full suite: 1951 passed, 86 skipped (most need PostgreSQL)
- Isolation, access and limit tests on PostgreSQL: 298 passed, 1 skipped.
- ruff and mypy clean. The new tests for the fixes failed before them.
- `checks.ps1 security`, `load` (30 people) and `attack` all pass on the fixed version.
- Load, 100 people: before, 53% of the requests failed; after, none, with half of the pages within 3 seconds on one
  processor.
- Attack: about 7,900 requests as a signed-in owner, 488 of which did real work; no medium or high risks in the API and no 500s.
- Not checked: the same on a real server, anything that waits for GitHub or an AI provider, and the rebuilt images in daily
  use.

## An honest label when nothing was reviewed (2026-12-14)

The automatic review of a pull request that changed only a lockfile said "low risk" and "No problems found". It had read
no file at all.

- **One rule in the API:** a finished review that read no file has no risk level. It also applies to reviews stored
  earlier, so there is no migration.
- **Every place says so:** the list, the review, its Markdown copy, the merge brief, the comment posted on GitHub and the
  dashboard.
- **Found on the way:** a pull request that only added a file that usually holds credentials, such as a `.pem` key,
  was rated "low" too, next to a high-severity finding. It is now "medium", as `docs/REVIEWS.md` says.

Checks:

- API on SQLite, full suite: 1940 passed, 86 skipped (they need PostgreSQL)
- Web, full suite: 499 passed
- ruff, mypy, ESLint and TypeScript clean; the web app builds.
- The new tests failed before the change, for the reason they test.
- Not checked: the new wording in a browser.

## Package updates and a tab icon (2026-12-14)

Nine Dependabot updates for packages were open, and GitHub's checks don't run while the account is locked for billing, so they were
tested by hand.

- **The five Python pull requests would have updated nothing.** They change `uv.lock`, but the app, CI and the image
  install from the `requirements` files, which were further behind. Those now have fastapi 0.165.2, httpx 0.29.0,
  httpx2 2.18.1, google-genai 3.9.0 and anthropic 2.19.0. `docs/VERSIONS.md` and the Dependabot settings explain this.
- **Web:** TypeScript 6.0 (still below the 6.1 limit), lucide-react 1 and jest-dom 8.
- **ESLint stays on 9.** Version 10 passed the lint, but three plugins that Next's lint settings bring support only up to
  9. Dependabot now skips it, as it does TypeScript 6.1 and newer.
- **The browser tab has an icon**: the mark used in the app, as `icon.svg` and `favicon.ico`. A test compares it with the
  one in the app.

Checks:

- API on SQLite with the new packages, full suite: 1937 passed, 86 skipped
- Web with all three updates together, full suite: 493 passed
- ruff, mypy, ESLint and TypeScript 6 clean; the web app builds.
- Each web update also passed lint, types, tests and build on its own.
- Both Docker images build from the new lock files and start.
- The running web app serves `/favicon.ico` and `/icon.svg` without signing in, and the sign-in page links to them.
- Not checked: a real request to Gemini or Anthropic with the new client versions. The tests use stand-ins.

## Advice to add a second AI provider (2026-12-13)

The first reviews through a workspace's own Gemini key failed because the free daily limit was used up. A second
provider already takes over in that case, but nothing told people to add one.

- With one key saved, the AI keys section suggests a second provider.
- The "quota is used up" message and the usage page's banner name that way out, instead of "switch to another model".
  They say it helps reviews and CI analysis: code search and indexing work only with Gemini.
- `docs/AI.md` and the server guide recommend two providers, and say that a second key from the same Google project
  shares the first one's limit.

Checks:

- API on SQLite, full suite: 1937 passed, 86 skipped
- Web, full suite: 491 passed
- ruff, mypy, ESLint and types clean; the web app builds.
- The new tests failed before the change and pass with it.

## How good are the reviews? (2026-12-13)

The AI review now has a measured score, on 30 example changes written for it (`docs/REVIEW_SCORE.md`).

- **20 of 20 known bugs caught. 5 of 10 changes without a bug got a finding anyway**, one of them rated high.
- The examples go through the same review code as the app. Fixed rules decide what counts, not another AI.
- The examples are short and our own, with one try each on one model, so real pull requests will score lower.
- `python -m review_score` runs it again. It is needed after changing the review prompt, and it uses AI requests.
- The status page still listed the audit log as missing; corrected.

Checks:

- API on SQLite, full suite: 1935 passed, 86 skipped, run just before #73 was merged; afterwards the score and deployment tests again: 114 passed, 14 skipped
- ruff and mypy clean.
- All 30 saved answers still match the current review prompt, so the result is about today's code.

## The database and Redis start again with Docker (2026-12-13)

The PC restarted twice in one day. The API, worker and web page came back each time, but `db` and `redis` had no
restart policy in `docker-compose.yml`, so every request failed until they were started by hand.

- Both now use `restart: unless-stopped`, like the other services. `migrate` still runs once and stops.
- A test checks every service, so a new one can't be added without deciding this.

Checks:

- API on SQLite, full suite: 1873 passed, 86 skipped
- ruff and mypy clean; `docker compose config` accepts the file.
- The new test failed before the change and passes with it.
- Not tried: an actual Docker or PC restart with the new setting.

## Automatic reviews and late events (2026-12-13)

GitHub doesn't promise to deliver webhook events in order.

- **A late event no longer reviews the same code again.** When the commit wasn't known, the choice fell back to the pull
  request's time of change, which a label also moves, so a late event could spend another AI request for nothing.
- **A new commit is still reviewed when a later event overtakes it.** If a label event arrives first, it brings the new
  commit but starts no review, so the late event that belongs to the commit has to. Skipping every late event would
  have left that commit without a review.

Checks:

- API on SQLite, full suite: 1872 passed, 86 skipped.
- API on PostgreSQL 16, the review and webhook tests: 654 passed, 14 skipped.
- ruff and mypy clean.
- The new-commit test failed before the second half of the fix and passes with it.

## New users are asked for their own AI key (2026-12-13)

An online server has no AI key, so someone who signs up has to add one before reviews, answers or code search work.
Until now they found out from an error.

- **A short notice** on the dashboard, code reviews, CI/CD, the assistant and search, while the workspace has no key and
  the server can store one. An admin gets a link to Integrations; a member is told to ask an admin.
- **The Render guide sets no `*_API_KEY`** either, and says why: a workspace without a key uses the server's, so everyone
  who signs up would spend the operator's quota. A test keeps both guides that way.

Checks:

- Web: 488 tests passed in 57 files; lint, typecheck and production build clean.
- API: the deployment tests, 50 passed, 14 skipped; ruff clean. No API code changed.
- Opened in Edge at 1280 px (light) and 375 px (dark): the notice shows on the dashboard and not on Integrations.

## Run it on one server (2026-12-13)

`infra/server` runs the whole app on one small Ubuntu server with HTTPS, for the first group of developers. Oracle
Cloud's free server is the target; `docs/DEPLOY_SERVER.md` has every step. The laptop `docker-compose.yml` is unchanged.

- **One address.** Caddy gets the certificate and sends `/api/` to the API and the rest to the web app. Nothing else
  publishes a port. PostgreSQL and Redis are on a network without a way out.
- **One command**, `devpilot`: update, deploy, status, logs, backup, check-backup, restore, github-key.
- **Backups** every night: dumped, encrypted, read back, then sent to an address that only accepts uploads.
- **No AI key on the server.** Each workspace adds its own.
- **Containers can't reach 169.254.0.0/16** except for name lookups: cloud providers serve the machine's details there,
  and Oracle its boot disk.

Trying it on a clean system found faults that reading did not:

- Three services building the same image at once fail on a new server. One service builds it now.
- Compose replaces the running API before it waits for the migration job, so a failed migration took the app down. The
  script prepares the database first, on its own.
- `restore` gave up silently, because an earlier `docker compose exec` had swallowed the typed answer.
- Files pulled by an update were readable by root only, so the app's own user could not have read its code.

Checks:

- API on SQLite, full suite: 1839 passed, 86 skipped (run before this branch was moved onto the merged cleanup; it changes no app code).
- The server's scripts on Linux (Debian, in Docker): 34 passed.
- ruff, mypy and shellcheck clean; the Compose file and the Caddyfile validate.
- Tried on a throwaway Ubuntu 24.04 system with 3 GB of memory and a firewall that lets in only SSH: setup, first build,
  updates, a restart, the nightly backup with its upload, a restore, a damaged backup, an expired upload address.
- A database change that fails halfway: 13 of 13 requests during the update were answered, the same containers kept
  running and the database was unchanged.
- A normal update: the API was away for about 5 seconds, the web app for about 1.
- Both images build for ARM (emulated); the web image served its sign-in page there.
- **Not checked:** a real Oracle server, a Let's Encrypt certificate, Oracle's bucket, and real sign-in and GitHub there.

## Cleanup after an outside code scan (2026-12-13)

GitRoll listed 295 findings in this repository. We fixed the ones that hold up and left the rest.

- **Hard to follow code, split without changing what it does**: `openai_compatible_provider.py` (`generate`),
  `indexing/graph.py` (`import_cycles`, now Kosaraju's two passes), `indexing/pipeline.py` (`run_index`),
  `ci/pipeline.py` (`_analyze`) and `review/diff.py` (`render_file`, `select_files`).
- **Web**: on a narrow window the code reviews list moves its buttons below the title. Changed lines tell a screen
  reader their number and whether they were added or removed. The workspace list is a plain list of buttons; it was
  announced as a listbox but didn't work like one.
- **`DATABASE_URL`'s default in the code has no password.**
- **Left as they are**: the development password in `docker-compose.yml`, `.env.example` and the CI job (the Docker
  database only listens on this machine, existing ones were created with it, and a production API refuses it);
  `role="status"`, `role="group"` and `role="progressbar"`, which are valid; `github/webhooks.py`, which has another change
  waiting.

Checks:

- API on SQLite, full suite: 1849 passed, 72 skipped.
- API on PostgreSQL 16, the tests that touch the changed code: 1438 passed, 5 skipped (50 of 74 test files).
- ruff and mypy clean.
- Web: 473 tests passed in 56 files; lint, typecheck and production build clean.
- The adapter for Groq and OpenRouter got 30 tests first, which passed on the old code and then on the new.
- Old and new code gave the same answer on 30,000 random import graphs, and on 1,500 random selections from 864 real file
  diffs of this repository.
- The code reviews page opened in Edge at 1280, 700 and 375 px: at 700 px the title went from 45 to 266 px wide.

## Workspaces' own AI keys (2026-12-13)

One free Gemini key can't carry many users. An admin can now add the workspace's own keys for Gemini, Anthropic, Groq
and OpenRouter; that workspace's AI then runs on them and never on the server's. How it works: `docs/AI.md`,
"Workspace keys".

- **API**: migration 0020 adds `ai_keys` (one encrypted key per workspace and provider, under row-level security).
  Admin-only routes under `/orgs/{org}/ai/keys` list, save, reorder and remove them. A key is tried with one tiny
  request before it is saved.
- **Encryption**: `app/core/secrets.py`, Fernet with the new setting `SECRETS_ENCRYPTION_KEY`; several keys for
  rotation; each value is bound to its workspace and provider.
- **Which AI is used**: `app/services/llm/workspace.py` decides for every request and job. Jobs now ask for their
  organization's AI (`get_llm(db, org_id)`). Without workspace keys the server's settings work as before.
- **Fallbacks** can now be any provider, in the workspace's order. The server's own fallbacks are unchanged.
- **Validation errors no longer echo the request** (`input` is left out of every 422), because it may hold a key.
- **Fixed on the way**: the AI status showed the Gemini model when the server ran on Groq or OpenRouter, and the
  connection test named the main provider when a fallback had answered.

Checks:

- API on SQLite, full suite: 1819 passed, 72 skipped.
- API on PostgreSQL 16, full suite: 1853 passed, 35 skipped. Three tests were added after it started; their file passed on PostgreSQL in a run of its own (59 passed).
- ruff and mypy clean.
- Migration 0020 on PostgreSQL 16: up, down and up again; `alembic check` finds no difference.
- Web: 472 passed in 56 files; lint, typecheck and production build clean.
- 32 safeguards were broken on purpose, one at a time; a test caught each one (three only after tests were added for them).
- Opened in Edge with made-up data (light, dark and 375 px wide): adding a key, a refused key, several keys, changing
  the order, changing a model and removing keys.
- **Not yet tried with a real provider key**: in every test the providers were stand-ins.

## Dependency map without AI (2026-12-13)

A spent Gemini quota used to leave a repository with half an index, and with it no dependency graph, Impact or
merge brief. None of those need AI, so indexing now builds the dependency map first and saves it whole before the
provider is contacted. How it works: `docs/INDEXING.md`.

- **API**: migration 0019 adds `mapped_files` and, on `repository_indexes`, `map_commit_sha`, `mapped_at`,
  `files_mapped` and the status `mapped`. `run_index` has a map pass and then an AI search pass over the same commit.
  `map_only` carries the reason when only the map is wanted: AI isn't set up, or the workspace's AI requests for
  today are used up. Starting an index is no longer refused for either.
- **Readers**: the graph, Impact and the merge brief show the map's state and commit (`map_facts`). Ask cites an
  import statement at the map's commit and code at the AI index's.
- **Web**: the Overview tab shows the map and AI search separately; search and the assistant offer every repository
  with a finished AI index, also while it is being indexed again.
- **Costs**: an index downloads the repository twice. `indexed_files.relations_version` is no longer used; it stays
  so a worker of the previous version keeps working during a deploy.

Also checked today: posting a merge brief (the entry below) works on the real GitHub. The first comment is on
pull request #41, posted by the app once its Pull requests: write permission was approved. Updating a comment has
not been tried there yet.

Checks:

- API on SQLite, full suite: 1751 passed, 72 skipped, 0 failed. One test (the queue and map-only runs) was added after this run and passed on its own.
- API on PostgreSQL 16, full suite: 1788 passed, 35 skipped, 0 failed (27 minutes).
- ruff and mypy clean.
- Migration 0019 on PostgreSQL 16 with a finished, a failed and a queued index in it: up, down and up again;
  `alembic check` finds no difference.
- Web: 455 passed in 55 files; lint, typecheck and production build clean.
- 25 safeguards broken on purpose. 24 were caught at first; the other one (the queue keeping the reason for a
  map-only run) had no test, got one, and is now caught.
- Opened in Edge with made-up data: light, dark and 375 px wide.
- **Not yet run on a real repository.**

## Posting the merge brief to GitHub (2026-12-13)

DevPilot's first write to GitHub: the merge brief as one comment on the pull request. Off until an admin allows
it for the repository; then a member reads the exact text and confirms it, every time. Rules: `docs/REVIEWS.md`;
the GitHub App's new permission: `docs/GITHUB.md`.

- **API**: migration 0018; `GET` and `POST /orgs/{org}/pull-requests/{pr}/brief/comment` (members) and
  `PUT /orgs/{org}/repos/{repo}/brief-comments` (admins), audited; `app/services/review/brief_comment.py`
  writes the text and posts it. Setting `BRIEF_COMMENT_RATE_LIMIT_PER_MINUTE`.
- **GitHub tokens**: everyday tokens are reduced to reading; a post uses a fresh token for one repository.
- **Web**: **Post to GitHub** under the merge brief, with a warning when the repository is public, and a switch on
  the repository overview.
- **Fixed on the way**: our own comment would have made the review look out of date, as any comment or label did.
  The commit now decides when it is known.

Checks:

- API on SQLite, full suite: 1729 passed, 72 skipped, 0 failed. A few test checks and one wording fix came after that
  run; the feature's own 31 tests passed again with them. ruff and mypy clean.
- API on PostgreSQL 16, full suite: 1768 passed, 35 skipped, 0 failed.
- Migration 0018 on PostgreSQL 16: up, down and up again; `alembic check` finds no difference.
- Web: 448 passed in 54 files; lint, typecheck and production build clean.
- 33 safeguards broken on purpose. 29 were caught at first; the other 4 had no test, got one, and are now caught.
- Opened in Edge with made-up data: light, dark, 375 px wide, a private repository, and a brief that changed
  between reading and confirming.
- **Not tried against the real GitHub.** GitHub's permissions page says Pull requests: write is enough for these
  calls; the tests use a stand-in.

## Merge brief and impact (2026-12-12)

A pull request's page now opens with what to look at first and why. Both parts are worked out from what is
already stored, with no AI request, and neither posts anything or says a change is safe.

- **API**: `GET /orgs/{org}/pull-requests/{pr}/brief` and `.../impact`, any member.
  `app/services/review/impact.py` follows the stored imports from each changed file;
  `app/services/review/brief.py` orders the files by fixed rules (`docs/REVIEWS.md`). No migration, no new
  setting.
- **Web**: the brief loads by itself above the AI review; **Show impact** is a button, because each look is a
  GitHub request.

Checks:

- API on SQLite, full suite: 1694 passed, 72 skipped, 0 failed. ruff and mypy clean.
- API on PostgreSQL 16, full suite: 1730 passed, 35 skipped, 1 failed
  (`test_reviews_are_rate_limited_per_person`, the clock problem described below, not this change).
- Web: 436 passed in 53 files; lint, typecheck and production build clean.
- 25 safeguards broken on purpose, all caught.
- Opened in Edge against a stand-in API with made-up data: light, dark, 375 px wide, before any review, and
  with GitHub not answering. At 375 px a long file path in a review finding pushed the page 297 px sideways
  (older than this change); fixed, now 0.

The full PostgreSQL run for the automatic review fixes below finished after they were merged: 1700 passed,
1 failed. `test_questions_are_rate_limited_per_person` counts questions within one clock minute, so it fails
when the minute ends midway; `test_reviews_are_rate_limited_per_person` has the same flaw. Both reproduced by
moving the clock; the limits themselves work as described. The tests still need a fixed clock.

Still open: not tried with a real pull request. The web app has no tab icon, so browsers log a 404 for
`/favicon.ico`.

## Automatic pull request reviews (2026-12-12)

The first automation from the brief ("review every new pull request"), and the biggest gap against paid
review tools. An admin switches it on per repository; GitHub's `pull_request` webhook then starts the
same read-only review a person would. Nothing is posted to GitHub.

- **API**: `repositories.auto_review` and `pull_request_reviews.automatic` (migration 0017);
  `PUT /orgs/{org}/repos/{repo}/auto-review`, admins only, audited; `app/services/review/auto.py`
  decides, and the review is reserved in the webhook's own transaction and queued after it commits.
- **Web**: a switch on the repository overview, "automatic" in the review list and review page, and audit
  log entries that name the product, not a person.
- **Limits**: each review takes one of the workspace's daily AI requests. A refused one changes nothing: a
  running review is not cancelled for a review that can't start.

Found by a code review of the finished change, each now with a test that failed before the fix:

- Closing and reopening a pull request, or marking a reviewed draft ready, reviewed the same code again.
  The commit now decides, not GitHub's `updated_at`; it is saved when a review starts.
- A push in the same second as the last one, or while the pull request was closed or a draft, could go
  unreviewed.
- A late event could put old data back and repeat a review.
- Two events at once for a new pull request: the second failed on the unique index and was lost.
- A click and an event at the same moment started two reviews.

Checks:

- API on SQLite, full suite: 1661 passed, 72 skipped, 0 failed. ruff and mypy clean.
- API on PostgreSQL 16: the 5 affected test files, 127 passed, including two that hold real simultaneous
  transactions. The full PostgreSQL suite had not finished when this was written.
- Migration 0017 on PostgreSQL 16: up, `alembic check`, down and up again.
- Web: 419 passed in 51 files; lint, typecheck and production build clean.
- 19 safeguards broken on purpose: 18 caught at once. Removing the early save of the commit went unnoticed,
  so a test was added that fails without it.
- The feature itself was merged first (PR #63), with one API test broken by a changed function signature
  (`test_job_isolation.py`); repaired here.

Still open: not tried with a real GitHub webhook or a real model. If the API process dies in the moment
between saving a review and queueing it, that review shows as queued for 30 minutes before another can
start (the same was already true of reviews started by hand).

## Deploying to Render (2026-12-11)

Step 4 toward charging for DevPilot: putting it on the internet. Render was chosen for HTTPS,
deploys from GitHub, managed PostgreSQL with backups and managed Redis, so there is no server to
patch. Until a domain is bought the addresses are Render's `onrender.com` ones.

- **`render.yaml`**: the web app, API and worker from the existing Dockerfiles, Key Value (Redis,
  `noeviction` so Celery's queue is never dropped) and PostgreSQL 16, all in Frankfurt, the closest
  Render region to East Africa. The database and Redis have empty IP allow lists (private network
  only). Smallest paid plans, because free web services sleep, free databases are deleted after 30
  days and workers have no free plan. Deploys from `main`; each app rebuilds only when its folder
  changes.
- **Secrets** live in an environment group made in the Render dashboard (`devpilot-settings`),
  because Render ignores prompted secrets inside a Blueprint-defined group. Non-secret production
  settings are in a Blueprint group; the five addresses are asked for when the Blueprint is applied.
- **`python -m app.db.prepare`** (`app/db/prepare.py`) runs before each API deploy: it creates the
  unprivileged role `DATABASE_ROLE` names if missing (the SQL of `infra/db/init/01-app-role.sql`; a
  test keeps them identical), refuses a role that is a superuser or may bypass row-level security,
  explains when the database user may not create roles, and then migrates. Render's documentation
  doesn't say whether its database user may create roles, so that is the first thing a real deploy
  will show.
- **`DATABASE_URL`** now accepts `postgresql://` and `postgres://` (Render's form) and reads them as
  `postgresql+psycopg://`; before, SQLAlchemy would have looked for psycopg2, which isn't installed.
- **Web image**: `NEXT_PUBLIC_BILLING_PROVIDER` is now a build argument (also passed by Docker
  Compose). Before, any image built from the Dockerfile had billing hidden and no Paddle origins in
  its CSP.
- **Guide**: `docs/DEPLOY_RENDER.md`, from merging to `main` to Supabase redirect URLs, "Confirm
  email", the GitHub App's URLs, and what to do when a step fails.

Checks:

- New tests: 14 in `test_render_blueprint.py` (every setting name in `render.yaml` and in the
  guide's list is a real setting; no secret value in the file; each web value is a Dockerfile build
  argument; the production settings pass the startup check; the health route exists; private
  database and Redis; one region), 13 in `test_db_prepare.py` (4 on PostgreSQL only: the role made
  twice, unprivileged and able to use tables made later; a bypassing role refused; a user who may
  not create roles gets the message), and 4 in `test_config.py`.
- Each safeguard was broken on purpose and its test failed: 19 of 19 on the first run (both URL
  forms, the bypass check, the no-privilege message, the role step and its order, role-name
  checking, the SQL matching Docker's, a misspelt setting in `render.yaml` and in the guide,
  `ENVIRONMENT`, Redis eviction and privacy, the pre-deploy step, the worker's secrets, a secret
  written in the file, the health path, the region, and two Dockerfile build arguments).
- `render.yaml` validated against Render's published schema (`render.com/schema/render.yaml.json`)
  with `jsonschema`: 0 errors; a copy with four deliberate mistakes gave 8 errors.
- `python -m app.db.prepare` on a new PostgreSQL 16 database with Render's URL form: role created,
  migrations to 0016, a second run changed nothing, and the app running as the role reported
  row-level security `enforced`. The same command inside the API image built from
  `apps/api/Dockerfile`, on the Compose network: role created, migrated to 0016.
- The web image built from `apps/web/Dockerfile` with `NEXT_PUBLIC_BILLING_PROVIDER=paddle`: `npm ci`
  passed (TypeScript 5.9.3, the first Docker build since the rollback), the container served
  `/login` with `PORT=3000`, and its CSP had the API address, Supabase and Paddle's origins.
- **API on SQLite:** 1621 passed, 70 skipped, 0 failed (7m18s).
- **API on PostgreSQL:** 1659 passed, 32 skipped, 0 failed (24m31s, PostgreSQL 16 in Docker on Windows,
  unprivileged role, real Redis).
- **ruff:** all checks passed. **mypy:** no issues in 222 files.
- **Web:** no web source changed (only the Dockerfile); the image build above ran `npm run build`.

Not checked: anything on Render itself. Nothing has been deployed yet, so the Blueprint, the
pre-deploy step on Render's database (including whether its user may create roles), Render's
health checks and the backups are untried.

Still open: error tracking and uptime alerts, a staging environment, a custom domain (needed for
Resend to email other people and for Paddle's live approval), and a tried restore from backup.

## Email invitations (2026-12-11)

Step 3 toward charging for DevPilot: a paying team has to be able to bring people in. Before this,
an admin added an existing account directly by email; now everyone, existing account or not, joins
only by accepting an invitation (`docs/INVITATIONS.md`).

- **Invitations** (`app/services/invitations.py`, `app/api/v1/invitations.py`): an owner or admin
  invites an address with a role (only owners invite admins). The link is
  `{WEB_APP_URL}/invite#<secret>`; the secret is 32 random bytes, only its SHA-256 is stored, and it
  is never logged. Accepting needs the secret *and* a signed-in account with the invited address.
  Links last `INVITATION_EXPIRY_DAYS` (7). Inviting the same address again replaces the link, role
  and expiry; withdrawing stops the link. One open invitation per address per workspace (a partial
  unique index decides).
- **Plan limits**: invitations that could still be accepted hold a place under the plan's member
  limit, so a Free workspace can't invite past 3. The limit is checked again when accepting.
  Renewing an expired invitation needs a free place again.
- **Email** (`app/services/email.py`): plain-text mail over SMTP after the invitation is saved. Any
  SMTP service works; the docs use Resend. If sending fails, the invitation is kept, the admin sees
  that the email didn't go and can copy the link. With no SMTP host set, the link is shown to copy.
  `SMTP_SECURITY=none` and a non-https `WEB_APP_URL` stop a production API from starting.
- **Limits**: 10 invitations a minute per admin, 50 a day per workspace.
- **Removed**: `POST /orgs/{org_id}/members` (adding a member directly). About 20 test files now
  join people through an invitation (`tests/member_helpers.py`).
- **Data**: `invitations` (migration 0016) under row-level security; a person also sees invitations
  sent to their own address, which is how accepting works before they are a member.
- **Web**: invitations under Members in Settings (invite, resend, withdraw; the link is shown once,
  right after sending, to copy), and an
  `/invite` page that reads the secret from the link's fragment (never sent to a server log), asks
  the person to sign in with the invited address, and joins.
- **TypeScript back on 5.9.3**: Dependabot's move to 7.0.2 broke `npm ci` in the web Docker image
  (eslint-config-next accepts `>=4.8.4 <6.1.0`) as well as `npm run lint`. `package.json` and the
  lockfile are back to 5.9.3, and Dependabot ignores TypeScript 6.1 and later until typescript-eslint
  supports it.

Checks:

- New tests: 36 in `test_invitations.py`, 6 in `invitations.test.tsx`, 10 in `invite-accept.test.tsx`,
  plus changes to `members-card.test.tsx`, `test_me_and_orgs.py`, `test_audit_log.py`, `test_billing.py`
  and `test_security_hardening.py`.
- Each safeguard was broken on purpose and its test failed: 23 of 23 (the email match, the secret's
  hash, withdrawn and expired links, re-clicking after leaving, the plan limit when inviting and
  accepting, role checks on invite, resend and withdraw, already-a-member, both rate limits, rotating
  the secret, storing only the hash, pending and expired invitations in the count, and both new
  production settings checks). The first run caught 21; renewing an expired invitation in a full
  workspace got a new test, and one change hadn't been applied by the script and was re-run.
- The first PostgreSQL run found a bug SQLite can't show: `FOR UPDATE` on the invitation query also
  covered the joined inviter row, which PostgreSQL refuses. It now locks only the invitation.
- Migration 0016 on a new database: `alembic upgrade head`, `alembic check` clean, downgrade to 0015
  and up again, `alembic check` clean; row-level security on and forced with the tenant policy; the
  partial unique index is in place.
- **API on SQLite:** 1593 passed, 67 skipped, 0 failed (7m53s).
- **API on PostgreSQL:** 1628 passed, 32 skipped, 0 failed (29m49s, PostgreSQL 16 in Docker on Windows,
  unprivileged role, real Redis), after the lock fix.
- **ruff:** all checks passed. **mypy:** no issues in 219 files.
- **Web:** Vitest 405 passed in 50 files; `npm run lint`, `tsc --noEmit` and `npm run build` pass with
  TypeScript 5.9.3.

Not checked: a real email through Resend or any SMTP server (sending is tested against a fake SMTP
server), the `/invite` page in a real browser, and `npm ci` inside the web Docker image.

Still open: old invitations are never deleted (withdrawn, expired and accepted rows stay; they are
small and hold no place), and Supabase's "Confirm email" must be on in production, since accepting
trusts the account's email address.

## Plans and billing through Paddle (2026-12-11)

Step 2 toward charging for DevPilot. Paddle was chosen because it is the merchant of record (it
handles sales tax and VAT) and pays out to Kenya, where Stripe does not open accounts. Billing is off
by default (`BILLING_PROVIDER=none`), so self-hosted installs are unchanged.

- **Plans** (`app/services/billing/plans.py`): Free, Starter ($29/$290) and Team ($99/$990), with
  member, indexed-repository, daily-token and daily-request limits from settings. A workspace is on
  its paid plan while its subscription is `active`, `trialing` or `past_due`; otherwise Free.
- **Limits**: adding a member and indexing a never-indexed repository are refused with 402 at the
  limit (the organization row is locked first, so two requests can't both take the last place).
  Re-indexing is always allowed. The daily request cap and the token budget come from the plan; a
  plan's 0 means none.
- **Paddle** (`app/services/billing/paddle.py`, `events.py`, `app/api/v1/billing.py`): checkout
  transactions stamped with the workspace id on the server, prorated plan switches, the customer
  portal, and `POST /webhooks/paddle` (signature before parsing, 5-minute timestamp window, repeats
  dropped by event id, older events ignored, a second subscription ending can't downgrade the
  workspace). Paddle's reply bodies are never logged.
- **Data**: `subscriptions` (migration 0015), one row per workspace, under row-level security.
- **Web**: a Plan and billing card in Settings (hidden while billing is off), Paddle.js loaded from
  Paddle's CDN only when a checkout opens, and Paddle's origins in the CSP only with
  `NEXT_PUBLIC_BILLING_PROVIDER=paddle`. The audit log names Paddle for webhook changes.

Checks:

- New tests: 44 in `test_billing.py`, 1 in `test_index_routes.py`, 8 in `billing-card.test.tsx`, plus
  audit-label and CSP tests.
- Each safeguard was broken on purpose and its test failed: 18 of 18 (signature, timestamp window,
  stale and other-subscription events, repeats, member and repository limits and their wiring,
  re-indexing, `past_due`, a plan's 0 tokens and 0 requests, the plan's request cap, a second
  checkout, viewers checking out, the workspace stamp, and the repository check running before any
  usage slot). The first run caught 14 of 17; the three gaps got new tests.
- Migration 0015 on a new database: `alembic upgrade head`, `alembic check` clean, downgrade to 0014
  and up again, `alembic check` clean; row-level security on and forced with the tenant policy.
- **API on SQLite:** 1547 passed, 66 skipped, 0 failed (9m17s).
- **API on PostgreSQL:** 1581 passed, 32 skipped, 0 failed (24m07s, PostgreSQL 16 in Docker on Windows,
  unprivileged role, real Redis). The three tests added after the mutation checks were run on their own
  afterwards: `test_billing.py` and `test_index_routes.py` on PostgreSQL, 70 passed, 1 skipped (SQLite-only).
- **ruff:** all checks passed. **mypy:** no issues in 213 files.
- **Web:** Vitest 386 passed in 48 files; `npm run build` and `tsc --noEmit` (TypeScript 7.0.2) pass. `npm run lint`
  fails before reaching any file: typescript-eslint does not support TypeScript 7, which main's
  Dependabot update brought in. With TypeScript 5.9.3 put in `node_modules` temporarily, eslint and
  `tsc` passed on every file.

Not checked: Paddle's checkout in a real browser (the CSP list comes from Paddle's documentation), and
a real sandbox payment end to end.

Still open: a cap on Free workspaces per person, two admins starting checkouts at the same moment
(both get a transaction; Paddle would create two subscriptions), and emails about payments.

## AI cost controls (2026-12-10)

Step 1 toward charging for DevPilot: a free tier must not be able to run up the AI bill. Both
controls sit in `LLMService`, which every feature's AI call goes through, and both are off (0)
until set, so nothing changes for existing installs.

- **Daily token budget per workspace** (`AI_ORG_DAILY_TOKEN_LIMIT`, `app/services/llm/budget.py`).
  Each provider call (each generation and each embedding batch of 64) reserves an estimate before
  it runs: input characters / 4 plus the call's output limit. The reservation uses the existing
  atomic counter (`try_consume`, which now takes an `amount`), so parallel jobs can't overshoot
  together. Afterwards `adjust` corrects it to the provider's count; a provider that reports none
  (Gemini embeddings) keeps the estimate; a failed call gives it back. A spent budget raises
  `LLMBudgetExhausted`, a subclass of `LLMQuotaExhausted`, so every pipeline already gives up
  instead of retrying; the HTTP mapping returns 429 with `Retry-After` to midnight UTC. Its code
  `budget_exhausted` keeps it apart from the provider's quota on the usage page. No new table: the
  counters are `rate_counters` rows (`org:<id>:ai-tokens`).
- **Cap on simultaneous provider calls** (`AI_MAX_CONCURRENT_CALLS`, `AI_CALL_WAIT_SECONDS`,
  `app/services/llm/gate.py`). A Redis sorted set of leases, taken with one Lua script that drops
  expired leases (Redis server time) and adds one if there is room. Each attempt holds a slot only
  while it runs, not during retry backoff. No slot within the wait raises `LLMBusy` (a
  `LLMRateLimited`): not retried inside the call, 503 with `Retry-After` for requests, a transient
  error (retried later) for jobs. Leases expire after `LLM_TIMEOUT_SECONDS` + 30, so a crashed
  worker frees its slot. If Redis is unreachable the call goes ahead (warning logged).

Checks:

- New `tests/test_llm_cost_controls.py` (26 tests; 3 need a real Redis via `TEST_REDIS_URL` and ran
  against the local Docker Redis, database 15) and 5 new tests in `test_limits.py`, 7 with parameters (one is
  PostgreSQL-only: 60 concurrent reservations of 70 tokens against a 1,000 budget take exactly 14).
- Each fix was taken out again and its test failed (7 checks: the amount check, refund on failure,
  keeping the estimate, not retrying busy, holding a slot per attempt, Redis failing open, the 503).
- New tests on PostgreSQL with a real Redis: 44 passed.
- **API on SQLite:** 1495 passed, 66 skipped, 0 failed (3m49s; the skips need PostgreSQL or `TEST_REDIS_URL`).
- **API on PostgreSQL:** 1529 passed, 32 skipped, 0 failed (19m18s, PostgreSQL 16 in Docker on Windows, whole suite as an unprivileged role, with `TEST_REDIS_URL` set so the Redis call-cap tests ran).
- **ruff:** all checks passed. **mypy:** no issues in 206 files.

Still open: plans and billing (step 2), showing the token budget on the usage page, and setting
`TEST_REDIS_URL` in CI so the Redis tests run there.

## Hardening from the read-through (2026-12-10)

Eight issues the code read-through confirmed, fixed one at a time. Each has a test that fails
without its fix; that was checked by putting each bug back and running the test.

1. **Sync deleted repositories past the first 1,000.** `_sync_installation` ignored the `complete`
   flag from `installation_paginate`, and `upsert_repositories` deleted every stored repository it
   hadn't seen, with its cascaded data. It now deletes only after a complete listing (`complete=`),
   and the sync's message says when the listing was cut short (`MAX_REPO_PAGES`).
2. **A sync job delivered twice ran twice.** The API claims the slot (`begin_sync`) and queued the
   job with `claimed=True`, which skipped every check. Celery delivers again after a crash
   (`acks_late`) and can deliver twice. The job now gets the claim's stamp (`sync_started_at`) and
   `take_over_sync` re-stamps the slot only if it still carries that stamp, so only one delivery
   runs. A message queued by the old code (no stamp) claims the slot itself, as a webhook-started
   sync already did. After a worker crash the slot frees itself after 15 minutes, as before.
3. **Database errors could log bound values.** `make_engine` (and Alembic's engine) now set
   `hide_parameters=True`.
4. **A non-ASCII webhook signature was a 500.** `hmac.compare_digest` raises `TypeError` on a
   non-ASCII `str`; it now compares bytes, so it is a 401.
5. **Ask broke on PostgreSQL after a failed dependency-graph read.** The handler logged the error and
   went on, but the transaction was aborted, so `citations_out` failed with "current transaction is
   aborted". The read now runs in `db.begin_nested()`. The old test only raised an exception; it now
   runs a real failing statement, and on PostgreSQL it fails without the fix.
6. **Index, review and CI audit rows were a second transaction**, written after the job was queued.
   `request_index`, `request_review` and `request_analysis` take an `audit` callback that runs just
   before the commit that creates the reservation, and only if a reservation is made. Behavior
   change: a request whose job could not be queued (Redis down) now stays in the audit log; its run
   shows the queue error.
7. **CORS preflights had no `X-Request-ID`.** CORS is the outermost layer and answers preflights
   itself. A new outermost `RequestIdMiddleware` adds the id and security headers to any response
   that lacks them. The order inside is unchanged, so a 500 still gets CORS headers.
8. **Indexing took no AI usage slot.** Starting an index now calls `enforce_user_rate` (new setting
   `INDEX_RATE_LIMIT_PER_MINUTE`, 5) and `enforce_org_daily` before anything is reserved, like reviews
   and CI analyses. Chosen over a daily embedding-token budget, which stays open.

Checks:

- New tests: 5 in `test_github_sync.py`, 1 in `test_jobs.py`, 1 in `test_security_hardening.py`,
  1 in `test_github_webhooks.py`, 2 in `test_http_hardening.py`, 4 in `test_index_routes.py`, 1 each
  in `test_review_routes.py` and `test_ci_routes.py`; `test_ask_graph.py` made to run a real failing
  statement.
- **Ask fix on PostgreSQL:** without the savepoint the test fails with `InFailedSqlTransaction`;
  with it, `test_ask_graph.py` passes in full (28 passed).
- **ruff:** all checks passed. **mypy:** no issues in 203 files.
- **API on SQLite:** 1466 passed, 62 skipped, 0 failed (full run on the final code).
- **API on PostgreSQL:** 1496 passed, 32 skipped, 0 failed (full run on the final code, scratch database, PostgreSQL 16 in Docker on Windows, 28 minutes).

Still open:

- A daily embedding-token budget for indexing, and a provider-wide concurrency limit.
- A crashed worker still holds a sync slot until `STALE_AFTER` (15 minutes).

## Private keys withheld whole (2026-12-10)

A read-through found that the credential check worked one line at a time. A private key's
`BEGIN` line was caught, but its body lines (plain base64) were not. A key split across chunks, a
review hunk that changed only body lines, or a CI log tail that started inside a key could send part
of a key to the model.

- `secretscan.secret_lines(lines)` marks whole key blocks: everything from `BEGIN` to `END`, plus
  standalone base64 key-body lines (40+ characters mixing upper case, lower case and digits) and the
  short line that ends a body. Every other line still goes through `contains_secret`.
- It is used by:
  - CI logs (`withhold_secrets`); lines are now cut to length after the check, not before;
  - review diffs (`render_file`, per hunk); `scan_for_credentials` still reports one finding per key;
  - indexing (chunks overlapping a withheld line are skipped);
  - PR titles and descriptions in review prompts;
  - issue titles in plans (`safe_issue_title`, checked before the title is cut).
- `SECRETSCAN_VERSION` is added to the indexing digest **only** for files that have withheld lines,
  so a change to the check re-reads those files once. Other files are not re-embedded.
- The production code reached main in `6bbb410` (pull request #49) without its tests. This entry
  adds the tests, a fix to `test_ci_logs.py`, and the import order in `review/review.py`. Without
  them, main has one failing test (`test_very_long_lines_are_clipped`) and one ruff error.

Checks:

- **API on SQLite:** 1450 passed, 62 skipped.
- **ruff:** all checks passed. **mypy:** no issues in 203 files.
- **The new tests catch the bug:** with `secret_lines` reverted to a per-line check, 9 of them failed.
- **API on PostgreSQL:** 1480 passed, 32 skipped (full run after the commit, scratch database,
  PostgreSQL 16 in Docker on Windows). The first attempt failed to connect because Docker Desktop
  had stopped, so it was re-run.

Still open:

- Prompt text in `ci/analysis.py` built outside `untrusted()` was not re-checked.
- The key-body rule may also withhold standalone base64 blobs, such as certificates or embedded data.
  This is deliberate: it errs toward withholding.

## Background jobs under row-level security (2026-12-10)

Brief phase 8 groundwork, from the open item in `docs/IMPLEMENTATION_STATUS.md` ("Row-level security
for background jobs and webhooks") and `ROADMAP.md`. Jobs used to run in system mode from start to
finish, which every policy lets through (`(rule) OR system`), so a missing filter in a job could read
or change another organization's rows with nothing in the database to stop it.

- `act_for_org` (`app/db/tenancy.py`): narrows a session, including a system-mode one, to one
  organization for the rest of its life. `set_org` alone would not have worked: it leaves the system
  flag on.
- `app/services/job_scope.py`: finds the organization of an installation, a repository, a review and
  a CI analysis by following the same foreign keys as the policies, and `act_for`.
- Indexing, reviews, CI analyses and GitHub syncs call it first thing after a successful claim. The
  claim, heartbeats, cancel checks, saving and `_finish` on the error paths all keep working, now
  scoped. If the work is no longer connected to an organization the session is left as it was and
  the job fails on its own "no longer connected" check, as before.
- Stays in system mode, documented in `docs/SECURITY.md`: each job's claim and lookup, GitHub
  webhooks (an event names an installation; finding its organization means looking across all of
  them), AI usage records (own session, explicit organization) and migrations.
- No migration, no new setting, no web change.

Checks run:

- `tests/test_job_isolation.py` (16 tests): the helper on every database; on PostgreSQL as the
  unprivileged role, a system session acting for org A sees only A's rows in every counted table,
  cannot write B's, keeps that across commit and rollback, and `set_org` afterwards never shows both;
  the four lookups; each of the four jobs runs its body acting for its own organization (and, where
  RLS is enforced, sees only that organization's installations and repositories) and still records a
  failure; the webhook handler is still in system mode.
- Mutation check: with `act_for_org` keeping the system flag, 9 of the 16 fail on PostgreSQL,
  including the four database-level ones.
- API on SQLite: 1435 passed, 62 skipped. API on PostgreSQL 16 as the unprivileged role:
  1465 passed, 32 skipped (scratch database, PostgreSQL 16 in Docker on Windows; the job-isolation
  file alone: 16 passed, none skipped). ruff and mypy clean (202 files).
- Docs brought in line: the `app.system` description in `app/db/tenancy.py` and `docs/SECURITY.md`,
  the table count there (23, not 21), the reasons for the three system-mode exceptions in
  `docs/IMPLEMENTATION_STATUS.md`, and the roadmap line on security basics part 3 (the cancel buttons
  and the enforced CSP are both done).
- Docker (`docker compose --profile app up -d --build --wait`), on the real database with RLS
  enforced: a job session sees all 32 repositories in system mode; acting for each of the three
  workspaces it sees 32, 0 and 0 and no other workspace's installation. One real GitHub sync queued
  through Celery succeeded (109 s, status idle, no errors in the worker log). Indexing, a review and a
  CI analysis were not run in Docker, to save the daily AI quota; their tests above run the real
  claim-narrow-finish path on PostgreSQL.

Still open: GitHub webhooks stay in system mode by design. CI on GitHub has not run since
2026-11-13 (the account is locked for billing), so these results are local runs only.

## Task history (2026-12-10)

The last open item of issue planning: a page listing every issue plan, test draft and docs draft
that ran, without storing the plans or drafts (`docs/TASK_HISTORY.md`).

- New table `ai_tasks` (migration 0014), direct organization rule in `app/db/tenancy.py`, created with
  `rls_statements(only=['ai_tasks'])`. On the local Docker database: row-level security on and forced,
  one policy.
- `app/services/tasks.py`: `recorded_task(...)` wraps everything in a flow after its usage slots are
  taken. So refusals and rate limits leave no row, while a failure after the start (AI error, GitHub
  404, not indexed) is recorded with the API's own message. A row that can't be saved is logged and
  skipped; the draft still comes back.
- The three flows (`plan_flow`, `testgen_flow`, `docgen_flow`) are wrapped without other changes.
- `GET /orgs/{org_id}/tasks`: any member; filters for kind, repository, mine and failed; pages with
  `before`, like the audit log. The issue title is joined at read time.
- Web: **Task history** in the sidebar (Engineering), `components/tasks/task-history.tsx`,
  `lib/tasks.ts`.
- Checked that the tests catch a broken recorder: with failed tasks not saved, 3 of the 10 tests fail.
- Also fixed a flaky test, `test_ai_usage.py::test_a_spent_quota_is_reported_with_when_it_last_happened`.
  It compared rows stamped at run time with a `NOW` fixed when the file was loaded, within 2 minutes.
  It failed once in a 27-minute PostgreSQL run slowed by a parallel Docker build. It now compares with
  the clock at assertion time.
- Runs: API on SQLite 1423 passed, 58 skipped; ruff and mypy clean. API on PostgreSQL: 1448 passed,
  1 failed (the flaky test above, which then passed 3 times alone and in its file), 32 skipped; the full
  PostgreSQL suite was not re-run after that test-only fix. Web 371 tests pass; lint and type-check
  clean; production build passed in the Docker image.
- Open: a folder or README docs draft; how long history rows are kept.

## Docker reads the GitHub App key file (2026-12-10)

Until now the Docker API and worker could not reach GitHub unless the key was pasted into `.env`
inline: Compose blanked `GITHUB_APP_PRIVATE_KEY_PATH`, because a Windows path means nothing in a
container. Now that file is mounted read-only at `/run/secrets/github-app.pem`, and the containers
are pointed there (`${GITHUB_APP_PRIVATE_KEY_PATH:+...}`). With no path in `.env`, an empty
placeholder folder (`infra/docker/no-github-key/`) is mounted and the path stays empty.

- Tried on a throwaway compose file first: Docker Desktop **ignores `create_host_path: false`** and
  creates a mistyped bind source on the host as an empty folder. So `Settings` now treats a key
  path that isn't a file as no key: `github_missing_settings()` lists it, and GitHub calls raise
  `GitHubNotConfigured` instead of `IsADirectoryError`.
- Checked in the real Docker app: the API container read `apps/web/lib/github-links.ts` from
  GitHub with the mounted key, and the worker signed an App token. The web container gets no mount.
- Tests: compose mounts (read-only, the right target, only migrate/api/worker, placeholder holds
  only its note); a key path naming a folder or nothing counts as missing.
- Runs: API on SQLite 1411 passed, 58 skipped; ruff and mypy clean. No web change. PostgreSQL
  suite not re-run (no database change).

## Documentation drafts (2026-12-10)

The first part of documentation generation: drafts you read and paste, never stored.

- `app/services/docgen/draft.py` builds and checks the draft; `app/api/docgen_flow.py`;
  `POST /orgs/{org_id}/repos/{repo_id}/doc-draft` (members). Test files are accepted.
- Shared with test drafts now: `app/services/source_context.py` (the file in numbered pieces,
  related code, test paths) and `app/api/file_flow.py` (repository lookup, path and language
  checks, the live read, related code search). Test drafts behave as before; their 45 tests pass
  unchanged.
- The server finds each name's line itself. Two mistakes caught by trying it before the tests: a
  call on a `def` line (`def other(x): return parse(x)`) counted as defining `parse`, and a bare
  `parse` matched a method before the top-level function. Both fixed and tested.
- Every comment must be only a comment in the file's language; Python docstrings are parsed with
  `ast`, never run.
- Web: a **Draft docs** button next to **Draft tests**, one draft shown at a time;
  `components/repositories/doc-draft.tsx`, `lib/doc-draft.ts`. Line numbers link into the viewer.
- Runs: API on SQLite 1407 passed, 58 skipped; on PostgreSQL 1433 passed, 32 skipped; ruff and mypy
  clean. Web 363 tests pass; lint, type-check and build clean. A real draft in the browser for
  `apps/web/lib/github-links.ts` (TypeScript): a JSDoc comment that passed the check, `lineLink` found
  at line 12, and the line link jumped there.
- Open: a folder or README draft; telling apart names that already have a doc comment.

## Test drafts (2026-12-10)

The first part of brief phase 5: drafts you read, never runs.

- `app/services/testgen/draft.py` builds the draft and checks it; `app/api/testgen_flow.py` reads
  the file and finds related code; `POST /orgs/{org_id}/repos/{repo_id}/test-draft` (members).
- Refused before anything costs: credential files, test files, files that aren't code, bad paths.
  The rate limit and daily cap are taken before the GitHub read.
- Related code search is optional: without pgvector or an embedding model the file alone is used.
- Found while testing: a suggested location of `../outside/test_x.py` came out as
  `outside/test_x.py`, because `lstrip("./")` strips characters, not a prefix. Fixed, with a test.
- Web: a **Draft tests** button in the file viewer, `components/repositories/test-draft.tsx`,
  `lib/test-draft.ts` (the same test-path and language rules as the API).
- Runs: API on SQLite 1363 passed, 58 skipped; on PostgreSQL 1389 passed, 32 skipped. Web 355 tests pass; lint, type-check and build clean. Two real drafts in the browser against Allankw-dev/devpilot.
- Open: running tests (needs a sandbox and a threat model), syntax checks beyond Python, drafts
  for a pull request.

## Security pass (2026-12-09)

An audit of the whole list (secrets, env, exposed files, packages, auth, access, admin routes, rate
limits, CORS, headers, debug, forms, XSS, database), then fixes for what was missing.

- **Already in place, confirmed:**
  - Strict token checking: the algorithm is pinned and the expiry, subject, audience and issuer are
    required.
  - Every route except the health probes and the webhook needs a signed-in user; workspace routes
    check membership, and changes need a role.
  - Webhook signatures are checked over the raw body.
  - Keys are `SecretStr` and never reach the web app.
  - Docker ports listen on loopback only, both images run as non-root, and there is no reload or
    debug mode.
  - Every query is bound: the two f-string statements use a validated role name and fixed constants.
  - No passwords are stored, because sign-in is Supabase's.
  - Untrusted text is rendered as React text.
  - A secret scan of all 410 tracked files and every commit in the history found only a placeholder
    in `docs/GITHUB.md`, now reworded.
- **Gaps fixed:**
  - Code search and the AI connection test called the provider without taking a usage slot first
    (a CLAUDE.md rule).
  - There was no rate limit outside AI.
  - Request bodies had no size limit.
  - There was no statement timeout.
  - A NUL in a search box or `?q=` came back as a 500.
  - Names accepted text-direction characters.
  - Nothing stopped a production start with laptop settings.
  - The CSP was report-only.
  - Next sent `X-Powered-By`.
  - Docker's database password couldn't be changed from `.env`.
  - Dependabot didn't watch the Python packages.
  - The root `SECURITY.md` was out of date.
- **Packages.**
  - `npm audit`: 0 findings before the update. Afterwards it reported one low-severity advisory, in
    `minimatch` under the ESLint TypeScript parser (dev only), fixed in range by `npm audit fix`; back
    to 0.
  - `pip-audit` wasn't run here (downloading the tool was not allowed in this session); it runs on
    GitHub in `security.yml`.
  - Updated within majors as listed in `docs/VERSIONS.md`. Removed two unused web packages; the other
    six that an import scan flagged are peers, types or test config. No unused Python packages.
- **Re-checked:**
  - API on SQLite: ruff and mypy clean; pytest 1316 passed, 58 skipped.
  - API on PostgreSQL (scratch database): pytest 1342 passed, 32 skipped, including the new search-limit test.
  - Web: lint and typecheck exit 0, 346 Vitest tests, build compiles.
  - PostgreSQL cancelled a 2-second query under a 1-second timeout.
  - A real uvicorn server, checked with curl:
    - 413 for a 2 MB body, both declared and chunked;
    - the webhook accepted 2 MB, then refused the signature;
    - 401 without a token;
    - a preflight from another site got 400, and one from the web app got 200;
    - the new header was present.
  - A production `next build`/`next start` in the browser: landing, sign-in, 10 list pages, a
    repository and a code review, with the CSP enforced and no blocks in the console.
  - The built browser bundle holds no credential-looking strings and no server-only setting names.
  - Your current `.env` started in production mode would be refused for two reasons: http origins and
    the default database password. That is expected on a laptop.

## Drafting-paper redesign (2026-12-09)

- **Direction.** The warm cream page with a serif display had become the most common look of generated
  design, so DevPilot moves to drafting paper: a cool blue-grey sheet (`#EEF1F4`), graphite ink (`#13171C`) for
  text and the sidebar, and the same cobalt. The CLAUDE.md rules are unchanged: no purple, gradients, glow or blur;
  cobalt for actions; green, amber and red for status; serif for page titles only.
- **Tokens.** `globals.css` has new light, dark (graphite) and sidebar values. Contrast was computed from the CSS
  itself, including every text pair on every surface and status text on its tint. All pass, and the lowest text
  pair is 5.16:1. Control borders stay at full `border-strong` (3:1).
- **Type and details.**
  - Page titles are 40–44px serif, tracked in; descriptions are 15px, at most 68 characters wide.
  - Big figures are Plex Sans Light with tabular numerals: on the dashboard, analytics and dependencies.
  - Tables use tabular numerals; headings balance their lines, and paragraphs avoid a single last word.
  - Scrollbars are thin and drawn in the theme.
  - Panels get a crisper hairline shadow. The primary button has an inner bottom edge, outline buttons a
    1px lift, and ghost buttons a muted text color.
  - Main content gets more room (32–40px top padding, 32px sides from small screens up).
- **Fixes found while looking.**
  - The analytics summary was four separate cards, against rule 3; it is now one strip.
  - The landing page had an all-caps mono label and 01/02/03 numbers on three features that aren't steps;
    both are gone.
  - The repository tabs showed a stray vertical scrollbar (the tab underline's −1px margin); the row now
    hides vertical overflow.
  - The landing illustration's fixed colors follow the new palette.
- **Figma.**
  - The design file's color variables now hold the new values. The plan allows only one mode per collection:
    `Color` holds dark and `Color (Light)` holds light.
  - The three screens' main areas were rebound to the light variables (300 paints), and their sidebars stay
    ink.
  - The `Page title` style is Instrument Serif 40/44, and `Figure` is Plex Sans Light 30/36.
- **Runs.**
  - Web: lint and typecheck exit 0, 342 Vitest tests pass, build compiles.
  - API, unchanged: ruff and mypy clean (183 files); pytest 1156 passed, 57 skipped.
- **Looked at in the app's browser pane with a real workspace:**
  - the landing and sign-in pages;
  - the dashboard, in light and dark;
  - the repositories list;
  - a repository page.

  To reach the API, Docker's web container was stopped and the dev server ran on 3009, then the container
  was started again. The Files tab showed "GitHub App ID or private key is not configured" from that
  machine's API: a configuration gap, not a design problem.
- **Not looked at:** analytics, assistant, team, code reviews, CI, search, settings and integrations in the
  new palette; real phone width (the pane was narrower than a phone).

## File browser and code viewer (2026-12-09)

- **What.** `GET /orgs/{org_id}/repos/{repo_id}/tree` and `/file?path=` (members and above, like code search) read
  the default branch, or one exact commit, from GitHub through the existing read-only Contents permission. Nothing
  is stored. `ref` must be the default branch or a 40-character SHA, so a request can't name arbitrary refs.
- **Hidden things.** `is_secret_name` is now shared by the indexer and the viewer. Files named like credential
  stores are listed (`secret: true`) but never requested from GitHub. In other files, `withhold_secrets` runs over
  the whole file before the 20,000-line cut, so key blocks are hidden whole. Binary files and files over 500 KB
  are not shown, and each response says why.
- **Web.** A **Files** tab on the repository page:
  - folder listing, folders first;
  - breadcrumb;
  - **Go to file** filter over the tree;
  - file view with line numbers, rendered as text;
  - notes for hidden lines and cut files;
  - **Open on GitHub**.
  The path lives in the URL. Viewers see a note instead, and no request is made.
- **Tests.**
  - API: 17 in `test_file_browser.py`, covering:
    - the tree, with folders, credential files marked, submodules and unsafe paths;
    - refs: the default branch and an exact commit are allowed, other refs refused;
    - credential lines and key blocks hidden; credential files never fetched;
    - binary, very large and long files;
    - paths with spaces; folders and `..` refused; 404s;
    - only GitHub reads;
    - viewers 403, other organizations 404, a suspended installation 409 without a GitHub call;
    - GitHub 500 becoming 502.
  - Web: 8 in `repo-files.test.tsx`.
- **Runs.**
  - pytest without PostgreSQL: 1156 passed, 57 skipped. That run found two mypy errors in test helpers;
    both are fixed, mypy is now clean (183 files), and the affected test files pass again.
  - On PostgreSQL 16 in Docker, the file-browser, changed-files, index-filter and tenant-isolation tests: 166 passed.
  - Web: lint and typecheck exit 0, 342 Vitest tests pass, build compiles.
- **Not verified.** The tab in a browser, and a real repository on GitHub.

## Changed files and a diff viewer on the review page (2026-12-09)

- **What.** `GET /orgs/{org_id}/pull-requests/{pr_id}/files` (any member, like the review) reads the pull
  request's files from GitHub (`/pulls/{n}/files`, up to 3 pages). It returns each file with its hunks, and each
  line with its kind and old and new line numbers. Nothing is stored or written.
- **Hidden lines and caps.** `app/services/review/files.py` withholds credential-looking lines across the whole
  file before capping, so a private key block is hidden from first line to last even across hunks; that covers
  added, removed and context lines. Caps: 2,000 lines per file, 15,000 in all (later files are marked
  `omitted`) and 1,000 characters per line. Binary files come back with `patch_available: false`.
- **Shared pieces.** `parse_patch` now also records old line numbers (an extra field with a default, so the
  review pipeline is unchanged). `app/api/github_http.py` turns GitHub errors into HTTP errors for both this
  route and issue planning.
- **Web.** **Show changed files** on the review page loads the diff only when clicked, cached 5 minutes. Each file
  is a collapsible section, and files with open findings open by themselves. Lines in a finding's range get an
  amber edge, and the finding follows its last shown line. Findings outside the diff are listed at the top of the
  file. Everything renders as text. DESIGN.md now allows faint green and red diff tints, always with `+`/`−`.
- **Tests.**
  - API: 12 in `test_changed_files.py`:
    - line numbers;
    - added, removed and private-key credential lines hidden;
    - binary and renamed files;
    - only GitHub reads and no audit entries;
    - viewers allowed, other organizations 404, unknown pull requests 404;
    - a suspended installation refused without a GitHub call;
    - GitHub 404 and 500;
    - the size caps, long lines, and old line numbers.
  - Web: 4 in `changed-files.test.tsx`.
- **Runs.** ruff and mypy clean (181 files); pytest without PostgreSQL 1139 passed, 57 skipped. On PostgreSQL 16 in
  Docker, the changed-files, review, issue-plan and tenant-isolation tests: 128 passed. Web: lint and typecheck exit
  0, 334 Vitest tests pass, build compiles.
- **Not verified.** The page in a browser, and a real pull request on GitHub.

## Follow-up questions in conversations (2026-12-09)

- **What.** A question asked in a conversation now takes its last `ASK_FOLLOW_UP_TURNS` (3) questions and
  answers along, so a follow-up like "and where is it tested?" works. `app/services/qa/history.py`:
  - **Context, not a source.** The earlier turns are given to the model as one untrusted block after the
    numbered sources. The system prompt says it is context, never to be cited or trusted over the sources.
  - **Old citation numbers.** Earlier answers' `[n]` become `(path:start-end)`, or are dropped if unknown.
    An old number can't pass this answer's citation check, which still accepts only this answer's sources.
  - **Budget.** The newest turns are kept first, within `ASK_FOLLOW_UP_MAX_CHARS` (6000); each answer is
    cut to 1500 characters.
  - **Code search.** The search embeds the new question plus the previous one. Short follow-ups name
    nothing to search for. No extra AI call.
  - **Generate again** uses only the turns before the question it re-asks. `POST /ask` never has history.
    `ASK_FOLLOW_UP_TURNS=0` turns the feature off.
  - **The page says which.** The conversation detail returns `follow_up_turns`, and the hint under the
    question box says whether follow-ups are on.
- **Sign-in page.** The "Supabase isn't configured" message now also covers Docker. There the
  `NEXT_PUBLIC_SUPABASE_*` values must be in the root `.env` before the web image is built, and
  `apps/web/.env.local` isn't used.
- **Tests.** API: 13 in `test_follow_ups.py`:
  - the follow-up prompt holds the earlier turn, with citations spelled out and in the right place;
  - the system rule is there, and citations still only count this answer's sources;
  - the search text;
  - the turn window;
  - turning it off;
  - generating again;
  - `/ask` has no history;
  - the history budget, cut long answers, and no breaking out of the untrusted block;
  - `follow_up_turns` in the detail.

  Web: 3 more in `conversation-view.test.tsx`.
- **Runs.** ruff and mypy clean (178 files); pytest without PostgreSQL 1127 passed, 57 skipped. On PostgreSQL 16 in
  Docker, the follow-up, conversation, Ask, issue-plan and tenant-isolation tests: 101 passed, 1 skipped (only
  meaningful without pgvector). Web: lint and typecheck exit 0, 330 Vitest tests pass, build compiles.
- **Not verified.** Follow-ups with the real Gemini model, and the pages in a browser.

## Read-only issue planning (2026-12-09)

- **What.** A **Plan** button on each issue in a repository's Issues tab (members and above) calls
  `POST /orgs/{org_id}/issues/{issue_id}/plan`. That route:
  - reads the issue's title and description from GitHub (one `GET`);
  - withholds credential-looking lines (the CI-log check);
  - searches that repository's indexed code with Ask's limits;
  - asks the model for a structured plan: summary, steps, risks, open questions and confidence.
  Nothing is posted to GitHub and nothing is stored; the web app renders the plan as plain text with
  exact-commit citation links and a **Copy as Markdown** button. `docs/PLANNING.md` explains it.
- **Citations across fields.** `finalize_citations_in` checks the `[n]` in every part of the plan with one
  shared numbering, in reading order. `finalize_citations` (Ask) now calls it, unchanged in behaviour.
  `citations_out` builds the API citations for both features.
- **Limits.** `ISSUE_PLAN_RATE_LIMIT_PER_MINUTE` (5) and the organization's daily cap are taken before GitHub or
  the AI is called. Usage is recorded as `issue_plan`. Plans aren't audited, like questions (`docs/AUDIT.md`).
- **Tests.** API: 16 in `test_issue_plan.py`:
  - checked and renumbered citations, plus exact-commit links;
  - the issue reaches the model as untrusted text, with a token withheld;
  - the search stays in the issue's repository and organization;
  - the only GitHub call is one `GET`, and nothing is audited;
  - usage is recorded as `issue_plan`;
  - viewers get 403 and other organizations 404;
  - the rate limit hits before GitHub is called;
  - a deleted issue or turned-off issues give 404; a repository with no index gives 409;
  - AI errors give a clear status;
  - the helpers.

  The fake GitHub serves a single issue. Web: 5 tests in `repo-issues.test.tsx`:
  - no button for viewers;
  - plan rendering with commit links and text-only model output;
  - the error message;
  - the Markdown export.
- **Runs.** ruff and mypy clean (176 files); pytest without PostgreSQL 1114 passed, 57 skipped. On PostgreSQL 16
  in Docker, the planning, Ask, tenant-isolation, code-search, repository-page and limits tests: 101 passed,
  1 skipped (only meaningful without pgvector). Not the whole PostgreSQL suite this time. Web: lint and
  typecheck exit 0, 328 Vitest tests pass, build compiles.
- **Not verified.** The Plan button in a browser against a real API, a real model's plan, and a real GitHub issue.
  The tests use fakes for all three.

## Exact-commit citation links and a thread-safe AI fallback (2026-12-09)

- **Fallback provider.** `FallbackProvider` recorded which provider answered by overwriting its own `name` and
  `model`. One instance is shared by every request (`get_llm_service` is cached), so overlapping requests, or a
  failure after an earlier fallback, recorded usage against the wrong provider. It now never changes after
  construction: `GenerationResult.provider` says who answered, `LLMService` records that, and a call where
  every provider failed is recorded against the main one. Providers are de-duplicated once, at construction.
- **Endpoints.** The Groq and OpenRouter URLs, hardcoded twice each in `factory.py`, are now the settings
  `GROQ_BASE_URL` and `OPENROUTER_BASE_URL` with the same defaults. The factory builds both through one helper
  and no longer adds the main provider as its own fallback when it is Groq or OpenRouter.
- **Citation links.** Ask and search linked to `blob/<default branch>/path#L..`, so once the branch moved on a
  link could show different lines from the ones quoted. Migration 0013 adds `indexed_files.commit_sha`.
  Indexing stamps each re-embedded file with the commit it was read at, and a finished run stamps every file
  (they all match that commit then), so links stay right during a re-index too. The backfill fills only
  repositories whose last run finished (`ready`), because after a failed run some files are newer than the
  index's commit. `AskCitation` and `SearchHit` carry `commit_sha`; saved conversations keep it. The web link
  helper uses it when it is a full commit id and falls back to the default branch otherwise (older answers).
- **Docs:** `docs/AI.md` now documents Groq and OpenRouter as main or fallback providers (it said only gemini or
  anthropic), what falls back and what does not, and that a fallback receives the same code. `ASK.md` and
  `INDEXING.md` describe the links.
- **Tests:** API: fallback (8, 6 new), commit stamping during and after runs, organization-scoped lookup,
  citations and search with and without a commit, conversations keeping it. Web: `github-links.test.ts` (5) and
  a message test for commit links. The migration was checked by hand on a scratch PostgreSQL database: upgrade,
  rows for a finished and a failed repository, downgrade to 0012 (column gone), upgrade (the finished one got
  its commit, the failed one stayed empty), `alembic check` clean.
- Runs: ruff and mypy clean (172 files); pytest without PostgreSQL 1098 passed, 57 skipped; web lint and
  typecheck exit 0, 323 Vitest tests pass, build compiles. PostgreSQL 16 in Docker: 1123 passed, 32
  skipped (29 Linux-only process limits, 1 symlink test, 2 checks that only apply without pgvector).
- Not verified: opening a commit link on github.com (links were checked as text), a real Groq or OpenRouter
  call (fallback was tested with fake providers), CI (Actions blocked by the account's billing lock).

## Docker images for the API and web app (2026-12-09)

- `apps/api/Dockerfile`: one image for the API (default command), the Celery worker and migrations.
  Python 3.12.16 slim, pinned by digest; dependencies come from the new `requirements.runtime.lock` (the
  pins of `requirements.lock` minus pytest, ruff, mypy and their dependencies, with hashes, installed with
  `--require-hashes --only-binary=:all:`); runs as uid 10001; the code is owned by root, so the process cannot
  change it. 459 MB.
- `apps/web/Dockerfile`: Next.js standalone output (switched on only in the image, by `NEXT_OUTPUT`), Node
  22.23.5 slim pinned by digest, runs as `node`; only `.next/cache` is writable. `NEXT_PUBLIC_*` are build
  arguments because Next.js compiles them into the browser code. 429 MB.
- `docker-compose.yml`: the new `migrate`, `api`, `worker` and `web` services sit behind the `app` profile, so
  plain `docker compose up -d` still starts only PostgreSQL and Redis. `migrate` must succeed before the API
  and worker start. Every published port is now bound to the loopback addresses `127.0.0.1` and `::1` (the database and the password-less Redis
  were reachable from the local network before). The browser's API address and the API's allowed origin come
  from `API_PORT` and `WEB_PORT`, not from `.env`, after the first run compiled a local-dev `NEXT_PUBLIC_API_URL`
  (port 8000) into the image.
- Binding to `127.0.0.1` alone broke `localhost` on Windows: Python tries `::1` first, nothing answered there, and
  with no connect timeout (as in `.env`) the connection hung; the test suite stalled in its first database
  fixture. Each port is now also published on `[::1]`, and a test requires every `127.0.0.1` port to have its
  `::1` twin. After the change `localhost`, `127.0.0.1` and `::1` reach PostgreSQL, Redis and the API in under
  0.3 s, and Windows shows the four ports listening on those two loopback addresses only.
- In containers the GitHub App key must be inline (`GITHUB_APP_PRIVATE_KEY`): a Windows key path cannot be
  read there, so Compose blanks it. The PowerShell command in `SELF_HOSTING.md` was tested with a throwaway
  RSA key: Compose passed it through intact and the API signed an RS256 JWT with it.
- CI: a new `images` job validates the Compose file and builds both images, then checks that the API image
  imports its code and both run as non-root. Dependabot watches the two base images. New
  `tests/test_deployment_files.py` (13 tests) pins the rules: non-root users, digest-pinned bases, secrets kept
  out of the build context, hash-checked installs, the runtime lockfile matching the full one, the `app`
  profile, localhost-only ports, migrations first. The port test fails against the old Compose file.
- The API suite on PostgreSQL 16 in this Docker setup: 1110 passed, 32 skipped (Linux-only process limits,
  symlinks, two no-pgvector checks), run as the unprivileged role so row-level security is enforced;
  `alembic check` reports no differences.
- Verified on Windows 11 with Docker Desktop 29.10.1: both images build; `docker compose --profile app up -d
  --build --wait` brought all five containers to healthy, `migrate` exited 0; `/api/v1/health` reported
  database ok, Redis ok and `row_level_security: enforced` (the containers use `DATABASE_ROLE`); the worker
  connected to Redis and reported ready. In the built-in browser, the Docker-served landing and sign-in pages
  rendered, the landing page's call to the API container passed CORS (preflight and GET, 200), and the console
  showed no CSP reports on those two pages.
- Two test-suite bugs surfaced while running it against a second test database. The PostgreSQL role the suite
  runs as belongs to the whole server; when it still held grants in another test database it could not be
  dropped and recreated, and the suite silently ran without row-level security. `tests/conftest.py` now reuses
  the role (clearing what it owns in the current database) instead. And
  `test_a_route_that_forgets_to_filter_by_organization_still_cannot_leak` did not skip when row-level security
  was off, so it reported a leak; it now skips like the other isolation tests. After the fix all 24 isolation
  tests run (none skip) and pass on PostgreSQL 16 in Docker.
- Not verified: signing in, GitHub and AI features through the containers (the root `.env` used here has no
  `NEXT_PUBLIC_SUPABASE_*` and a Windows key path, both of which the guide now covers), CI's `images` job
  (runs when this is pushed), and anything about HTTPS or a load balancer.

## Credential handling and cancel auditing fixes (2026-12-09)

Found by reading the code against `CLAUDE.md`; each fix has a test that failed before it.

- Reviews: `render_file` only withheld credential-looking **added** lines, so a pull request that removes a
  leaked key sent the key to the model on its removed line (reproduced with a `ghp_` token). Every line kind is
  now checked. Only added ones are reported as findings, as before.
- The detector missed common formats: unquoted assignments (`.env`, shell, YAML, URL query strings), passwords
  in connection URLs, bearer tokens, JWTs, npm, GitLab and Hugging Face tokens. Added, with 14 new "not a
  credential" cases (calls, indexes, `${{ secrets.X }}`, masked `***`, local and placeholder URLs). Over the
  45,181 lines of this repository, 2 more lines are flagged than before: a test fixture and a placeholder in
  `docs/GITHUB.md`.
- `cancel_job` committed before the route wrote its audit entry, breaking the same-transaction rule. It no
  longer commits; the three routes commit the cancel and the entry together. New test: a failing audit write
  leaves the job queued.
- Windows checks: `mypy` reported 12 errors in `plugins/host/runners.py` (`resource`, `os.killpg` and
  `SIGKILL` exist only on POSIX). The code now uses `sys.platform` checks, which mypy understands; behaviour
  is unchanged. `test_a_hostile_file_of_export_keywords_is_scanned_quickly` failed on this machine (2.2 to
  2.7 s against its 2 s limit) because the JavaScript import pattern tried `\bfrom\b` at up to 2,000
  positions per keyword. The scan is now a few bounded searches per keyword that skip stretches already
  known to hold no quote: 0.1 s for that file. Output is identical to the old scanner on 784 real JS and TS
  files (2,587 imports from this repo's web app, Next.js and TanStack sources). New test for keywords far
  from their string.
- Verified on Windows: ruff and mypy clean; pytest and web results are in the update notes for this
  change. The PostgreSQL-only tests (locks, row-level security) were not run: no PostgreSQL in this session.

## Dependencies tab (2026-12-08)

- The repository page has a Dependencies tab (`?tab=dependencies`, `&file=path` for one file; both bookmarkable)
  that shows the dependency graph from the previous entry: a key-figures strip, the most depended-on files,
  outside packages, circular imports, and a per-file view (imports, imported by, what a change could reach) with
  every line number linking to that line at the indexed commit on GitHub, not the branch, which may have moved.
- Wording is part of the feature: the tab says what it was read from (languages, commit) and what it cannot see;
  a file in an unread language says "unknown, not empty" instead of "no dependencies"; the impact list says it is
  where to start looking, not a guarantee; an unknown path explains why (skipped files are not indexed) and offers
  no pointless retry; before indexing, while indexing, or with no readable files, a plain note replaces the graph.
- Follows `docs/DESIGN.md`: one bordered strip of figures with light-weight numbers, lists instead of card grids,
  mono for paths and line numbers, no new colors (amber only for "file not found" and the unread-language note).
- Verified: web lint, typecheck, `npm run build`; Vitest 317 passed in 39 files (was 295 in 37), including 22 new
  tests for the helpers and the tab (states, links, honest wording, lookup form, 404, retry).
- Not verified: it has not been opened in a browser against a real API (needs Supabase sign-in and an indexed
  repository), so spacing and wrapping of long paths are untested by eye; no keyboard or screen-reader pass beyond
  the roles the tests query.

## Dependency graph: imports, impact and import cycles (2026-12-08)

- Indexing now records each file's imports (`code_imports`, migration 0012) and the API serves a
  repository graph and a per-file view with impact analysis (`/graph`, `/graph/file`). The extractor
  (`relationships.py`) parses Python with `ast` and scans JavaScript and TypeScript with a comment-aware
  tokenizer plus bounded regular expressions; resolution and queries are in `graph.py`. See
  `docs/INDEXING.md`.
- Decisions: store the raw import text and resolve it when the graph is read, so a file added or removed
  cannot leave a stale answer; an absolute Python import is looked up from each directory above the importing
  file instead of by path suffix, so `import json` cannot land on an unrelated `utils/json.py`; a file whose
  text is unchanged is re-read for imports without any embedding when `RELATIONS_VERSION` moves on, so existing
  indexes fill in on the next run at no AI cost; cycles use an iterative Tarjan search (a 5,000-file chain does
  not overflow the stack); the JavaScript scan caps what a statement can span, so a file made of `export`
  keywords is scanned in linear time (tested).
- Found by running the migrations on a real database: migration 0011 built its statements from the live
  table registry, so registering `code_imports` made 0011 fail on a fresh database (the table does not exist
  yet at that revision). `rls_statements()` and `rls_off_statements()` now take `only=`, 0011 lists the 21
  tables that existed then, 0012 names its own table, `CLAUDE.md` says so, and a test fails if a migration
  calls them without `only=`. Databases already at 0011 are unaffected.
- Verified: ruff, mypy; API on SQLite 1043 passed, 27 skipped (was 1006 passed); API on PostgreSQL 16 with
  pgvector 0.6.0 (a sandbox, not Docker), as the unprivileged role: 1068 passed, 2 skipped; on a fresh database
  `alembic upgrade head`, `alembic check`, 0012 to 0011 and back, and a full downgrade to base and up all pass;
  row-level security is on, forced, with its policy on `code_imports`.
- Not verified: the web app (no UI for this yet), a real repository (the tests index small synthetic ones), and
  timing on a large repository: the graph is read into memory per request (about one row per import statement),
  so a repository near `INDEX_MAX_FILES` should be measured before this is called fast.
- Open: a web page (file explorer with imports and impact), using the graph inside Ask so "what could break if I
  change X" cites the importing files, Go, Java and other languages, tsconfig path aliases, and a cache if the
  per-request read proves slow.

## Ask uses the dependency graph (2026-12-08)

- For a question about impact or dependencies, Ask now gives the model import statements as numbered sources
  and a computed summary of how far a change reaches (`app/services/qa/graph_context.py`, `docs/ASK.md`). Why:
  the files that import a function share no words with "what could break if I change it?", so vector search
  never finds them, and the model could only guess. A citation to an import is a real file and line, checked by
  the same code as every other citation; `AskCitation.kind` (`code`, `documentation`, `import`) is new and
  defaults to `code`, so stored conversations still load.
- Decisions: a regular expression picks the questions (no extra AI call, nothing extra for other questions;
  deliberately not the word "change" alone, which most questions contain); import sources are numbered after the
  code and do not use its context budget, so they cannot crowd out what search found; the summary is untrusted
  text in its own block like every other piece of repository text, and a test shows hostile text in it cannot
  close the block; the prompt tells the model what imports cannot show and forbids saying a change is safe; a
  failure to read the graph is logged and the question is answered without it, because the graph only adds.
- Verified: ruff, mypy; API on SQLite 1071 passed, 27 skipped (was 1043); on PostgreSQL 16 with pgvector,
  unprivileged role: 1096 passed, 2 skipped (was 1068). 28 new tests: which questions match, the numbered
  sources and their citations through the API, the summary counts, invented citations removed, the switch,
  failure of the graph, only the hits' files looked up, and the untrusted block.
- Not verified: the fake AI in the tests returns scripted answers, so this shows what the model is given and how
  its citations are checked, not how well the real Gemini model uses it. Try it on a real repository with a
  question like "What could break if I change <a function in a file others import>?" and read the answer against
  the Dependencies tab. Nothing in the Assistant UI marks import citations yet.
- Open: show `kind: "import"` citations as "import" in the Assistant, and the graph as a retrieval step for
  other questions ("trace the authentication process") once this one has been tried on real repositories.

## Plugin host: running a plugin in a box (2026-12-03)

- `app/plugins/host`: `PluginClient` (protocol client), `Limits`, `SubprocessRunner` (development) and
  `DockerRunner`, plus `python -m app.plugins run`. The client assumes the plugin is hostile: deadlines on every
  wait, bounded line reads, a per-call output cap, strict reply checks, a handshake that must match the manifest,
  and a kill of the whole process group at the first violation.
- Decisions: the Docker command is a pure function (`DockerRunner.command`) so every isolation flag can be
  asserted without Docker; a plugin that asks for `network:<host>` is refused (fail closed) because per-host
  filtering needs an egress proxy that does not exist; the development runner refuses any plugin with
  permissions because it cannot enforce them, and says "NOT a security boundary" every time it is used; protocol
  v1 gives a plugin no way to call back, so it sees only the input the host sends; plugin messages and logs never
  reach the person who made the call. The CLI reads the tool input from standard input (`--input -`) because
  PowerShell's quoting of JSON arguments to native programs differs between versions and I could not test it.
- Written test-first (40 tests; many run real plugin processes that hang, drip, flood, lie, crash, leak or hog
  memory and disk). 24 deliberate breaks of the limits, the runners and the Docker flags: the first run missed 2
  (my flood test tripped the protocol check first; the deadline check was masked by the empty-queue path), I
  added tests for a blank-line flood and a slow drip, and 23 of 24 are now caught. The remaining one, the
  explicit deadline check, is masked by the empty-queue path almost every time; telling them apart needs an
  injectable clock. The slow-drip test still proves the behavior, it just does not prove which line did it.
- Verified here: the real-process tests on Linux (as root, so limits root cannot dodge were used: memory, file
  size; the CPU and process-count limits were not tested). Not verified: any real Docker run (none is installed
  here), gVisor, macOS or Windows (on Windows the development runner has deadlines and output caps but no
  memory, CPU or file-size limits, and the tests that need them skip). Not built: wiring to the API and a
  worker, install and settings, the egress proxy, a reviewed seccomp profile, image digests, signing.

## Plugin foundations (2026-12-03)

- First slice of the plugin ecosystem from the brief, deliberately without running any plugin: running a
  stranger's code needs the sandbox, which does not exist yet, and "never in the privileged process" is a
  rule of the brief. What exists: a strict manifest (`app/plugins/manifest.py`), a closed permission list
  with `network:<host>` per named host (`permissions.py`), plain `X.Y.Z` versions and explicit ranges
  (`versions.py`), a folder loader that distrusts the files (`loader.py`), `python -m app.plugins validate`,
  a one-file Python helper speaking JSON lines over stdin/stdout (`plugins/sdk/python`), the `word-count`
  example and `docs/PLUGINS.md`.
- Design choices that matter for safety: a manifest cannot supply a command line (the host picks the
  interpreter from `runtime.language`); unknown and repeated JSON keys are errors, so a typo cannot mean
  "no permissions"; no wildcard, address, port or internal host in `network:`; no permission to modify a
  repository at all; the entry file must stay inside the plugin folder, symlinks included; an unexpected
  crash in a handler is logged for the author but never sent to the caller.
- Written test-first (99 tests: manifest rules, loader, example plugin run as a real subprocess speaking the
  protocol, and a test that fails if `docs/PLUGINS.md` forgets a permission or extension type). 17 deliberate
  breaks of the safeguards were all caught. The README's example commands were run exactly as written.
- Found while writing: the validator reports one problem per field, not every problem; the doc says so.
- Not verified: Windows (the tests keep `SYSTEMROOT` in the plugin's environment because a stripped one can
  stop Python starting there, but I could not run it); the Node.js option is in the manifest but there is no
  Node helper or example yet. Not built: the execution service, install and settings, signing, the directory
  page. The PostgreSQL suite was not re-run in full for this change (no database code changed); a smoke run of
  150 tests, including the isolation and health tests, passes.

## Unprivileged database role by default in Docker (2026-12-03)

- The Docker database container now runs `infra/db/init/01-app-role.sql` on first start (an empty volume):
  it creates `devpilot_app` (no login, not a superuser, no BYPASSRLS), grants it the tables and sequences
  that exist, and sets default privileges so tables the migrations create later are usable too.
  `.env.example` sets `DATABASE_ROLE=devpilot_app`, so a new install is enforced without a step.
- An existing database does not rerun init scripts, so the same file doubles as the one-line recipe in
  `docs/SELF_HOSTING.md` step 6 (it is safe to run again). A missing role would otherwise show up as
  unexplained 500s, so the switch now fails with a message that names `DATABASE_ROLE` and the doc step.
- Written test-first. A test ties the script, the compose mount and `.env.example` together (a fresh
  install breaks if they drift), a PostgreSQL test runs the script twice and checks the role's rights,
  including on a table created afterwards, and one checks the missing-role message. 5 deliberate breaks
  of the script, mount, env default and message: the first run missed one (default privileges outlive the
  tables, so an earlier run made the test pass for free); the test now resets them first and all 5 are caught.
- Simulated a first start on a brand-new PostgreSQL 16 cluster (UTF-8, as the real image creates): init
  script as the entrypoint would run it, `alembic upgrade head`, then the API with `DATABASE_ROLE`: it acts
  as `devpilot_app`, reports `enforced`, a session with no identity sees 0 organizations and the same
  session as its user sees 1.
- Not verified: an actual `docker compose up` (no Docker in this environment). `.gitattributes` now pins
  `infra/db/init/*.sql` to LF line endings so a Windows checkout cannot hand the Linux container a CRLF copy;
  I did not test a CRLF copy, so that is a precaution, not a proven failure.

## Row-level security (2026-12-03)

- Added database-enforced tenant isolation (`app/db/tenancy.py`, migration 0011). One policy per table on
  three per-transaction settings (organization, user, system); tables without their own `org_id` follow
  their parent, so a code chunk is visible only if its repository, installation and organization are. A
  setting nobody set reads as NULL, so a forgotten context shows nothing. Every transaction re-applies the
  session's identity (SQLAlchemy `after_begin`), the settings are transaction-local so a pooled connection
  never carries one over, and `FORCE ROW LEVEL SECURITY` binds the table owner too.
- It only works as an unprivileged role: PostgreSQL skips policies for superusers, and the stock Docker
  user is one. `DATABASE_ROLE` runs every connection as `SET ROLE`; `/health` reports `row_level_security`
  (`enforced`, `not_enforced`, `not_applicable`). The setup SQL in the docs was run, including a table
  created after the role setup.
- Written test-first. The whole API suite now runs as an unprivileged role on PostgreSQL, which found
  three real problems: creating an organization wrote its audit entry before any organization context
  existed; the "slug already taken" and "GitHub installation already connected elsewhere" checks looked
  at other organizations' rows, which a request can no longer see (now an insert with a SAVEPOINT retry,
  and the unique index). The SQLite run then caught a worse one in my first fix: without row hiding
  (SQLite, or PostgreSQL as a superuser) removing the explicit conflict check would have let one
  organization overwrite another's installation. The explicit check is back, with the index as the
  fallback.
- 8 deliberate breaks of the isolation code (policy ignores the organization, reads-only policy, no
  system mode, no FORCE, no re-apply after commit, connection-wide settings, one child table left open,
  context never set) were all caught. A guard test fails when a table is added without an isolation
  decision.
- Measured: on 24,000 synthetic code chunks with the real HNSW index, the retrieval query's median was
  about 1.9 ms with the policies bypassed and 2.0 ms enforced, and the plan still used the index. One
  machine, a small dataset: not a load test.
- Not done: background jobs and webhooks run in system mode (code scoping only); the stock Docker setup
  still connects as a superuser until `DATABASE_ROLE` is set; the suite was not run on PostgreSQL as a
  superuser (the SQLite run covers the same unhidden-rows logic); no run on the Docker image itself.

## Cancel buttons in the web app (2026-12-03)

- Cancel buttons for a queued or running index (repository overview), review and CI analysis (list and
  detail pages), for members and above, using the new API routes. A job cancelled from elsewhere is
  shown as "cancelled" with a plain way to start again; the result panels say it was cancelled instead of
  showing an empty result; the dashboard no longer calls a cancelled review "in progress".
- A found risk, fixed: `IndexCell` looked its status up in a fixed table, so the first `cancelled` from the
  API would have thrown and broken the page. It now shows an unknown status by name. This is why the web PR
  should merge soon after the API PR.
- A 409 on cancel (the job had just finished) is not shown as an error; the list refreshes and shows how it
  ended. Other failures are shown.
- Written test-first (27 new tests); then 7 deliberate breaks of the code, all caught. Looked at the index cell
  in every state, light and dark, in headless Chromium with a temporary preview page (not committed).
- Verified: ESLint and `tsc` clean, 295 web tests pass, production build passes, `npm audit --omit=dev` 0.
- Not verified: the list and page buttons in a browser with real data (they use the shared Button and are
  covered by tests only); the end-to-end flow against a running API and worker.

## Job cancellation, milestone C (2026-12-03)

- Indexing, reviews and CI analyses share one row shape (status, owning `run_id`, heartbeat), so one
  small module (`app/services/job_control.py`) cancels all three: a single conditional UPDATE that
  only touches queued or running rows and clears `run_id`, plus `ensure_owned`, which a running
  worker calls between steps. If the row is no longer its own it raises `JobCancelled` and writes
  nothing. Nothing is revoked in Redis: a message that arrives later finds a cancelled row and does
  nothing, which also fits at-least-once delivery.
- The last check before saving results locks the row (`FOR UPDATE`), so a cancel cannot land between
  "still mine" and "saved": the cancel either wins (nothing saved) or finds the job finished (409).
  The `_finish` helpers now only change queued or running rows, so a late failure can no longer
  overwrite a cancel or a finished result.
- Written test-first: 58 tests (the same 19 rules for all three kinds of job, plus one index-only
  race and one PostgreSQL-only lock test). Before trusting them I broke each safeguard on purpose
  (8 cases) and 4 went unnoticed, so I added tests for those; then all 8 were caught.
- Verified on PostgreSQL 16 with pgvector 0.6.0: all migrations apply to a fresh database,
  `alembic check` shows no drift, the 0010 downgrade/upgrade round trip works, and the whole API
  suite passes. The lock test fails when `FOR UPDATE` is removed.
- Not done: Cancel buttons and the `cancelled` badge in the web app (next branch); cancelling a
  Celery task that is mid-call to the AI provider (the result is discarded instead, so the tokens of
  that one call are still spent); sync jobs and the Ask/chat requests are not cancellable.

## Design pass 3: shared controls and states (2026-12-03)

- Followed the open items in `docs/DESIGN.md`. Added `components/ui/input.tsx` (Input, Textarea, Select,
  Checkbox, Field) and `components/ui/states.tsx` (LoadingState, ErrorState, EmptyState). Six files each
  defined their own `field` class with the faint hairline border; all 24 raw controls and about 30 hand-written
  loading, error and empty blocks now use the shared components. No behavior, API call or copy changed.
- Rule fixes found while reading: the sticky top bar used `backdrop-blur-sm` (rule 1) and is now solid; the
  sidebar group names and the dashboard stat labels were all-caps and are now sentence case (rule 9); the
  workspace popover used `shadow-lg` and now uses the one soft shadow.
- Usability: the phone breadcrumb hid the page title first and now hides the parents instead; the phone menu
  moves focus into the drawer and returns it to the menu button on Escape; the sign-in form uses the shared
  Field, Input and Button; the dashboard and workspace error blocks gained the same Try again as the rest.
- Looked at in headless Chromium with a temporary preview page (not committed): sidebar, fields, invalid
  field, disabled select, loading, error and empty states in light, dark and phone width; the phone drawer;
  the sign-in page. The seeded-data screens were not re-captured.
- Verified: ESLint clean, `tsc` clean, 268 tests pass (15 new: form controls, states, app shell), the
  production build passes (19 routes), `npm audit --omit=dev` 0.
- **Not** verified: pages with real data after this change, Safari and Firefox, a full keyboard tab trap in
  the phone drawer (focus moves in and back, but Tab can still leave it), CI, code search, settings and
  integrations pages by eye. The Figma file still shows pass 1.

## Design pass 2 (2026-11-27)

- Feedback: the all-black, no-accent direction of pass 1 was gloomy and flat. Changed course: warm paper
  light theme by default, warm charcoal dark theme, ink sidebar, one cobalt accent, Instrument Serif
  titles, IBM Plex Sans figures. Purple stays out.
- A headless Chromium (from an npm package) was set up in the sandbox, and a scratch copy of the web app
  with seeded React Query data and a bypassed login was used to look at the real pages for the first time.
  Looked at: dashboard (light, dark, phone), repositories, team and audit log, analytics, assistant, code
  review list and detail, sign-in, landing. The scratch copy is not part of the repo.
- Changes: CSS tokens (`@theme inline` so the sidebar can re-theme itself with `.sidebar-ink`), theme
  default flipped to light (`.dark` class), new `BrandMark`, `Segmented` control, `HeroArt` illustration,
  grouped sidebar with accent marker, serif page titles, light-weight figures, hairline summary strip,
  dashed chart grids and thicker bars, status tags in tables, quieter repeat-run buttons, mono source
  paths, a rebuilt sign-in page and a real landing page, page-load entrance motion.
- Found while looking: serif numerals made "11" read as "ll", so figures use IBM Plex Sans light; the
  first bars were too thin; "Re-run" competed with real next actions as a filled button.
- Contrast recomputed for the final palette: all text pairs 4.5:1 or better, control borders and accent
  marks 3:1 or better.
- Verified: ESLint, `tsc`, 253 tests and the production build pass; `npm audit` 0.
- **Not** verified: pages not listed above, Safari and Firefox, real data, long titles and empty or
  error states in the new theme, keyboard focus appearance.
- The Figma file still shows pass 1 and needs updating.

## Design pass 1 (2026-11-26)

- Reviewed the Next 16 / Tailwind 4 upgrade commit: logic changes read correctly; fixed what it broke
  (it overwrote earlier doc updates, left `components.json` pointing at a deleted Tailwind config, and
  left outdated `npm audit` notes). Added a second lockfile, `apps/api/uv.lock`, that disagrees with
  `requirements.lock` (SQLAlchemy 2.0.58 against 2.0.57); not removed, flagged.
- Found: the code has no gradients at all; purple appeared only on the workspace badge and three chart
  series. The "AI dashboard" feel came from the palette (navy with blue, purple and cyan accents).
- Figma file created with variables (Color dark, Color Light, spacing and radius), IBM Plex text styles,
  components and three screens (`docs/DESIGN.md` has the status). The Figma MCP call limit on the
  Starter plan was reached before the remaining screens could be drawn.
- Code: new tokens in `globals.css`, IBM Plex through Fontsource (replacing Inter and JetBrains Mono),
  `--purple` and `--cyan` removed, charts use ink and grays, workspace badge is neutral.
- Verified: ESLint, `tsc`, 253 tests, production build and `npm audit` (0 findings) pass.
- **Not** verified: how it looks in a browser (none available where this was built), contrast in the
  real UI, the light theme. Decisions to check by eye: `text-primary` links are now near-white and rely
  on underline on hover; the focus ring is the primary color.

## Security foundations, milestone B (2026-11-26)

- **Found by reading the code:** the Ask limit counted `llm_usage` rows, which are written *after* the
  model answers, so a burst of parallel questions all passed the check. The review and CI limits counted
  queued rows with a read-then-insert, which is also racy. No per-organization cap existed.
- **Atomic limits.** New table `rate_counters` and `services/limits.py`: one `INSERT ... ON CONFLICT DO
  UPDATE ... WHERE count < limit RETURNING` takes a slot, in its own short transaction (so the row lock
  isn't held during a slow AI call). Replaces `api/ratelimit.py`, `_check_rate` (CI) and
  `_check_review_rate`. Fixed windows, documented. New optional `AI_ORG_DAILY_REQUEST_LIMIT`.
  Behavior change: a request answered from a cached review or analysis now uses a slot.
- **Audit log.** New table `audit_logs`, `services/audit.py` and `GET /orgs/{id}/audit-log` (admin/owner,
  newest first, keyset paging, optional action filter). Recorded in the same transaction as the action;
  only for actions that actually happen. `org.deleted` is log-only because the rows cascade away with the
  organization. Each entry stores the request id. Team page card shows it, with "Load older entries".
- Migration 0009 (hand-written like the others) creates both tables.
- Verified: ruff and mypy clean; API 796 passed, 15 skipped (SQLite); **809 passed, 2 skipped on
  PostgreSQL 16 with pgvector** (first time the PostgreSQL suite was run in this review); `alembic
  upgrade head`, `alembic check` and a downgrade/upgrade of 0009 pass; web lint, `tsc`, 253 tests and the
  production build pass. The limiter's concurrency test (60 callers, 16 threads, limit 5) gives exactly 5
  slots, and fails against a deliberately naive read-then-write version.
- **Not** verified: the new card in a browser; behavior under real multi-server load; clock skew between
  servers; the Docker Compose setup.
- Open: milestone C (cancel running and queued jobs); audit retention and export; limits for indexing.

## Security foundations, milestone A (2026-11-24)

- API: new `core/middleware.py` (pure ASGI, so streaming still works) gives each request an id,
  adds security headers, writes one access-log line and turns unexpected errors into a JSON 500 that
  names only the request id. `core/logging.py` now adds `request_id` and the access fields to the JSON
  log. New `/health/live` and `/health/ready`; `/health` unchanged for the web status panel.
- Decisions: the middleware sits inside CORS so error responses still carry CORS headers; a caller's
  `X-Request-ID` is kept only if it is 8 to 64 characters of `A-Za-z0-9._-`; the access log never holds
  the query string, headers, body or client IP; API docs are off and HSTS is on when
  `ENVIRONMENT=production`; CORS methods and headers narrowed to what `lib/api.ts` sends; DB connect
  timeout 5 s; a failed health probe is one warning line, with the traceback only at DEBUG (probes run
  every few seconds, so tracebacks would flood the log during an outage).
- Web: `lib/security-headers.mjs` sets nosniff, referrer and permissions policies everywhere;
  `X-Frame-Options` and HSTS only in production, because VS Code's built-in browser shows the dev page
  in a frame. The CSP is **report-only** because it could not be tested in a real browser here, and it
  allows inline scripts because Next.js needs them without a nonce.
- Verified: ruff and mypy clean; API 760 passed, 14 skipped (SQLite); web lint, `tsc`, 225 tests and
  the production build pass. Headers confirmed with `curl` against a real `uvicorn`, `next start`
  (production) and `next dev`. Deliberately breaking the middleware (no id sanitising, logging the
  query string, leaking the exception text) made the new tests fail.
- **Not** verified: the PostgreSQL suite, `alembic check`, Docker Compose, any browser (so the CSP
  console output is unseen), a real database or Redis outage against `/health/ready`.
- Open: look at the browser console, then enforce the CSP; then milestone B (audit log, atomic AI usage
  limits, job cancellation).

## Open-source readiness (2026-11-24)

- Added `LICENSE` (Apache-2.0) and `NOTICE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` (Contributor
  Covenant 2.1), `SECURITY.md`, `SUPPORT.md`, `CHANGELOG.md`, `ROADMAP.md`, issue forms, a pull
  request template and Dependabot (npm and GitHub Actions). New guide: `docs/SELF_HOSTING.md`.
- Found by reading the repo against the full project brief, and fixed: the README and `.env.example`
  said PostgreSQL is on host port 5433 while `docker-compose.yml` uses 15433; a stray `/` and a
  trailing period in the README; the empty "echo Hello" `.vscode/tasks.json` template was removed.
- Found and recorded, not changed: `npm audit` now reports 2 findings, not 13 (see Known issues in
  `IMPLEMENTATION_STATUS.md`); a stored-credentials gap suspected during the review does not exist, because
  the app keeps no tokens or keys in the database (GitHub installation tokens are cached in memory).
- Verified on a fresh clone: ruff and mypy clean; API 719 passed, 14 skipped (SQLite); web lint,
  `tsc`, 217 tests and the production build pass. **Not** run: the PostgreSQL suite, `alembic check`,
  Docker Compose, anything in a browser. This change is documentation and templates only.
- Open: switch on private vulnerability reporting and Discussions in the repository settings; then the
  security basics listed under "Now" in `ROADMAP.md`.

## Web stack upgrade: Next 16, Tailwind 4, ESLint 9 (2026-11-22)

- **Why:** `npm audit` reported 13 production vulnerabilities (12 high), all from Next 15 and the
  Tailwind 3 toolchain. It now reports **0** (production and dev).
- **What changed:** Next 15.5 to 16.4.6 (`middleware.ts` became `proxy.ts`); Tailwind 3.4 to 4.3
  using Tailwind's own upgrade tool (the JavaScript config became an `@theme` block in
  `app/globals.css`; `autoprefixer` and the unused `tailwindcss-animate` were removed;
  `tailwind-merge` 2 to 3); ESLint 8 to 9 with a flat config (`next lint` no longer exists).
  npm warns that ESLint 9 "is no longer supported"; ESLint 10 exists but the plugins inside
  `eslint-config-next` 16.4 don't declare support for it yet (npm reports invalid peers), so 9.x stays
  until they do.
- **Lint findings fixed instead of switched off:** the newer React rules flagged state set inside
  effects, `Date.now()` and a ref read while rendering. The theme is now an external store
  (`useTheme`), "now" comes from `useNow`, the mobile drawer closes by comparing the page it was
  opened on, filters reset the page in the same handler, and the GitHub callback works out what the
  link says while rendering. Behavior and tests are unchanged.
- **Look:** the upgrade tool renamed a few utilities to keep the same size (`rounded` to
  `rounded-sm`, `break-words` to `wrap-break-word`). Borders with no color now use the theme's
  border color instead of a light gray.
- **Verified:** ESLint, `tsc`, 217 web tests and the production build pass; `next start` serves
  `/login` with its stylesheet, and signed-out requests to `/dashboard` redirect to `/login`; the
  generated CSS contains the theme colors and the utilities the app uses. **Not** verified: how it
  looks in a real browser or on a phone, so look through every page once.
- **Your Copilot work:** the AI provider fallback (Groq/OpenRouter via an OpenAI-compatible
  provider, used when the main provider's quota is spent) is on `main` (it was committed together
  with the CI fix). Synced into the build sandbox; with it the API suite passes (719 on SQLite).

## Fixes after first real use (2026-11-22)

- **CI analysis, jobs that never started.** A real failed run (a fresh one, with both jobs failed
  and no steps) was reported as "log expired or removed", which was wrong: logs last about 90 days
  and this run was minutes old. A failed job with no recorded steps is now reported as "the job
  never started, so it has no log", and the failure message tells you to open the run on GitHub to
  see why (for example a runner or billing problem). A job that did run but whose log is gone is
  still called expired. Three new tests; 711 API tests on SQLite plus these still pass.
- **Sidebar on short windows.** In a small browser panel only five page links were visible. On
  windows under 760 px tall the Help link is hidden and the bottom block is tighter, so the page
  links keep their room (the usage meter stays).
- Seen in the screenshot and not a bug: the usage meter showing 36 / 20 means 36 AI calls in 24
  hours against a 20-call free-tier limit, which is also why AI features were failing.

## Phase 10, milestone F: navigation finished, Workspace page retired

- **Code Search** (`/search`) is its own page. The AI usage detail (calls, quota status, features,
  models) moved to the bottom of **Analytics**, and the server status list moved to
  **Integrations**. After the GitHub connection flow you now land on Integrations with that
  workspace selected.
- The old Workspace page and its four sections (Ask, pull requests, CI runs, the org view) are
  deleted. `/orgs/{id}` redirects to the dashboard so old bookmarks still work. Every "Connect
  GitHub", "View all" and "Open workspace" link now points at the page that really has that content;
  the dashboard's issues card no longer has a "View all", because there is no all-issues page.
- Navigation no longer has a disabled item state: with the Workspace page gone, every page is
  always reachable.
- Docs that said "open the organization page" now name the right page.
- Verified: web 217 passed; ESLint, `tsc` and the production build clean. API unchanged
  (711 passed on SQLite, 723 on PostgreSQL at the last full run). **Not** verified: a real browser
  or phone screen.
- Open: streaming and Stop in the Assistant, follow-ups that use earlier answers, Playwright tests
  (browsers can't be downloaded in the build sandbox, so they need running on your machine),
  Next 16 upgrade for the audit findings, then the features still missing from the brief.

## Phase 10, milestone E: the Assistant

- **Assistant** (`/assistant`): a list of your conversations, a new-conversation screen (choose
  one indexed repository or all, or click an example question) and a conversation view with the
  answer, confidence, sources linked to the exact lines on GitHub, copy, and "Generate again" for
  the latest answer. Viewers can read but not ask.
- **Private by design:** a conversation is visible only to the person who started it. Other
  members, admins included, get a 404. Deleting a conversation deletes its messages.
- **Saved only on success:** a question and its answer are stored together, so a failed attempt
  leaves no half-finished thread and costs no stored data. Retrying reuses the same conversation.
- **Limits, stated in the page:** each question is answered from the code on its own (it doesn't
  see earlier answers); answers arrive whole rather than streamed, because citations are checked
  against the code after the full text exists; one conversation holds at most 100 messages.
- API: `/orgs/{id}/conversations` (list, create, read, delete), `.../messages` (ask) and
  `.../messages/{id}/regenerate`. The Ask logic moved into one shared function, `run_ask`, used by
  both `/ask` and conversations (the 25 existing Ask tests pass unchanged). Migration `0008`
  (`conversations`, `conversation_messages`), verified on PostgreSQL: upgrade, `alembic check`,
  downgrade, upgrade.
- Verified: API 711 passed on SQLite, 723 on PostgreSQL; web 203 passed; ruff, mypy, ESLint, `tsc`
  and the production build clean. **Not** verified: a real browser, phone screen, or a real
  Gemini answer through the new page.
- Open: streaming and Stop, follow-ups that use earlier answers, moving code search to its own
  page and retiring the Workspace page, Playwright tests.

## Phase 10, milestone D: Team and Settings pages

- **Team** (`/team`): members with roles, add a member by email, change roles, remove, leave the
  workspace; teams with their members. The role choices shown follow the server's rules (owners
  grant anything, admins only member or viewer and can't touch other admins; the server still
  enforces them and its messages are shown, for example the last-owner rule).
- **Settings** (`/settings`): read-only profile (name and email come from the sign-in provider),
  theme choice, workspace rename (admins), and an owner-only delete that needs the workspace name
  typed in.
- No backend changes: the endpoints already existed.
- Not built, so not shown: notifications, security, API keys, subscription, invitations.
- Verified: web 163 passed; ESLint, `tsc` and the production build clean. API unchanged
  (690 passed on SQLite, 702 on PostgreSQL at the last full run). **Not** verified: a real
  browser or phone screen.
- Open: the assistant page (Ask with streaming, saved conversations, code search), retiring
  duplicated sections on the Workspace page, Playwright tests, invitations.

## Phase 10, milestone C: CI/CD, Analytics and Integrations pages

- **CI/CD** (`/ci-cd`, `/ci-cd/[id]`): workflow runs with failed/all, repository and
  workflow-or-branch search, "load more"; a run page with the AI analysis. Starting an analysis
  is a deliberate click by a member or above.
- **Analytics** (`/analytics`): CI success rate, reviews and CI analyses finished, average review
  and analysis times, findings by severity, AI work and CI runs per day, tokens per day. "n/a" is
  shown when there is nothing to measure. Cancelled and skipped runs are left out of the success
  rate. The page says these are activity counts, not productivity.
- **Integrations** (`/integrations`): GitHub connection (connect, sync, disconnect), the AI
  provider panel and a note on GitHub Actions. Secret values are never shown; missing settings
  are listed by name only. The GitHub section was extracted from the Workspace page into a
  shared component.
- API: `GET /orgs/{id}/analytics`, `GET /orgs/{id}/ci-runs/{run}`; the CI runs list gained
  `repo_id`, `q` and `offset`. No migration.
- Verified: API 690 passed on SQLite, 702 on PostgreSQL; web 128 passed; ruff, mypy, ESLint, `tsc`
  and the production build clean. **Not** verified: a real browser or phone screen, end-to-end flows.
- Open: team and settings pages, the assistant page (Ask with streaming, saved conversations),
  retiring the duplicated sections on the Workspace page, then Playwright tests.

## Phase 10, milestone B: Repositories and Code Reviews pages

- **Repositories** (`/repositories`): search by name or description, language and CI filters, an
  archived toggle, 10 per page. Rows link to the repository page.
- **Repository page** (`/repositories/[id]`): overview facts and code-index control, commits,
  pull requests (with review actions) and issues. Tabs are links (`?tab=`), so they can be shared.
- **Code reviews** (`/code-reviews`, `/code-reviews/[id]`): pull requests with review status,
  repository filter, title search, "load more", and a detail page showing the findings.
- API: `GET /orgs/{id}/repos/{repo}/commits`, `GET /orgs/{id}/issues`,
  `GET /orgs/{id}/pull-requests/{pr}`; pull request list gained `repo_id`, `q` and `offset`;
  repository list gained `owner` and `description`. Search treats `%` and `_` literally.
  No migration.
- Starting a review or indexing is always a deliberate click by a member or above (it costs AI
  tokens); viewers see results only.
- Renamed `vitest.config.ts` to `.mts` to silence a Vite loader warning.
- Verified: API 679 passed on SQLite, 691 on PostgreSQL; web 83 passed; ruff, mypy, ESLint, `tsc`
  and the production build clean. **Not** verified: a real browser or phone screen, end-to-end flows.
- Open: file browser with Monaco (needs live GitHub reads and secret filtering for display),
  branches, review diff viewer, then CI/CD, analytics, integrations, team and settings pages.

## Phase 10, milestone A: app shell and design system

- New design tokens (dark-first palette from the brief, light theme), self-hosted Inter and
  JetBrains Mono, Tailwind color and font mapping.
- App shell for all signed-in pages: collapsible sidebar, mobile drawer with Escape and backdrop
  close, breadcrumb top bar, theme toggle (no flash on load), workspace switcher with in-place
  workspace creation, AI usage meter, help link, sign out. A skip-to-content link is included.
- Primary buttons use dark text on the brand blue: white on `#3B82F6` is 3.7:1, below the 4.5:1
  that accessibility guidelines ask for.
- New dashboard (`/dashboard`) from `GET /orgs/{id}/dashboard`: counts, commits and pull requests
  per day, AI calls per day, recent pull requests, reviews, failed runs and issues. A GitHub
  not-connected state and a no-workspace state replace the numbers: no placeholder statistics.
- The old organization page moved into the shell unchanged (it is the **Workspace** page for now).
- Added Vitest with 33 tests for the shell, dashboard, theme and workspace logic. CI runs them.
- Verified: ruff, mypy, ESLint, `tsc`, production build; API 670 passed on SQLite and 682 on
  PostgreSQL; web 33 passed. **Not** verified: a real browser, a phone-sized screen, end-to-end flows.
- Found: `npm audit` shows 13 production findings that exist before and after this change
  (see `IMPLEMENTATION_STATUS.md`).
- Open: split the Workspace page into the routed pages from the brief (milestones B and C),
  Playwright tests, Next 16 upgrade.

## AI usage dashboard

`GET /orgs/{id}/ai/usage`: calls (retries included), tokens, errors, per feature and model,
a rolling 24-hour count against an optional `AI_DAILY_REQUEST_LIMIT`, and a banner when the
provider says the daily quota is used up. No migration. See `docs/USAGE.md`.

## Daily-quota handling

A 429 that names a per-day quota (or a zero allowance) is now `LLMQuotaExhausted`, never retried.
Reviews, CI analyses and indexing fail at once with a plain message; Ask and the connection test
return 429 with the same text. Found when a free Gemini key (20 requests a day) ran out.

## CI failure analysis

Reads the end of each failed job's log, withholds credential-looking lines, asks the model why it
failed, and keeps only quotes that really appear in what was sent. Migration `0007`. See
`docs/CI.md`.

## Earlier work (this repo's original numbering)

1. Foundation: monorepo, FastAPI, Postgres, Alembic, Docker Compose.
2. Supabase auth, organizations, roles, teams.
3. GitHub App: install flow, sync, webhooks.
4. AI provider layer (Gemini, Anthropic), usage records.
5. Indexing and code search (pgvector).
6. Ask with checked citations.
7. AI pull request reviewer.
