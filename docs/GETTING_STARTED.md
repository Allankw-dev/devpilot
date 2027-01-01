# Getting started with DevPilot

For developers who were given the address of a DevPilot server. (To run your own, see
[`SELF_HOSTING.md`](SELF_HOSTING.md).)

DevPilot connects to GitHub and helps you with code you have to read, review or fix:

- **Review a pull request**: possible bugs and security problems, each with its file and line.
- **See what a change can break**: which files depend on the ones it touches.
- **Understand a failed CI run** from its log.
- **Ask about your code** and get answers that link to the lines they come from.

It reads your repositories. It never pushes, merges or changes code.

## Before you start

You need:

- A GitHub account with a repository that has at least one pull request. Start with a small one, public if you can.
- An AI key of your own. The server has none, so your workspace uses yours. Google Gemini and OpenRouter let you
  create one for free, with a limit on requests per day.

**Please read this about your code.** If the site has a **Privacy** page, linked at the bottom, it says more.

- The server stores pieces of the code you index, so the person who runs it could read them. Don't connect code that
  you aren't allowed to share.
- Code, pull request changes and CI logs go to the AI provider whose key you add. On Gemini's free tier, Google may use
  them to improve its products, and people may read them. Use a paid key for private code.
- Lines that look like passwords or keys are left out first. That is a safety net, not a guarantee.
- If a page crashes, the server's owner may get a short report: which page, where in DevPilot's code, and your browser's
  name. It never contains your code, your name or your email address.

## 1. Sign in

Open the address you were given. **If nobody used the server for a while, the first load can take a minute or two.** A
server on a free plan sleeps when it is idle. Leave the page open while it starts.

Choose **Continue with GitHub**, or create an account with your email and open the link
in the message you get.

Then name your first workspace and choose **Create**. A workspace holds your repositories and the people you work with. If
a teammate invited you to theirs, open their link and sign in with the email address they invited.

## 2. Connect GitHub

On the dashboard choose **Connect GitHub**, then **only the repositories you want to share**. You come back to DevPilot,
and your pull requests show up within a minute or so.

*You don't need an AI key to see your repositories, pull requests, CI runs and what a change can break.*

## 3. Add your AI key

Open **Integrations** and choose **Add an AI key**.

| Provider | Where to create a key | Works for |
|---|---|---|
| Google Gemini | [Google AI Studio](https://aistudio.google.com/apikey) | everything |
| OpenRouter | [OpenRouter settings](https://openrouter.ai/settings/keys) | reviews and CI analysis |

Groq and Anthropic keys work too, for the same things as OpenRouter.

**Add two if they are free.** A free key can be used up after a few reviews. The second then takes over reviews and CI
analysis until the first one resets. Paste a key only into this form, never into a message or an issue. It is stored
encrypted and is never shown again.

## 4. Review a pull request

Open **Code Reviews** and choose **Review** next to a pull request. The result has three parts:

- **Merge brief**: which files to read first, and why.
- **AI review**: the findings. Check each one, because the AI can be wrong. Choose **Dismiss** for those you don't agree with.
- **Impact**: the files that depend on this change. It needs the index from step 5.

Keep the page open until the review is done. On a free server, going idle can stop it halfway.

Nothing is posted to GitHub. [`REVIEW_SCORE.md`](REVIEW_SCORE.md) shows how many known bugs the reviews caught in our test,
and how often they found fault with good code.

## 5. Index a repository and ask about it

Open **Repositories** and choose **Index** next to one.

- First it maps which file uses which. That needs no AI key, and it is what **Impact** uses.
- Then it prepares the code for **Code Search** and the **Assistant**. That part needs a Gemini key.

Start with a small repository, and keep the page open until it says **Indexed** (or **Map ready**, without a Gemini
key).

Then ask the **Assistant** something you would ask a colleague, such as "Where do we check who may delete a project?"

## When something doesn't work

| You see | What to do |
|---|---|
| "Loading your workspace…" for a while, or "No answer from the server" | The server is probably starting. Wait two minutes, then reload the page |
| No confirmation email | Look in spam, and wait an hour before asking for another: the server can send only a few. Or use **Continue with GitHub** |
| "Retrying automatically" | Nothing. DevPilot tries again by itself after a minute or more, a few times |
| **Queued** or in progress for more than 10 minutes, with nothing changing | The server probably restarted and lost the job. Choose **Cancel**, then start it again |
| "The AI provider's daily request quota is used up" | Wait for the reset, or add a key from a second provider |
| No pull requests | Open **Integrations** and choose **Sync now**. Check that you shared the right repository. GitHub's news can be missed while the server sleeps |
| "Not reviewed · no file it could read" | The pull request changes only lockfiles, generated or binary files. Try another one |
| "AI search failed", but the map is ready | Impact works. For search and the Assistant, check your Gemini key, then choose **Retry** |
| "This page stopped working" | Choose **Try again**. If it keeps happening, tell us which page |

## Leaving

- **Stop sharing a repository:** remove it from the DevPilot app in your GitHub settings, under **Applications**.
- **Delete your account:** open **Settings**, **Delete account…**. It says first which workspaces go with it: those nobody else is in.
- **Remove everything:** the workspace owner opens **Settings**, **Delete this workspace**. That removes its connections, synced data, reviews and index.
  The app stays installed on GitHub until you remove it there. Encrypted backups can hold
  a copy for longer; whoever runs the server can tell you how long.

## Tell us what you think

[Open an issue](https://github.com/Allankw-dev/devpilot/issues/new/choose). The most useful things to hear are where
you got stuck, and any finding that was wrong. Issues are public, so leave out private code and keys.
