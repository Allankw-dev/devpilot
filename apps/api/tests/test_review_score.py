"""The score of the AI review (docs/REVIEW_SCORE.md): the examples, the rules and the runner."""

import json
from pathlib import Path
from typing import Any

import pytest

from app.core.config import Settings
from app.services.llm.errors import LLMQuotaExhausted, LLMRateLimited
from app.services.llm.usage import NullUsageRecorder
from review_score.__main__ import PAGE, RESULTS
from review_score.examples import CASES_DIR, Example, Place, load_examples
from review_score.report import render
from review_score.run import WAITS, Stopped, build_service, load_results, question, run, select
from review_score.scoring import MAX_SPAN, Outcome, catches, outcome, score
from tests.llm_helpers import FakeProvider, Harness, reply

EXAMPLES = load_examples()
SETTINGS = Settings(_env_file=None)
BUG = Example("py-x", "python", "t", "b", (), "wrong", frozenset({"logic"}), (Place("a.py", 10, 14),))
CLEAN = Example("ok-x", "python", "t", "b", (), None, frozenset(), ())


def finding(**kw: Any) -> dict[str, Any]:
    base = {"file": "a.py", "start_line": 12, "end_line": 12, "category": "logic", "severity": "high", "title": "T"}
    return {**base, **kw}


# ---------- the examples ----------


def test_there_are_twenty_bugs_and_ten_changes_without_one() -> None:
    assert sum(e.bug is not None for e in EXAMPLES) == 20
    assert sum(e.bug is None for e in EXAMPLES) == 10
    assert {e.language for e in EXAMPLES} == {"python", "typescript"}


@pytest.mark.parametrize("example", EXAMPLES, ids=lambda e: e.id)
def test_the_model_sees_the_whole_change_and_no_hint_of_the_answer(example: Example) -> None:
    sel = select(example, SETTINGS)
    assert len(sel.files) == len(example.files) and not sel.redactions
    shown = question(example, SETTINGS)
    assert example.id not in shown and "ok-" not in shown
    if example.bug is not None:
        assert example.bug not in shown
    files = {f.path: f for f in sel.files}
    for place in example.places:
        lines = set(range(place.start, place.end + 1))
        assert lines <= files[place.file].visible and lines & files[place.file].added


def test_a_place_is_found_by_its_code_not_by_hand_counted_lines() -> None:
    (example,) = [e for e in EXAMPLES if e.id == "ts-missing-await"]
    (place,) = example.places
    shown = {f.path: f for f in select(example, SETTINGS).files}[place.file].text
    assert f"{place.start:>5} +   if (!isAdmin(req.user.id, orgId)) {{" in shown
    assert place.end == place.start + 3


@pytest.mark.parametrize(
    ("name", "change"),
    [
        ("py-sql-order-by", ("sort: str = Query", "sort: int = Query")),  # `where` no longer matches
        ("py-sql-order-by", ('bug = "', 'note = "')),
        ("py-sql-order-by", ("categories = ", "labels = ")),
    ],
)
def test_an_incomplete_example_is_refused(tmp_path: Path, name: str, change: tuple[str, str]) -> None:
    text = (CASES_DIR / f"{name}.toml").read_text(encoding="utf-8")
    (tmp_path / f"{name}.toml").write_text(text.replace(*change, 1), encoding="utf-8")
    with pytest.raises(ValueError, match=name):
        load_examples(tmp_path)


def test_a_bug_can_not_be_filed_as_a_clean_change(tmp_path: Path) -> None:
    (tmp_path / "ok-sql.toml").write_bytes((CASES_DIR / "py-sql-order-by.toml").read_bytes())
    with pytest.raises(ValueError, match="ok-sql"):
        load_examples(tmp_path)


# ---------- the rules ----------


