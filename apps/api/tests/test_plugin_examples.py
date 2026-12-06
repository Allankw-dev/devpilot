"""The examples under plugins/examples must stay valid and working: they are the tutorial."""

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from app.plugins.loader import load_plugin, validate_plugin
from app.plugins.manifest import EXTENSION_TYPES
from app.plugins.permissions import PERMISSIONS

REPO = Path(__file__).resolve().parents[3]
EXAMPLES = sorted(p for p in (REPO / "plugins" / "examples").iterdir() if p.is_dir())
WORD_COUNT = REPO / "plugins" / "examples" / "word-count"


def plugin_env() -> dict[str, str]:
    """A minimal environment for a plugin process: nothing of ours leaks in. (Windows needs
    SYSTEMROOT for Python to start at all.)"""
    keep = ("PATH", "SYSTEMROOT", "SYSTEMDRIVE", "TEMP", "TMP")
    env = {key: os.environ[key] for key in keep if key in os.environ}
    env["PYTHONPATH"] = str(REPO / "plugins" / "sdk" / "python")
    return env


def test_there_is_at_least_one_example() -> None:
    assert EXAMPLES


@pytest.mark.parametrize("folder", EXAMPLES, ids=lambda p: p.name)
def test_every_example_is_a_valid_plugin(folder: Path) -> None:
    assert validate_plugin(folder) == []


def talk(folder: Path, *lines: str) -> list[dict[str, Any]]:
    """Run a plugin as the host will: a separate process, JSON lines in and out."""
    loaded = load_plugin(folder)
    proc = subprocess.run(
        [sys.executable, str(loaded.entrypoint)],
        input="\n".join(lines) + "\n",
        capture_output=True, text=True, timeout=30, cwd=folder,
        env=plugin_env(),
    )
    assert proc.returncode == 0, proc.stderr
    return [json.loads(line) for line in proc.stdout.splitlines() if line.strip()]


def request(id_: int, method: str, params: dict[str, Any] | None = None) -> str:
    return json.dumps({"id": id_, "method": method, "params": params or {}})


def test_the_example_answers_the_protocol() -> None:
    replies = talk(
        WORD_COUNT,
        request(1, "initialize"),
        request(2, "tool.call", {"extension": "word_count", "input": {"text": "one two  three\nfour"}}),
        request(3, "shutdown"),
    )
    assert replies[0] == {"id": 1, "result": {"plugin": "acme.word-count", "protocol": "jsonrpc-stdio/1"}}
    assert replies[1] == {"id": 2, "result": {"words": 4, "characters": 19, "lines": 2}}
    assert replies[2] == {"id": 3, "result": {}}


def test_bad_requests_get_errors_and_do_not_stop_the_plugin() -> None:
    replies = talk(
        WORD_COUNT,
        "this is not json",
        json.dumps({"id": 1}),
        request(2, "no.such.method"),
        request(3, "tool.call", {"extension": "nope", "input": {}}),
        request(4, "tool.call", {"extension": "word_count", "input": {"text": 5}}),
        request(5, "tool.call", {"extension": "word_count", "input": {"text": "still alive"}}),
        request(6, "shutdown"),
    )
    codes = {r.get("id"): r["error"]["code"] for r in replies if "error" in r}
    assert codes[None] == -32700  # not JSON
    assert codes[1] == -32600  # no method
    assert codes[2] == -32601  # unknown method
    assert codes[3] == -32602  # unknown extension
    assert codes[4] == -32000  # the plugin's own code complained about its input
    assert {"id": 5, "result": {"words": 2, "characters": 11, "lines": 1}} in replies


def test_a_crashing_handler_is_reported_not_fatal() -> None:
    replies = talk(
        WORD_COUNT,
        request(1, "tool.call", {"extension": "word_count", "input": {}}),
        request(2, "shutdown"),
    )
    assert replies[0]["error"]["code"] == -32000
    assert "Traceback" not in replies[0]["error"]["message"]  # no stack traces cross the boundary
    assert replies[1] == {"id": 2, "result": {}}


def test_the_spec_documents_every_permission_and_extension_type() -> None:
    doc = (REPO / "docs" / "PLUGINS.md").read_text()
    for name in PERMISSIONS:
        assert f"`{name}`" in doc, f"docs/PLUGINS.md does not describe the permission {name}"
    assert "`network:<host>`" in doc
    for kind in EXTENSION_TYPES:
        assert f"`{kind}`" in doc, f"docs/PLUGINS.md does not describe the extension type {kind}"


def run_sdk_plugin(tmp_path: Path, handler_body: str, *lines: str) -> subprocess.CompletedProcess[str]:
    """A throwaway plugin built on the real manifest and SDK, to exercise cases the example does not."""
    folder = tmp_path / "scratch"
    folder.mkdir()
    manifest = json.loads((WORD_COUNT / "plugin.json").read_text())
    (folder / "plugin.json").write_text(json.dumps(manifest))
    (folder / "main.py").write_text(
        "from pathlib import Path\n"
        "from devpilot_plugin import Plugin\n"
        "plugin = Plugin.from_manifest(Path(__file__).with_name('plugin.json'))\n"
        "@plugin.tool('word_count')\n"
        f"def handler(tool_input):\n    {handler_body}\n"
        "plugin.serve()\n"
    )
    return subprocess.run(
        [sys.executable, str(folder / "main.py")],
        input="\n".join(lines) + "\n", capture_output=True, text=True, timeout=30, cwd=folder,
        env=plugin_env(),
    )


def test_an_unexpected_exception_reaches_the_author_but_not_the_caller(tmp_path: Path) -> None:
    proc = run_sdk_plugin(
        tmp_path,
        "raise RuntimeError('secret internal detail')",
        request(1, "tool.call", {"extension": "word_count", "input": {}}),
        request(2, "shutdown"),
    )
    assert proc.returncode == 0
    replies = [json.loads(line) for line in proc.stdout.splitlines()]
    assert replies[0]["error"]["code"] == -32000
    assert "secret internal detail" not in proc.stdout  # nothing internal crosses the boundary
    assert "secret internal detail" in proc.stderr  # but the plugin's author can see it in the logs
    assert replies[1] == {"id": 2, "result": {}}  # and the plugin kept serving


def test_a_plugin_cannot_register_a_tool_its_manifest_does_not_declare(tmp_path: Path) -> None:
    proc = run_sdk_plugin(tmp_path, "return {}")
    assert proc.returncode == 0  # the declared one is fine
    folder = tmp_path / "scratch"
    (folder / "main.py").write_text(
        "from pathlib import Path\n"
        "from devpilot_plugin import Plugin\n"
        "plugin = Plugin.from_manifest(Path(__file__).with_name('plugin.json'))\n"
        "@plugin.tool('not_in_the_manifest')\n"
        "def handler(tool_input):\n    return {}\n"
    )
    bad = subprocess.run(
        [sys.executable, str(folder / "main.py")], capture_output=True, text=True, timeout=30,
        env=plugin_env(),
    )
    assert bad.returncode != 0 and "not a tool declared in plugin.json" in bad.stderr


def test_an_oversized_request_is_refused_and_the_plugin_keeps_serving(tmp_path: Path) -> None:
    huge = request(1, "tool.call", {"extension": "word_count", "input": {"text": "x" * 1_100_000}})
    proc = run_sdk_plugin(tmp_path, "return {}", huge, request(2, "shutdown"))
    replies = [json.loads(line) for line in proc.stdout.splitlines()]
    assert replies[0]["error"]["code"] == -32600
    assert replies[1] == {"id": 2, "result": {}}
