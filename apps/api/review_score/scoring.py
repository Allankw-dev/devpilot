"""Fixed rules that turn a review's findings into a score. No AI judges the AI."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal

from review_score.examples import Example, Place

Outcome = Literal["caught", "missed", "quiet", "false_alarm", "no_answer"]
MAX_SPAN = 30  # a finding over more lines than this points at nothing in particular
SERIOUS = ("critical", "high")


def points_at(finding: Mapping[str, Any], place: Place) -> bool:
    start, end = int(finding["start_line"]), int(finding["end_line"])
    return (
        finding["file"] == place.file
        and start > 0  # 0 means the whole file
        and end - start < MAX_SPAN
        and start <= place.end
        and end >= place.start
    )


def catches(finding: Mapping[str, Any], example: Example) -> bool:
    """The finding is about the known bug: the right file, the right lines, a fitting category."""
    return finding["category"] in example.categories and any(
        points_at(finding, place) for place in example.places
    )


def outcome(example: Example, findings: Sequence[Mapping[str, Any]] | None) -> Outcome:
    """`None` findings: the model gave no usable answer, so a bug in the change went unnoticed."""
    if example.bug is not None:
        caught = any(catches(f, example) for f in findings or ())
        return "caught" if caught else "missed"
    if findings is None:
        return "no_answer"
    return "false_alarm" if findings else "quiet"


@dataclass(frozen=True)
class Score:
    bugs: int
    caught: int
    clean: int
    false_alarms: int  # changes without a bug that got any finding
    serious_false_alarms: int  # of those, with a critical or high finding
    no_answers: int
    extra: int  # findings on changes with a bug that aren't about that bug


def score(
    examples: Sequence[Example], found: Mapping[str, Sequence[Mapping[str, Any]] | None]
) -> Score:
    outcomes = {e.id: outcome(e, found[e.id]) for e in examples}
    return Score(
        bugs=sum(e.bug is not None for e in examples),
        caught=sum(o == "caught" for o in outcomes.values()),
        clean=sum(e.bug is None for e in examples),
        false_alarms=sum(o == "false_alarm" for o in outcomes.values()),
        serious_false_alarms=sum(
            e.bug is None and any(f["severity"] in SERIOUS for f in found[e.id] or ())
            for e in examples
        ),
        no_answers=sum(found[e.id] is None for e in examples),
        extra=sum(
            not catches(f, e) for e in examples if e.bug is not None for f in found[e.id] or ()
        ),
    )