@pytest.mark.parametrize(
    ("change", "expected"),
    [
        ({}, True),
        ({"start_line": 1, "end_line": 10}, True),  # touches the first line
        ({"start_line": 14, "end_line": 20}, True),  # touches the last
        ({"start_line": 1, "end_line": 9}, False),
        ({"start_line": 15, "end_line": 20}, False),
        ({"start_line": 0, "end_line": 0}, False),  # "somewhere in this file"
        ({"start_line": 1, "end_line": MAX_SPAN}, True),
        ({"start_line": 1, "end_line": MAX_SPAN + 1}, False),  # "somewhere in these lines"
        ({"file": "b.py"}, False),
        ({"category": "tests"}, False),
    ],
)
def test_a_finding_counts_only_when_it_points_at_the_bug(change: dict[str, Any], expected: bool) -> None:
    assert catches(finding(**change), BUG) is expected


@pytest.mark.parametrize(
    ("example", "findings", "expected"),
    [
        (BUG, [finding(file="b.py"), finding()], "caught"),
        (BUG, [finding(file="b.py")], "missed"),
        (BUG, [], "missed"),
        (BUG, None, "missed"),
        (CLEAN, [], "quiet"),
        (CLEAN, [finding(severity="info")], "false_alarm"),
        (CLEAN, None, "no_answer"),
    ],
)
def test_outcomes(example: Example, findings: Any, expected: Outcome) -> None:
    assert outcome(example, findings) == expected


def test_the_totals() -> None:
    clean = [Example(f"ok-{i}", "python", "t", "b", (), None, frozenset(), ()) for i in range(3)]
    found = {"py-x": [finding(), finding(file="b.py")], "ok-0": [finding(severity="low")], "ok-1": [finding()], "ok-2": None}
    total = score([BUG, *clean], found)
    assert (total.bugs, total.caught, total.extra) == (1, 1, 1)
    assert (total.clean, total.false_alarms, total.serious_false_alarms, total.no_answers) == (3, 2, 1, 1)


# ---------- the runner ----------


def answer(*findings: dict[str, Any]) -> Any:
    full = [{"confidence": "high", "explanation": "e", "suggestion": "s", **f} for f in findings]
    return reply(json.dumps({"summary": "s", "risk": "low", "findings": full}))


def ask(path: Path, *script: Any, settings: Settings = SETTINGS, model: str = "fake/one", count: int = 3) -> tuple[FakeProvider, Any]:
    provider = FakeProvider(list(script))
    waits: list[float] = []
    quiet: Any = {"say": lambda _line: None, "sleep": waits.append}
    try:
        result: Any = run(EXAMPLES[:count], settings, Harness(provider).service, model, path, **quiet)
    except Stopped as exc:
        result = exc
    provider.waits = waits  # type: ignore[attr-defined]
    return provider, result


def test_a_run_that_meets_the_limit_continues_where_it_stopped(tmp_path: Path) -> None:
    path = tmp_path / "results.json"
    first, result = ask(path, answer(), answer(), LLMQuotaExhausted("used up"))
    assert isinstance(result, Stopped) and "quota" in str(result)
    assert list(load_results(path)) == sorted(e.id for e in EXAMPLES[:2])
    second, result = ask(path, answer())
    assert len(second.requests) == 1 and set(result) == {e.id for e in EXAMPLES[:3]}
    third, again = ask(path)
    assert third.requests == [] and again == result


def test_an_answer_is_asked_again_only_when_the_question_changed(tmp_path: Path) -> None:
    path = tmp_path / "results.json"
    ask(path, answer(), count=1)
    assert ask(path, count=1)[0].requests == []
    assert len(ask(path, answer(), model="fake/two", count=1)[0].requests) == 1
    smaller = SETTINGS.model_copy(update={"review_max_output_tokens": 100})
    assert len(ask(path, answer(), model="fake/two", settings=smaller, count=1)[0].requests) == 1


def test_a_busy_provider_is_waited_for_but_not_forever(tmp_path: Path) -> None:
    busy = [LLMRateLimited("slow down")] * SETTINGS.llm_max_attempts
    provider, result = ask(tmp_path / "a.json", *busy, answer(), count=1)
    assert provider.waits == [WAITS[0]] and len(result) == 1  # type: ignore[attr-defined]
    provider, result = ask(tmp_path / "b.json", *busy * (len(WAITS) + 1), count=1)
    assert provider.waits == list(WAITS) and isinstance(result, Stopped)  # type: ignore[attr-defined]
    assert load_results(tmp_path / "b.json") == {}


