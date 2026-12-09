"""One source file as the AI features see it: read live, sent in numbered pieces, with related
indexed code alongside. Shared by test drafts and documentation drafts."""

import re
import uuid
from dataclasses import dataclass

from app.services.indexing.retrieval import Hit

FILE_CHUNK_LINES = 60  # the file is sent as numbered pieces of this many lines
MAX_RELATED_TESTS = 2  # existing test pieces put first, so a draft follows the project's style

# Paths that hold tests in the common layouts: tests/ folders, test_x.py, x_test.go, x.test.ts...
_TEST_PATH = re.compile(
    r"(^|/)(tests?|__tests__|spec|specs)/"
    r"|(^|/)test_[^/]+\.py$"
    r"|_test\.(py|go)$"
    r"|\.(test|spec)\.[cm]?[jt]sx?$"
    r"|Tests?\.(java|kt|cs)$",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class SourceFile:
    """A source file as read from GitHub (credential-looking lines already withheld)."""

    repo_id: uuid.UUID
    repository: str
    path: str
    language: str | None
    content: str


def is_test_path(path: str) -> bool:
    return bool(_TEST_PATH.search(path))


def file_pieces(source: SourceFile, max_chars: int) -> tuple[list[Hit], bool]:
    """The file as numbered pieces of `FILE_CHUNK_LINES` lines, up to `max_chars`
    (at least one piece). Returns the pieces and whether the file was cut short."""
    lines = source.content.split("\n")
    pieces: list[Hit] = []
    used = 0
    for start in range(0, len(lines), FILE_CHUNK_LINES):
        window = lines[start : start + FILE_CHUNK_LINES]
        text = "\n".join(window)
        if pieces and used + len(text) > max_chars:
            return pieces, True
        pieces.append(
            Hit(
                repo_id=source.repo_id,
                repository=source.repository,
                path=source.path,
                start_line=start + 1,
                end_line=start + len(window),
                symbol=None,
                language=source.language,
                content=text,
                score=1.0,
            )
        )
        used += len(text)
    return pieces, False


def related_pieces(hits: list[Hit], target_path: str, max_chars: int) -> list[Hit]:
    """Other indexed code worth showing: a couple of existing test pieces first (for the project's
    style), then the closest code. Pieces of the file under test are left out: it is sent whole."""
    others = [h for h in hits if h.path != target_path]
    tests = [h for h in others if is_test_path(h.path)][:MAX_RELATED_TESTS]
    ordered = tests + [h for h in others if h not in tests]
    chosen: list[Hit] = []
    used = 0
    for h in ordered:
        if used + len(h.content) > max_chars:
            continue
        chosen.append(h)
        used += len(h.content)
    return chosen


def strip_fences(code: str) -> str:
    """Models sometimes wrap the file in a Markdown fence despite being asked not to."""
    text = code.strip("\n")
    lines = text.split("\n")
    if len(lines) >= 2 and lines[0].lstrip().startswith("```") and lines[-1].strip() == "```":
        return "\n".join(lines[1:-1])
    return text


def name_found(name: str, content: str) -> bool:
    """Whether every part of `name` ("parse", "Parser.parse") is a whole word in the file."""
    parts = [p for p in re.split(r"[.#:]+", name.strip().rstrip("()")) if p]
    if not parts:
        return False
    return all(re.search(rf"(?<![\w$]){re.escape(p)}(?![\w$])", content) for p in parts)
