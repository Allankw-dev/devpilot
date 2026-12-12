"""The merge brief: which of a pull request's files to look at first, and why.

Fixed rules over what is already known: the stored review's open findings (each already checked
against the real diff) and the impact worked out from imports. No AI decides the order, every file
carries the counts that put it where it is, and nothing here ever says a change is safe.
"""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass

from app.services.review.impact import FileImpact, ImpactReport

WIDE_REACH = 10  # affected files from which a change is worth a look even when tests reach it
SERIOUS = frozenset({"critical", "high"})
_WORST_FIRST = ("critical", "high", "medium", "low", "info")
# Places in the order. Findings worth acting on, then reach without a test, then wide reach, then
# minor findings; NOT_FIRST is everything else.
_PLACE = {"critical": 0, "high": 1, "medium": 2, "low": 5, "info": 5}
_UNGUARDED, _WIDE, _NOT_FIRST = 3, 4, 9


@dataclass(frozen=True)
class BriefFinding:
    path: str
    severity: str


@dataclass(frozen=True)
class BriefFile:
    path: str
    look_first: bool
    findings: int
    serious: int
    worst: str | None
    impact: FileImpact


@dataclass(frozen=True)
class MergeBrief:
    files: list[BriefFile]  # in the order to read them
    unplaced_findings: int  # about files the pull request no longer changes


def _reach_place(f: FileImpact) -> int:
    if f.state != "known" or f.is_test or f.total == 0:
        return _NOT_FIRST
    # A removed file that is still imported may leave those imports broken.
    if f.tests == 0 or f.status == "removed":
        return _UNGUARDED
    return _WIDE if f.total >= WIDE_REACH else _NOT_FIRST


def merge_brief(impact: ImpactReport, findings: Sequence[BriefFinding]) -> MergeBrief:
    by_path: dict[str, list[str]] = defaultdict(list)
    for item in findings:
        by_path[item.path].append(item.severity)
    ranked: list[tuple[int, BriefFile]] = []
    for f in impact.files:
        severities = by_path.pop(f.path, [])
        worst = next((s for s in _WORST_FIRST if s in severities), None)
        place = min(_PLACE.get(worst or "", _NOT_FIRST), _reach_place(f))
        ranked.append(
            (
                place,
                BriefFile(
                    path=f.path,
                    look_first=place != _NOT_FIRST,
                    findings=len(severities),
                    serious=sum(1 for s in severities if s in SERIOUS),
                    worst=worst,
                    impact=f,
                ),
            )
        )
    ranked.sort(key=lambda r: (r[0], -r[1].impact.total, r[1].path))
    return MergeBrief([f for _, f in ranked], sum(len(s) for s in by_path.values()))
