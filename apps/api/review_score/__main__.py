"""`python -m review_score`: run what is missing, then write docs/REVIEW_SCORE.md."""

import sys
from pathlib import Path

from app.core.config import get_settings
from app.services.llm.errors import LLMNotConfigured
from review_score.examples import load_examples
from review_score.report import render
from review_score.run import Stopped, build_service, load_results, run
from review_score.scoring import score

RESULTS = Path(__file__).parent / "results.json"
PAGE = Path(__file__).parents[3] / "docs" / "REVIEW_SCORE.md"


def main() -> int:
    examples = load_examples()
    settings = get_settings()
    try:
        llm, model = build_service(settings)
        print(f"{len(examples)} examples, {model}")
        results = run(examples, settings, llm, model, RESULTS)
    except LLMNotConfigured as exc:
        print(exc, file=sys.stderr)
        return 1
    except Stopped as exc:
        done = sum(e.id in load_results(RESULTS) for e in examples)
        print(f"{exc}\n{done} of {len(examples)} examples have an answer.", file=sys.stderr)
        print("Run the same command later to continue.", file=sys.stderr)
        return 1
    PAGE.write_text(render(examples, results), encoding="utf-8", newline="\n")
    total = score(examples, {i: r["findings"] for i, r in results.items()})
    print(f"Caught {total.caught} of {total.bugs} bugs. ", end="")
    print(f"False alarms on {total.false_alarms} of {total.clean} changes without a bug.")
    print(f"Written to {PAGE}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
