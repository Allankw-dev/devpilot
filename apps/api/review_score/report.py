"""Writes the results page. The same results always give the same page (a test checks it)."""

import re
from collections import Counter
from collections.abc import Mapping, Sequence
from typing import Any

from review_score.examples import Example
from review_score.scoring import MAX_SPAN, Outcome, catches, outcome, score

LABELS: dict[Outcome, str] = {
    "caught": "caught",
    "missed": "**missed**",
    "quiet": "no findings",
    "false_alarm": "**false alarm**",
    "no_answer": "no usable answer",
}


def render(examples: Sequence[Example], results: Mapping[str, Mapping[str, Any]]) -> str:
    found = {e.id: results[e.id]["findings"] for e in examples}
    total = score(examples, found)
    models = sorted({str(r["model"]) for r in results.values()})
    dates = sorted({str(r["date"]) for r in results.values()})
    when = dates[0] if len(dates) == 1 else f"{dates[0]} to {dates[-1]}"
    bugs = [e for e in examples if e.bug is not None]
    clean = [e for e in examples if e.bug is None]
    lines = [
        "# How good are the reviews?",
        "",
        "<!-- Written by `python -m review_score`. Don't edit it by hand. -->",
        "",
        f"The AI review was given {len(examples)} small example changes: {total.bugs} with one known "
        f"bug each and {total.clean} with none.",
        "",
        "| | Result |",
        "|---|---|",
        f"| Known bugs caught | **{total.caught} of {total.bugs}** |",
        f"| Changes without a bug that got a finding anyway | **{total.false_alarms} of {total.clean}** |",
        f"| Of those, with a critical or high finding | {total.serious_false_alarms} |",
        f"| Other findings on the changes with a bug (not judged) | {total.extra} |",
        f"| Reviews without a usable answer | {total.no_answers} |",
        "",
        f"Model: {', '.join(f'`{m}`' for m in models)}{_answered(results)}. Date: {when}. "
        "One try per example.",
        "",
        "## What this does and doesn't show",
        "",
        "- **We wrote the examples ourselves**, bugs included. They are short and each has one bug. "
        "Real pull requests are bigger and messier, so expect a lower score there.",
        f"- {len(examples)} examples are few: one more or less caught moves the result by "
        f"{round(100 / total.bugs)} points. The same model can also answer differently next time.",
        "- The review's instructions were improved after we saw false alarms on these same examples "
        "(5 of 10 at first), so expect more of them on new code.",
        "- The result is about this model and this prompt. Another model in your settings will score "
        "differently.",
        "",
        "## How it is scored",
        "",
        "Every example goes through the same code as a review in the app. Fixed rules decide, not "
        "another AI:",
        "",
        "- **Caught:** a finding names the right file, overlaps the lines with the bug, spans at most "
        f"{MAX_SPAN} lines, and has a category that fits. The rules can't read, so a finding about "
        "something else on those lines would count too. The titles below let you check.",
        "- **False alarm:** any finding at all on a change without a bug, however small.",
        "- An answer is kept until the example, the prompt or the model changes. It is never asked again "
        "for a better one.",
        "",
        "## Changes with a bug",
        "",
        "| Example | The bug | Result | The finding |",
        "|---|---|---|---|",
    ]
    for e in bugs:
        hits = [f for f in found[e.id] or () if catches(f, e)]
        says = "; ".join(_finding(f) for f in hits) or "none about it"
        lines.append(f"| {_link(e)} | {_text(e.bug or '')} | {LABELS[outcome(e, found[e.id])]} | {says} |")
    lines += [
        "",
        "## Changes without a bug",
        "",
        "| Example | The change | Result | The findings |",
        "|---|---|---|---|",
    ]
    for e in clean:
        says = "; ".join(_finding(f) for f in found[e.id] or ()) or "none"
        lines.append(f"| {_link(e)} | {_text(e.title)} | {LABELS[outcome(e, found[e.id])]} | {says} |")
    lines += [
        "",
        "Every finding in full is in "
        "[`results.json`](../apps/api/review_score/results.json).",
        "",
        "## Run it yourself",
        "",
        "```",
        "cd apps/api",
        "python -m review_score",
        "```",
        "",
        f"It uses the AI provider in your `.env` and makes about {len(examples)} requests. It doesn't use "
        "the database or GitHub. If the provider's limit stops it, run it again later: it continues "
        "where it stopped. This page is only rewritten when every example has an answer.",
        "",
        "To add an example, put a file in `apps/api/review_score/cases/`, named `ok-...` if nothing is "
        "wrong with the change.",
        "",
    ]
    return "\n".join(lines)


def _answered(results: Mapping[str, Mapping[str, Any]]) -> str:
    """The models the provider says answered, when they aren't the one that was asked."""
    others = Counter(
        str(r["answered_by"])
        for r in results.values()
        if r.get("answered_by") and r["answered_by"] != str(r["model"]).partition("/")[2]
    )
    if not others:
        return ""
    said = ", ".join(f"`{m}` answered {n} of {len(results)}" for m, n in sorted(others.items()))
    return f" (the model asked for; the provider says {said})"


def _link(e: Example) -> str:
    return f"[`{e.id}`](../apps/api/review_score/cases/{e.id}.toml)"


def _finding(f: Mapping[str, Any]) -> str:
    return f"{_text(str(f['title']))} ({f['severity']})"


def _text(text: str) -> str:
    """Plain words inside a table cell, whatever the text holds (a title is the model's)."""
    flat = " ".join(text.split())
    return re.sub(r"([\\`*_\[\]<>|~])", r"\\\1", flat)
