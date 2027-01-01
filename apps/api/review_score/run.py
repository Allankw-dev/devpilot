"""Puts the examples through the same review code the app uses, one AI request each.

Answers are saved as they arrive, so a run that meets the provider's limit continues where it
stopped. An answer is kept until what was asked changes: the example, the prompt or the model."""

import hashlib
import json
import time
from collections.abc import Callable, Sequence
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.core.config import Settings
from app.services.llm import CallContext, LLMService
from app.services.llm.errors import (
    LLMBlocked,
    LLMError,
    LLMInvalidOutput,
    LLMQuotaExhausted,
    LLMRateLimited,
    LLMTimeout,
    LLMUnavailable,
)
from app.services.llm.factory import FALLBACK_ORDER, build_generation_provider
from app.services.review.diff import Selection, select_files
from app.services.review.review import (
    SYSTEM_PROMPT,
    ReviewDraft,
    render_user_message,
    review_diff,
)
from review_score.examples import Example

Results = dict[str, dict[str, Any]]
WAITS = (60, 120, 240)  # seconds to wait when the provider is busy, then give up for now
BASE, HEAD, REPOSITORY = "main", "change", "example/app"


class Stopped(Exception):
    """The run can't go on now. What was answered is saved."""


def build_service(settings: Settings) -> tuple[LLMService, str]:
    """The configured model alone, and its name. The app's fallbacks are left out: a score must
    be about one model. Nothing is written to the database, not even usage."""
    others = [name for name in FALLBACK_ORDER if name != settings.llm_provider]
    alone = settings.model_copy(update={f"{name}_api_key": None for name in others})
    provider = build_generation_provider(alone)
    service = LLMService(
        provider,
        timeout_seconds=settings.llm_timeout_seconds,
        max_attempts=settings.llm_max_attempts,
    )
    return service, f"{provider.name}/{provider.model}"


def select(example: Example, settings: Settings) -> Selection:
    return select_files(
        list(example.files),
        max_files=settings.review_max_files,
        max_chars=settings.review_max_diff_chars,
    )


def question(example: Example, settings: Settings) -> str:
    """What the model is shown for an example, besides the system prompt."""
    sel = select(example, settings)
    return render_user_message(example.title, example.body, BASE, HEAD, REPOSITORY, sel)


def question_key(example: Example, settings: Settings, model: str) -> str:
    asked = [
        model,
        SYSTEM_PROMPT,
        question(example, settings),
        ReviewDraft.model_json_schema(),
        settings.review_max_output_tokens,
        settings.review_max_findings,
    ]
    return hashlib.sha256(json.dumps(asked, sort_keys=True).encode()).hexdigest()[:16]


def load_results(path: Path) -> Results:
    if not path.exists():
        return {}
    results: Results = json.loads(path.read_text(encoding="utf-8"))
    return results


def save_results(path: Path, results: Results) -> None:
    text = json.dumps(results, indent=1, sort_keys=True, ensure_ascii=False) + "\n"
    part = path.with_suffix(".part")  # so a run stopped halfway leaves no half-written file
    part.write_text(text, encoding="utf-8", newline="\n")
    part.replace(path)


def run(
    examples: Sequence[Example],
    settings: Settings,
    llm: LLMService,
    model: str,
    path: Path,
    *,
    say: Callable[[str], None] = print,
    sleep: Callable[[float], None] = time.sleep,
) -> Results:
    """Ask what has no answer yet. Raises Stopped when the provider won't answer for now."""
    saved = load_results(path)
    keys = {e.id: question_key(e, settings, model) for e in examples}
    results = {i: saved[i] for i, key in keys.items() if i in saved and saved[i]["key"] == key}
    for n, example in enumerate(examples, 1):
        if example.id in results:
            continue
        say(f"{n}/{len(examples)} {example.id}")
        answer = _ask(example, settings, llm, say, sleep)
        results[example.id] = {"key": keys[example.id], "model": model, **answer}
        save_results(path, results)
    save_results(path, results)  # also drops examples that no longer exist
    return results


def _ask(
    example: Example,
    settings: Settings,
    llm: LLMService,
    say: Callable[[str], None],
    sleep: Callable[[float], None],
) -> dict[str, Any]:
    for wait in (*WAITS, None):
        today = datetime.now(UTC).date().isoformat()
        try:
            result = review_diff(
                llm,
                title=example.title,
                body=example.body,
                base=BASE,
                head=HEAD,
                repository=REPOSITORY,
                sel=select(example, settings),
                ctx=CallContext(feature="review_score"),
                max_output_tokens=settings.review_max_output_tokens,
                max_findings=settings.review_max_findings,
            )
        except (LLMBlocked, LLMInvalidOutput) as exc:  # an answer too: a useless one
            return {"date": today, "error": exc.code, "findings": None}
        except LLMQuotaExhausted as exc:
            raise Stopped(exc.user_message()) from exc
        except (LLMRateLimited, LLMTimeout, LLMUnavailable) as exc:
            if wait is None:
                raise Stopped(f"The AI provider isn't answering ({exc.code}).") from exc
            say(f"  the provider is busy ({exc.code}); trying again in {wait} seconds")
            sleep(wait)
        except LLMError as exc:
            raise Stopped(f"The AI provider refused the request ({exc.code}).") from exc
        else:
            return {
                "date": today,
                "error": None,
                "answered_by": result.model,
                "findings": [asdict(f) for f in result.findings],
                "tokens": [result.usage.input_tokens, result.usage.output_tokens],
            }
    raise AssertionError("unreachable")
