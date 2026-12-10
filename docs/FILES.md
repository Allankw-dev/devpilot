# Browsing files

A repository's **Files** tab shows the files and folders on its default branch, and opens any
file as text with line numbers. It is read live from GitHub each time and never stored.

## Try it

1. Open a repository and choose **Files**.
2. Click through folders, or type part of a path in **Go to file** (`auth py` finds `app/auth.py`).
3. Open a file. **Open on GitHub** shows the same file there.

The address stays in the page's URL (`?tab=files&path=app/auth.py`), so a link to a file can be
shared with anyone in the workspace who may browse.

## Who can browse

Members, admins and owners, the same people who can search code. Viewers see a note asking for
member access. A DevPilot member may not have access to the repository on GitHub. The viewer
reads through the workspace's GitHub App, so it follows the same rules as the rest of DevPilot.

## What is never shown

- **Files whose names say they hold credentials**, like `.env`, `*.pem`, `id_rsa` or
  `credentials.json`. These are the same names the indexer skips. They appear in the list with
  a lock and "not shown", and DevPilot never asks GitHub for their contents. `.env.example` and
  similar templates are shown.
- **Lines that look like credentials** in any other file. They are replaced before they leave the
  server, and the page says how many were hidden. A private key block is hidden from its first
  line to its last.
- **Binary files** and files over 500 KB. The page says why and links to GitHub.

Files longer than 20,000 lines show their first 20,000. Very large repositories may have more
entries than GitHub lists at once (about 100,000), and the page says so.

## API

Both are read-only `GET`s for members and above. Another organization's repository answers 404.
A suspended GitHub installation answers 409 without calling GitHub.

- `GET /api/v1/orgs/{org}/repos/{repo}/tree?ref=`
  - Every file and folder, with sizes. Files that usually hold credentials are marked `secret`.
- `GET /api/v1/orgs/{org}/repos/{repo}/file?path=&ref=`
  - One file. `content` is `null` when the file isn't shown, and `not_shown` says why:
    `secret_file`, `binary` or `too_large`. Also returns `withheld_lines`, `truncated`, `lines`
    and `html_url`.

`ref` defaults to the default branch. It may only be the default branch or a full 40-character
commit SHA, so a request can't name arbitrary refs.

GitHub errors: rate limiting answers 429, a missing file or ref 404, and other failures 502.

On a source file, **Draft tests** asks the AI for a test file to read ([`TEST_GENERATION.md`](TEST_GENERATION.md)),
and **Draft docs** for an overview and doc comments ([`DOC_GENERATION.md`](DOC_GENERATION.md)).

## Not yet

- Other branches, and syntax highlighting.
- Jumping from a cited line in an answer straight into the viewer. Citations still link to the
  exact commit on GitHub.
