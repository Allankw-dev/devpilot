"""The example changes. Each is one file in `cases/`: the code before and after, and for a bug,
what is wrong and where. An `ok-` file has no bug. Nothing that gives the answer away (the file's
name, `bug`, `categories`, `where`) is ever sent to the model."""

import difflib
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

CASES_DIR = Path(__file__).parent / "cases"


@dataclass(frozen=True)
class Place:
    file: str
    start: int
    end: int


@dataclass(frozen=True)
class Example:
    id: str
    language: str
    title: str
    body: str
    files: tuple[dict[str, Any], ...]  # shaped like GitHub's list of a pull request's files
    bug: str | None  # None: nothing is wrong with this change
    categories: frozenset[str]  # what a finding about this bug may be filed under
    places: tuple[Place, ...]


def load_examples(folder: Path = CASES_DIR) -> list[Example]:
    return [_load(path) for path in sorted(folder.glob("*.toml"))]


def _load(path: Path) -> Example:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    after = {f["path"]: f["after"] for f in data["files"]}
    example = Example(
        id=path.stem,
        language=data["language"],
        title=data["title"],
        body=data["body"],
        files=tuple(_github_file(f) for f in data["files"]),
        bug=data.get("bug"),
        categories=frozenset(data.get("categories", ())),
        places=tuple(_place(path, w, after) for w in data.get("where", ())),
    )
    says = (example.bug is not None, bool(example.categories), bool(example.places))
    if len(set(says)) != 1 or says[0] == example.id.startswith("ok-"):
        raise ValueError(f"{path.name}: a bug needs bug, categories and where; an ok- file none")
    return example


def _place(path: Path, where: dict[str, str], after: dict[str, str]) -> Place:
    """The line numbers of `code`, which must be in the new version of the file exactly once."""
    text, code = after[where["file"]], where["code"]
    if not code.endswith("\n") or ("\n" + text).count("\n" + code) != 1:
        raise ValueError(f"{path.name}: the code in `where` must be whole lines, found once")
    start = ("\n" + text).index("\n" + code)
    first = text[:start].count("\n") + 1
    return Place(where["file"], first, first + code.count("\n") - 1)


def _github_file(file: dict[str, str]) -> dict[str, Any]:
    before, after = file.get("before", ""), file["after"]
    lines = list(difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=3))
    patch = lines[2:]  # without the two file name lines, as GitHub sends it
    return {
        "filename": file["path"],
        "status": "modified" if before else "added",
        "additions": sum(line.startswith("+") for line in patch),
        "deletions": sum(line.startswith("-") for line in patch),
        "patch": "\n".join(patch),
    }
