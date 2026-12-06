"""Loading a plugin from a folder: the files are untrusted too."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from app.plugins.loader import MAX_MANIFEST_BYTES, load_plugin, validate_plugin
from tests.test_plugin_manifest import VALID

REPO = Path(__file__).resolve().parents[3]
API = REPO / "apps" / "api"


def make_plugin(tmp_path: Path, data: dict[str, object] | None = None, *, entry: bool = True) -> Path:
    folder = tmp_path / "plugin"
    folder.mkdir()
    (folder / "plugin.json").write_text(json.dumps(VALID if data is None else data))
    if entry:
        (folder / "main.py").write_text("print('hi')\n")
    return folder


def test_a_good_plugin_loads(tmp_path: Path) -> None:
    loaded = load_plugin(make_plugin(tmp_path))
    assert loaded.manifest.id == "acme.word-count"
    assert loaded.entrypoint == (tmp_path / "plugin" / "main.py").resolve()
    assert validate_plugin(make_plugin_copy(tmp_path)) == []


def make_plugin_copy(tmp_path: Path) -> Path:
    other = tmp_path / "copy"
    other.mkdir()
    (other / "plugin.json").write_text(json.dumps(VALID))
    (other / "main.py").write_text("")
    return other


def test_a_missing_manifest_is_a_readable_problem(tmp_path: Path) -> None:
    folder = tmp_path / "empty"
    folder.mkdir()
    assert validate_plugin(folder) == ["plugin.json: not found in the plugin folder"]


def test_a_folder_that_does_not_exist_is_a_readable_problem(tmp_path: Path) -> None:
    assert validate_plugin(tmp_path / "nope") == [f"{tmp_path / 'nope'}: not a folder"]


def test_broken_json_is_reported_without_a_traceback(tmp_path: Path) -> None:
    folder = make_plugin(tmp_path)
    (folder / "plugin.json").write_text("{ not json")
    problems = validate_plugin(folder)
    assert len(problems) == 1 and problems[0].startswith("plugin.json: not valid JSON")


def test_duplicate_keys_are_refused_so_a_later_value_cannot_hide_an_earlier_one(tmp_path: Path) -> None:
    folder = make_plugin(tmp_path)
    text = json.dumps(VALID)[:-1] + ', "permissions": ["network:api.example.com"]}'
    (folder / "plugin.json").write_text(text)
    problems = validate_plugin(folder)
    assert problems and "duplicate key" in problems[0]


def test_a_huge_manifest_is_refused_before_it_is_parsed(tmp_path: Path) -> None:
    folder = make_plugin(tmp_path)
    (folder / "plugin.json").write_text(" " * (MAX_MANIFEST_BYTES + 1))
    assert "too large" in validate_plugin(folder)[0]


def test_a_manifest_that_is_not_an_object_is_refused(tmp_path: Path) -> None:
    folder = make_plugin(tmp_path)
    (folder / "plugin.json").write_text("[1, 2]")
    assert "must be a JSON object" in validate_plugin(folder)[0]


def test_all_problems_come_back_at_once_in_plain_words(tmp_path: Path) -> None:
    bad = {**VALID, "version": "1.0", "permissions": ["repository.write"], "id": "Nope"}
    problems = validate_plugin(make_plugin(tmp_path, bad))
    text = "\n".join(problems)
    assert len(problems) >= 3
    assert "version" in text and "Unknown permission" in text and "id" in text
    assert all(not p.startswith("1 validation error") for p in problems)


def test_a_missing_entrypoint_file_is_a_problem(tmp_path: Path) -> None:
    problems = validate_plugin(make_plugin(tmp_path, entry=False))
    assert problems == ["runtime.entrypoint: main.py does not exist in the plugin folder"]


def test_an_entrypoint_that_is_a_folder_is_a_problem(tmp_path: Path) -> None:
    folder = make_plugin(tmp_path, entry=False)
    (folder / "main.py").mkdir()
    assert "is not a file" in validate_plugin(folder)[0]


def test_a_symlink_cannot_point_the_entrypoint_outside_the_plugin(tmp_path: Path) -> None:
    folder = make_plugin(tmp_path, entry=False)
    outside = tmp_path / "secret.py"
    outside.write_text("print('outside')")
    try:
        os.symlink(outside, folder / "main.py")
    except (OSError, NotImplementedError):
        pytest.skip("this system does not allow creating symlinks")
    problems = validate_plugin(folder)
    assert problems and "outside the plugin folder" in problems[0]


def test_the_command_line_tool_validates_a_plugin(tmp_path: Path) -> None:
    good = make_plugin(tmp_path)
    env = {**os.environ, "PYTHONPATH": str(API)}
    ok = subprocess.run(
        [sys.executable, "-m", "app.plugins", "validate", str(good)],
        capture_output=True, text=True, env=env, cwd=API, timeout=60,
    )
    assert ok.returncode == 0, ok.stderr
    assert "acme.word-count 1.2.0" in ok.stdout

    (good / "plugin.json").write_text("{}")
    bad = subprocess.run(
        [sys.executable, "-m", "app.plugins", "validate", str(good)],
        capture_output=True, text=True, env=env, cwd=API, timeout=60,
    )
    assert bad.returncode == 1
    assert "manifest_version" in bad.stdout and "Traceback" not in bad.stderr
