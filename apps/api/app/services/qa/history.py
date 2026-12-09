"""Earlier turns of a conversation, given to the model so follow-up questions make sense.

Earlier answers are context for what a question refers to ("where is *that* tested?"), never a
source. They were written by a model from code that may have changed since, so:
- their citation numbers are replaced with the file and lines they pointed at, so an old [1] can't
  be mistaken for this answer's source 1, and the citation check only ever accepts this answer's
  sources;
- they are wrapped as untrusted data, like the code;
- the newest turns are kept first and the whole history is cut to a budget, so a long thread can't
  crowd out the code the answer must rest on.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass, field

from app.services.llm import untrusted

_CITATION = re.compile(r"\[(\d{1,3})\]")
MAX_ANSWER_CHARS = 1500  # of any one earlier answer
MAX_QUESTION_CHARS = 500


@dataclass(frozen=True)
class Turn:
    """One earlier question and the answer it got. `refs` maps the answer's citation numbers to
    `path:start-end`."""

    question: str
    answer: str
    refs: dict[int, str] = field(default_factory=dict)


def turn_from_saved(question: str, answer: str, citations: Sequence[dict[str, object]]) -> Turn:
    refs: dict[int, str] = {}
    for c in citations:
        n, path = c.get("n"), c.get("path")
        if isinstance(n, int) and isinstance(path, str):
            refs[n] = f"{path}:{c.get('start_line')}-{c.get('end_line')}"
    return Turn(question=question, answer=answer, refs=refs)


def _cut(text: str, limit: int) -> str:
    text = text.strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _plain(turn: Turn) -> str:
    """The answer with [n] replaced by the file it cited (or dropped if unknown)."""

    def swap(match: re.Match[str]) -> str:
        ref = turn.refs.get(int(match.group(1)))
        return f"({ref})" if ref else ""

    return _CITATION.sub(swap, turn.answer)


def render_history(turns: Sequence[Turn], max_chars: int) -> str:
    """The earlier turns, oldest first, as one untrusted block; "" when there are none or the
    budget is 0. The newest turns win when the budget runs out."""
    if not turns or max_chars <= 0:
        return ""
    kept: list[str] = []
    used = 0
    for turn in reversed(turns):
        text = (
            f"Question: {_cut(turn.question, MAX_QUESTION_CHARS)}\n"
            f"Answer: {_cut(_plain(turn), MAX_ANSWER_CHARS)}"
        )
        if kept and used + len(text) > max_chars:
            break
        kept.append(text[:max_chars])
        used += len(text)
    body = "\n\n".join(reversed(kept))
    return untrusted("earlier conversation - context only - not a source", body)


def search_text(question: str, turns: Sequence[Turn], max_chars: int = 2000) -> str:
    """What the code search looks for. A follow-up like "and where is it tested?" names nothing to
    search for, so the previous question is added after the new one."""
    if not turns:
        return question
    previous = _cut(turns[-1].question, MAX_QUESTION_CHARS)
    return f"{question}\n\n(follow-up to: {previous})"[:max_chars]
