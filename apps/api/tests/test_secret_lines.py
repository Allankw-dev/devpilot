"""A private key is withheld whole wherever text goes to the model, even when the text starts
inside the key, and lines are checked before they are cut.

The pieces read text in different shapes (a CI log tail, one hunk of a diff, a file the chunker
splits, a pull request's or issue's title), so each is checked here with the same kind of key.
"""

from app.services.ci.logs import MAX_LINE_CHARS, WITHHELD, build_excerpt, withhold_secrets
from app.services.indexing.secretscan import secret_lines
from app.services.planning.plan import safe_issue_title
from app.services.review.diff import REDACTED, select_files
from app.services.review.review import render_user_message
from tests.github_helpers import make_pr_file

# Made up, shaped like a PEM key: 64-character base64 lines, then a short last line.
BODY = [
    "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7Vq3pF0b8QzXa",
    "Kd2mL9xR4tYw1NbE6uHcJ5sPfG0aZ3vT8kWqY7nMe2RjU4oXiB6lDhC9gS1pAyFz",
    "h3Qx5Lr8Tn2Wc7Vb1Mk4Pj9Ys6Gd0Fa3Ze8Hu5Xo2Iq7Rl1Kt4Np9Sm6Ow3Jy0Ev",
    "Wq3pF0b8Q==",
]
KEY = ["-----BEGIN PRIVATE KEY-----", *BODY, "-----END PRIVATE KEY-----"]
TOKEN = "ghp_" + "a1B2c3D4e5" * 4  # looks like a GitHub token


def leaked(text: str) -> list[str]:
    """The key's lines that are still in `text`."""
    return [line for line in BODY if line in text]


# ---------- the check itself ----------


def test_a_whole_key_is_withheld_from_its_first_line_to_its_last() -> None:
    lines = ["before", *KEY, "after"]
    assert secret_lines(lines) == set(range(1, 1 + len(KEY)))


def test_a_key_whose_first_line_is_missing_is_caught_by_its_body() -> None:
    # A log tail or a diff hunk that starts in the middle of the key.
    lines = [*BODY[1:], "-----END PRIVATE KEY-----", "return result"]
    hidden = secret_lines(lines)
    assert set(range(len(BODY) - 1)) <= hidden  # every body line, the short last one included
    assert len(lines) - 1 not in hidden  # ordinary code after it is kept


def test_ordinary_code_and_hashes_are_not_taken_for_a_key() -> None:
    lines = [
        "def compute_checksum(data: bytes) -> str:",
        "    return hashlib.sha256(data).hexdigest()",
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",  # lowercase hex
        "THIS_IS_A_CONSTANT_NAME_THAT_IS_QUITE_LONG_BUT_NOT_A_KEY",
        "import React from 'react'",
        "return",
    ]
    assert secret_lines(lines) == set()


def test_a_word_after_a_key_body_is_not_withheld() -> None:
    assert secret_lines([BODY[0], "after"]) == {0}


# ---------- CI logs ----------


def test_a_log_tail_that_starts_inside_a_key_withholds_the_rest_of_it() -> None:
    raw = "\n".join([*BODY[1:], "-----END PRIVATE KEY-----", "Error: deploy failed"])
    ex = build_excerpt(raw, max_chars=10_000, cut_before=True)
    assert leaked(ex.text) == [] and "Error: deploy failed" in ex.text
    assert ex.withheld_lines == len(BODY) - 1


def test_a_log_line_is_checked_before_it_is_cut() -> None:
    # Cut first, this password loses its closing quote and no longer looks like one.
    secret = "Zq8" * 10
    line = "x" * (MAX_LINE_CHARS - 30) + f' password = "{secret}"'
    ex = build_excerpt(line + "\nnext", max_chars=10_000)
    assert secret[:10] not in ex.text and ex.text.splitlines() == [WITHHELD, "next"]


def test_long_log_lines_are_still_cut_after_the_check() -> None:
    ex = build_excerpt("y" * 5000, max_chars=10_000)
    assert len(ex.text) == MAX_LINE_CHARS


def test_withholding_counts_every_line_of_a_key() -> None:
    safe, count = withhold_secrets(["a", *KEY, "b"])
    assert safe == ["a", *[WITHHELD] * len(KEY), "b"] and count == len(KEY)


# ---------- pull request reviews ----------


def test_a_review_hunk_that_changes_only_a_keys_body_withholds_it() -> None:
    # A rotated key: GitHub's hunk shows body lines only, the BEGIN line is far above it.
    patch = "@@ -5,4 +5,4 @@\n" + "\n".join(
        [f" {BODY[0]}", f"-{BODY[1]}", f"+{BODY[2]}", f" {BODY[3]}", " -----END PRIVATE KEY-----"]
    )
    (f,) = select_files(
        [make_pr_file("docs/notes.txt", patch)], max_files=40, max_chars=60_000
    ).files
    assert leaked(f.text) == [] and f.text.count(REDACTED) == 4


def test_a_whole_key_added_in_a_review_is_withheld_but_reported_once() -> None:
    patch = f"@@ -0,0 +1,{len(KEY)} @@\n" + "\n".join(f"+{line}" for line in KEY)
    sel = select_files([make_pr_file("docs/setup.md", patch)], max_files=40, max_chars=60_000)
    (f,) = sel.files
    assert leaked(f.text) == [] and f.text.count(REDACTED) == len(KEY)
    assert [r.line for r in sel.redactions] == [1]  # one finding for the key, not one per line


def test_a_credential_in_the_pull_request_title_or_description_is_withheld() -> None:
    sel = select_files([], max_files=40, max_chars=60_000)
    text = render_user_message(
        f"Fix login {TOKEN}", f"Steps\n{BODY[0]}\n{BODY[1]}\nThanks", "main", "dev", "o/r", sel
    )
    assert TOKEN not in text and leaked(text) == []
    assert "Steps" in text and "Thanks" in text


# ---------- issue plans ----------


def test_a_credential_in_an_issue_title_is_withheld() -> None:
    assert safe_issue_title(f"Login fails with {TOKEN}") == (WITHHELD, 1)
    assert safe_issue_title("Login should retry") == ("Login should retry", 0)
