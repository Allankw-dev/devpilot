"""A pull request's changed files as a line-numbered diff, for people to read on the review page.

Read live from GitHub each time and never stored. Two things are kept out of the browser:
- lines that look like credentials (a private key block from its first line to its last), because
  a DevPilot member may not have access to the repository on GitHub;
- unbounded size: a cap on files and on lines, so one huge pull request can't produce a response
  the browser can't handle. What is left out is said, with a link to GitHub.
"""

from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

from app.services.ci.logs import withhold_secrets
from app.services.review.diff import DiffLine, Hunk, parse_patch

MAX_FILE_PAGES = 3  # 100 files a page
MAX_LINES_PER_FILE = 2000
MAX_TOTAL_LINES = 15_000
MAX_LINE_CHARS = 1000


@dataclass
class ChangedFile:
    path: str
    status: str
    previous_path: str | None
    additions: int
    deletions: int
    hunks: list[Hunk] = field(default_factory=list)
    patch_available: bool = True  # GitHub sends no patch for binary or very large files
    truncated: bool = False  # cut at MAX_LINES_PER_FILE
    omitted: bool = False  # left out: the pull request was over MAX_TOTAL_LINES already


@dataclass
class ChangedFiles:
    files: list[ChangedFile]
    complete: bool  # False when GitHub's file list was longer than what was read
    withheld_lines: int


def _int(value: Any) -> int:
    return value if isinstance(value, int) and value >= 0 else 0


def _withhold(hunks: list[Hunk]) -> int:
    """Replace credential-looking lines in place, across the whole file so a key block that
    spans hunks is still caught. Returns how many lines were replaced."""
    lines: list[DiffLine] = [ln for h in hunks for ln in h.lines]
    safe, count = withhold_secrets([ln.text for ln in lines])
    for line, text in zip(lines, safe, strict=True):
        line.text = text
    return count


def _cap(hunks: list[Hunk], limit: int) -> tuple[list[Hunk], int, bool]:
    """At most `limit` lines, whole hunks first then part of the next. Returns the hunks, how
    many lines they hold, and whether anything was cut."""
    kept: list[Hunk] = []
    used = 0
    for hunk in hunks:
        room = limit - used
        if room <= 0:
            return kept, used, True
        if len(hunk.lines) > room:
            kept.append(Hunk(header=hunk.header, lines=hunk.lines[:room]))
            return kept, limit, True
        kept.append(hunk)
        used += len(hunk.lines)
    return kept, used, False


def changed_files(raw: Sequence[dict[str, Any]], *, complete: bool) -> ChangedFiles:
    """GitHub's `/pulls/{n}/files` items, parsed, with credentials withheld and sizes capped."""
    out: list[ChangedFile] = []
    total = 0
    withheld = 0
    for item in raw:
        path = item.get("filename")
        if not isinstance(path, str) or not path:
            continue
        previous = item.get("previous_filename")
        changed = ChangedFile(
            path=path,
            status=str(item.get("status") or "modified"),
            previous_path=previous if isinstance(previous, str) and previous else None,
            additions=_int(item.get("additions")),
            deletions=_int(item.get("deletions")),
        )
        out.append(changed)
        patch = item.get("patch")
        if not isinstance(patch, str) or not patch:
            changed.patch_available = False
            continue
        if total >= MAX_TOTAL_LINES:
            changed.omitted = True
            continue
        hunks = parse_patch(patch)
        withheld += _withhold(hunks)  # before capping: a cut can't split a key block open
        limit = min(MAX_LINES_PER_FILE, MAX_TOTAL_LINES - total)
        changed.hunks, used, changed.truncated = _cap(hunks, limit)
        total += used
        for hunk in changed.hunks:
            for line in hunk.lines:
                if len(line.text) > MAX_LINE_CHARS:
                    line.text = line.text[: MAX_LINE_CHARS - 1] + "…"
    return ChangedFiles(files=out, complete=complete, withheld_lines=withheld)