def test_a_useless_answer_is_kept_as_one(tmp_path: Path) -> None:
    _, result = ask(tmp_path / "r.json", reply("not json"), reply("still not"), count=1)
    (only,) = result.values()
    assert only["findings"] is None and only["error"] == "invalid_output"


def test_findings_are_checked_like_in_the_app(tmp_path: Path) -> None:
    path = EXAMPLES[0].files[0]["filename"]
    made_up = finding(file="nowhere.py")
    _, result = ask(tmp_path / "r.json", answer(finding(file=path, start_line=9999, end_line=9999), made_up), count=1)
    (only,) = result.values()
    assert [(f["file"], f["start_line"]) for f in only["findings"]] == [(path, 0)]


def test_the_model_that_answered_is_kept_next_to_the_one_asked(tmp_path: Path) -> None:
    _, result = ask(tmp_path / "r.json", answer(), count=1)
    (only,) = result.values()
    assert (only["model"], only["answered_by"]) == ("fake/one", "fake-model-v1")


def test_one_model_answers_and_nothing_is_recorded() -> None:
    settings = Settings(
        _env_file=None, llm_provider="gemini", gemini_api_key="k", gemini_model="main",
        groq_api_key="k", groq_model="other", openrouter_api_key="k", openrouter_model="another",
    )  # fmt: skip
    service, model = build_service(settings)
    assert model == "gemini/main" and service.provider_name == "gemini"
    assert type(service._gen).__name__ == "GeminiProvider"  # not the fallback wrapper
    assert isinstance(service._recorder, NullUsageRecorder) and service.budget is None


# ---------- the page ----------


def made_up_results(*, title: str = "T") -> dict[str, dict[str, Any]]:
    results: dict[str, dict[str, Any]] = {}
    for e in EXAMPLES:
        hit = [finding(file=p.file, start_line=p.start, end_line=p.start, category=min(e.categories), title=title) for p in e.places[:1]]
        results[e.id] = {"key": "k", "model": "fake/one", "date": "2026-12-13", "error": None, "findings": hit}
    return results


def test_the_page_shows_the_score_and_its_limits() -> None:
    results = made_up_results()
    results["py-sql-order-by"]["findings"] = []
    results["ok-ts-percentile"]["findings"] = [finding(title="Too clever", severity="low")]
    page = render(EXAMPLES, results)
    assert "**19 of 20**" in page and "**1 of 10**" in page
    assert "after we saw false alarms on these same examples" in page
    assert "We wrote the examples ourselves" in page and "`fake/one`" in page
    (missed,) = [ln for ln in page.splitlines() if ln.startswith("| [`py-sql-order-by`]")]
    assert "**missed**" in missed
    (alarm,) = [ln for ln in page.splitlines() if ln.startswith("| [`ok-ts-percentile`]")]
    assert "**false alarm**" in alarm and "Too clever (low)" in alarm


def test_the_page_names_the_model_that_answered_when_it_is_another_one() -> None:
    """Google answers requests for one Gemini model with a newer one."""
    results = made_up_results()
    assert "answered" not in _model_line(render(EXAMPLES, results))
    for r in results.values():
        r["answered_by"] = "one"
    assert "answered" not in _model_line(render(EXAMPLES, results))
    results["ok-ts-percentile"]["answered_by"] = "one-newer"
    line = _model_line(render(EXAMPLES, results))
    assert "`fake/one`" in line and "`one-newer` answered 1 of 30" in line


def _model_line(page: str) -> str:
    return next(ln for ln in page.splitlines() if ln.startswith("Model: "))


def test_a_title_can_not_change_the_page() -> None:
    page = render(EXAMPLES, made_up_results(title="a | b\n# <img src=x> [x](http://e) `c`"))
    assert "\n# <img" not in page and "<img" not in page.replace("\\<img", "")
    row = next(ln for ln in page.splitlines() if ln.startswith("| [`py-sql-order-by`]"))
    assert row.replace("\\|", "").count("|") == 5


def test_the_published_page_is_what_the_saved_answers_say() -> None:
    results = load_results(RESULTS)
    assert set(results) == {e.id for e in EXAMPLES}, "run `python -m review_score`"
    assert PAGE.read_text(encoding="utf-8") == render(EXAMPLES, results)
