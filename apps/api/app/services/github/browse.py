"""Reading a repository's file tree and single files from GitHub, for the file viewer.

Read live each time and never stored, with the same care as the rest of DevPilot:
- files whose names say they hold credentials (`.env`, keys, ...) are listed but never read;
- in any other file, lines that look like credentials are withheld before they leave the server;
- binary files and files over `MAX_VIEW_BYTES` are not shown;
- only the default branch or an exact commit can be read, so a request can't name arbitrary refs.
"""

import base64
import binascii
import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import quote

from app.services.ci.logs import withhold_secrets
from app.services.github.client import GitHubClient
from app.services.indexing.filters import clean_path, is_secret_name
from app.services.indexing.languages import language_of

MAX_TREE_ENTRIES = 20_000
MAX_VIEW_BYTES = 500_000
MAX_VIEW_LINES = 20_000
COMMIT_SHA = re.compile(r"^[0-9a-f]{40}$")

EntryType = Literal["file", "dir", "submodule"]
NotShown = Literal["secret_file", "binary", "too_large"]


class BadRef(ValueError):
    """The ref is neither the default branch nor a full commit SHA."""


class BadPath(ValueError):
    """The path isn't a plain relative path inside the repository."""


@dataclass
class TreeEntry:
    path: str
    type: EntryType
    size: int | None
    secret: bool  # listed, but its contents are never shown


@dataclass
class Tree:
    ref: str
    entries: list[TreeEntry]
    truncated: bool  # GitHub's listing, or ours, was cut short


@dataclass
class FileView:
    path: str
    ref: str
    size: int
    language: str | None
    content: str | None  # None when not shown, with `not_shown` saying why
    not_shown: NotShown | None = None
    withheld_lines: int = 0
    truncated: bool = False  # only the first MAX_VIEW_LINES lines
    lines: int = 0


def check_ref(ref: str | None, default_branch: str | None) -> str:
    """The ref to read: the default branch when none is given, else exactly that branch or a
    40-character commit SHA."""
    if not ref:
        if not default_branch:
            raise BadRef("This repository has no default branch yet")
        return default_branch
    if ref == default_branch or COMMIT_SHA.match(ref):
        return ref
    raise BadRef("Only the default branch or a full commit SHA can be browsed")


def check_path(path: str) -> str:
    cleaned = clean_path(path.strip("/"))
    if cleaned is None or not cleaned:
        raise BadPath("Not a valid file path")
    return cleaned


def read_tree(github: GitHubClient, installation_id: int, full_name: str, ref: str) -> Tree:
    data = github.installation_get(
        installation_id,
        f"/repos/{full_name}/git/trees/{quote(ref, safe='')}",
        {"recursive": "1"},
    )
    raw = data.get("tree") if isinstance(data, dict) else None
    entries: list[TreeEntry] = []
    for item in raw if isinstance(raw, list) else []:
        path = item.get("path") if isinstance(item, dict) else None
        cleaned = clean_path(path) if isinstance(path, str) else None
        if cleaned is None:
            continue
        kind = {"blob": "file", "tree": "dir", "commit": "submodule"}.get(str(item.get("type")))
        if kind is None:
            continue
        size = item.get("size")
        entries.append(
            TreeEntry(
                path=cleaned,
                type=kind,  # type: ignore[arg-type]
                size=size if isinstance(size, int) else None,
                secret=kind == "file" and is_secret_name(cleaned),
            )
        )
    truncated = bool(data.get("truncated")) if isinstance(data, dict) else False
    if len(entries) > MAX_TREE_ENTRIES:
        entries, truncated = entries[:MAX_TREE_ENTRIES], True
    entries.sort(key=lambda e: e.path)
    return Tree(ref=ref, entries=entries, truncated=truncated)


def read_file(
    github: GitHubClient, installation_id: int, full_name: str, path: str, ref: str
) -> FileView:
    """One file as text. Credential-named files are never requested from GitHub."""
    language = language_of(path)
    if is_secret_name(path):
        return FileView(path, ref, 0, language, None, not_shown="secret_file")
    data = github.installation_get(
        installation_id,
        f"/repos/{full_name}/contents/{quote(path, safe='/')}",
        {"ref": ref},
    )
    if not isinstance(data, dict) or data.get("type") != "file":
        raise BadPath("That path is not a file")  # a folder, symlink or submodule
    size = data.get("size") if isinstance(data.get("size"), int) else 0
    assert isinstance(size, int)
    encoded = data.get("content")
    # GitHub leaves `content` empty (encoding "none") for files over 1 MB.
    if size > MAX_VIEW_BYTES or data.get("encoding") != "base64" or not isinstance(encoded, str):
        return FileView(path, ref, size, language, None, not_shown="too_large")
    try:
        raw = base64.b64decode(encoded, validate=False)
    except (binascii.Error, ValueError):
        return FileView(path, ref, size, language, None, not_shown="binary")
    if b"\x00" in raw[:8000]:
        return FileView(path, ref, size, language, None, not_shown="binary")
    lines = raw.decode("utf-8", errors="replace").replace("\r\n", "\n").split("\n")
    if lines and lines[-1] == "":
        lines.pop()  # the newline that ends the file is not a line of its own
    safe, withheld = withhold_secrets(lines)  # the whole file: key blocks are caught whole
    truncated = len(safe) > MAX_VIEW_LINES
    shown = safe[:MAX_VIEW_LINES]
    return FileView(
        path,
        ref,
        size,
        language,
        "\n".join(shown),
        withheld_lines=withheld,
        truncated=truncated,
        lines=len(shown),
    )
