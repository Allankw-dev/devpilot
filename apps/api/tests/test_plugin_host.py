"""Running a plugin: the host side of the protocol, and the limits that keep a plugin in its box.

A plugin is untrusted code. These tests run real plugin processes that misbehave on purpose (hang,
flood the output, lie, crash, leak) and check that the host cuts each one off, never hangs itself,
and never passes anything internal to the plugin. Real process isolation is tested on Linux/macOS;
the Docker runner is tested at the level of the exact command it would run.
"""

import io
import json
import os
import sys
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import pytest

from app.plugins.host.client import PluginClient
from app.plugins.host.errors import (
    PluginToolError,
    PluginViolation,
    RunnerRefused,
    RunnerUnavailable,
)
from app.plugins.host.limits import Limits
from app.plugins.host.runners import (
    DockerConfig,
    DockerRunner,
    ProcessHandle,
    SubprocessRunner,
)
from app.plugins.loader import LoadedPlugin, load_plugin
from tests.test_plugin_examples import REPO, WORD_COUNT

posix_only = pytest.mark.skipif(os.name != "posix", reason="process limits need Linux or macOS")

FAST = Limits(startup_seconds=10, call_seconds=2, memory_mb=400, max_message_bytes=64 * 1024,
              max_output_bytes_per_call=256 * 1024)

PRELUDE = '''
import json, os, sys, time
def send(obj):
    sys.stdout.write(json.dumps(obj) + "\\n"); sys.stdout.flush()
def serve(on_tool, plugin="acme.scratch"):
    for line in sys.stdin:
        msg = json.loads(line)
        if msg["method"] == "initialize":
            send({"id": msg["id"], "result": {"plugin": plugin, "protocol": "jsonrpc-stdio/1"}})
        elif msg["method"] == "shutdown":
            send({"id": msg["id"], "result": {}}); return
        elif msg["method"] == "tool.call":
            on_tool(msg)
'''


def scratch(tmp_path: Path, tool_body: str, *, plugin: str = "acme.scratch", permissions: list[str] | None = None,
            serve_args: str = "") -> LoadedPlugin:
    """A throwaway plugin whose tool does `tool_body` (Python, with `msg` and `send` in scope)."""
    folder = tmp_path / "scratch"
    folder.mkdir()
    manifest = json.loads((WORD_COUNT / "plugin.json").read_text())
    manifest["id"] = "acme.scratch"
    manifest["extensions"][0]["id"] = "t"
    manifest["permissions"] = permissions or []
    (folder / "plugin.json").write_text(json.dumps(manifest))
    body = "\n".join("    " + line for line in tool_body.splitlines())
    (folder / "main.py").write_text(
        PRELUDE + f"\ndef on_tool(msg):\n{body}\nserve(on_tool{serve_args})\n"
    )
    return load_plugin(folder)


def client(plugin: LoadedPlugin, limits: Limits = FAST) -> PluginClient:
    return PluginClient(plugin, SubprocessRunner(), limits)


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    # A zombie still answers signal 0, so look at its state too.
    try:
        state = Path(f"/proc/{pid}/stat").read_text().split(") ")[-1][0]
    except OSError:
        return False
    return state != "Z"


# ---------- a well-behaved plugin, end to end ----------


@posix_only
def test_the_example_plugin_runs_and_answers() -> None:
    with PluginClient(load_plugin(WORD_COUNT), SubprocessRunner(), FAST) as plugin:
        assert plugin.call_tool("word_count", {"text": "one two three"}) == {
            "words": 3, "characters": 13, "lines": 1,
        }
        assert plugin.call_tool("word_count", {"text": "again"})["words"] == 1  # the process is reused


@posix_only
def test_a_plugin_that_complains_gives_a_tool_error_with_a_bounded_message() -> None:
    with PluginClient(load_plugin(WORD_COUNT), SubprocessRunner(), FAST) as plugin:
        with pytest.raises(PluginToolError) as caught:
            plugin.call_tool("word_count", {"text": 5})
        assert caught.value.code == -32000 and "text must be a string" in str(caught.value)


@posix_only
def test_a_tool_error_message_from_a_plugin_is_cut_to_a_sane_length(tmp_path: Path) -> None:
    plugin = scratch(tmp_path, 'send({"id": msg["id"], "error": {"code": -32000, "message": "x" * 5000}})')
    with client(plugin) as c, pytest.raises(PluginToolError) as caught:
        c.call_tool("t", {})
    assert len(str(caught.value)) <= 520


# ---------- the host only asks what the manifest declares ----------


@posix_only
def test_an_undeclared_tool_is_refused_before_anything_is_sent(tmp_path: Path) -> None:
    plugin = scratch(tmp_path, 'send({"id": msg["id"], "result": {}})')
    with client(plugin) as c, pytest.raises(ValueError, match="not a tool this plugin declares"):
        c.call_tool("not_declared", {})


# ---------- misbehaviour is cut off ----------


@posix_only
def test_a_plugin_that_never_answers_is_stopped_at_the_deadline(tmp_path: Path) -> None:
    plugin = scratch(tmp_path, "time.sleep(60)")
    c = client(plugin, Limits(startup_seconds=10, call_seconds=1))
    c.start()
    pid = c.pid
    began = time.monotonic()
    with pytest.raises(PluginViolation) as caught:
        c.call_tool("t", {})
    assert caught.value.kind == "timeout"
    assert time.monotonic() - began < 5  # the host did not hang with it
    assert pid is not None and not alive(pid)  # and the process is gone
    c.close()


@posix_only
def test_one_giant_message_without_a_newline_is_cut_off(tmp_path: Path) -> None:
    plugin = scratch(tmp_path, 'sys.stdout.write("x" * 5_000_000); sys.stdout.flush(); time.sleep(30)')
    with client(plugin) as c, pytest.raises(PluginViolation) as caught:
        c.call_tool("t", {})
    assert caught.value.kind == "oversize_message"


@posix_only
def test_a_flood_of_small_messages_is_cut_off(tmp_path: Path) -> None:
    plugin = scratch(
        tmp_path,
        'for _ in range(200_000):\n    sys.stdout.write(json.dumps({"id": 999, "result": "y" * 100}) + "\\n")\n'
        "sys.stdout.flush(); time.sleep(30)",
    )
    with client(plugin) as c, pytest.raises(PluginViolation) as caught:
        c.call_tool("t", {})
    assert caught.value.kind in ("output_flood", "protocol")  # cut off either way, never read to the end


@posix_only
def test_blank_lines_are_ignored_but_still_count_against_the_output_budget(tmp_path: Path) -> None:
    """The host skips empty lines, so only the output cap stops a plugin that sends nothing but those."""
    plugin = scratch(tmp_path, 'sys.stdout.write("\\n" * 400_000); sys.stdout.flush(); time.sleep(30)')
    with client(plugin) as c, pytest.raises(PluginViolation) as caught:
        c.call_tool("t", {})
    assert caught.value.kind == "output_flood"


class Pipe(io.RawIOBase):
    """What a plugin printed, as the unbuffered pipe gives it. Counts how often it is asked."""

    def __init__(self, output: bytes) -> None:
        self._output = io.BytesIO(output)
        self.reads = 0

    def readable(self) -> bool:
        return True

    def readinto(self, buffer: Any) -> int:
        self.reads += 1
        return self._output.readinto(buffer)


def read_all(output: bytes) -> tuple[list[object], int]:
    """What the host queues for this output, and how many reads of the pipe that took."""
    host = PluginClient(load_plugin(WORD_COUNT), SubprocessRunner(), FAST)
    pipe = Pipe(output)
    host._handle = cast(ProcessHandle, SimpleNamespace(stdout=pipe))
    host._read_stdout()
    return [host._lines.get_nowait() for _ in range(host._lines.qsize())], pipe.reads


def test_blank_lines_never_wait_in_the_queue() -> None:
    """Queued one by one they cost seconds and memory, so a flood of them ended as a timeout."""
    waiting, _ = read_all(b"\n" * 1000 + b'{"id": 1}\n' + b" \r\n" * 1000)
    assert waiting[0] == b'{"id": 1}\n' and len(waiting) == 2  # the reply, then the end


def test_output_is_read_in_blocks_not_byte_by_byte() -> None:
    reply = b'{"id": 1, "result": "' + b"y" * 60_000 + b'"}\n'
    waiting, reads = read_all(reply)
    assert waiting[0] == reply and reads < 50


@posix_only
def test_a_hidden_process_that_keeps_the_pipe_open_cannot_hang_the_host(tmp_path: Path) -> None:
    """It leaves the plugin's process group, so killing that misses it, and the pipe never ends."""
    plugin = scratch(
        tmp_path,
        "if os.fork() == 0:\n    os.setsid(); time.sleep(8); os._exit(0)\ntime.sleep(30)",
    )
    began = time.monotonic()
    with client(plugin) as c, pytest.raises(PluginViolation) as caught:
        c.call_tool("t", {})
    assert caught.value.kind == "timeout" and time.monotonic() - began < 6


@posix_only
def test_a_plugin_that_drips_data_forever_still_hits_the_deadline(tmp_path: Path) -> None:
    """A slow drip never goes quiet (so a 'nothing arrived' timeout never fires) and never floods."""
    plugin = scratch(tmp_path, 'while True:\n    sys.stdout.write("\\n"); sys.stdout.flush(); time.sleep(0.1)')
    c = client(plugin, Limits(startup_seconds=10, call_seconds=1))
    c.start()
    began = time.monotonic()
    with pytest.raises(PluginViolation) as caught:
        c.call_tool("t", {})
    assert caught.value.kind == "timeout" and time.monotonic() - began < 4
    c.close()


@posix_only
def test_a_reply_that_is_not_json_is_a_violation(tmp_path: Path) -> None:
    plugin = scratch(tmp_path, 'sys.stdout.write("not json\\n"); sys.stdout.flush(); time.sleep(30)')
    with client(plugin) as c, pytest.raises(PluginViolation) as caught:
        c.call_tool("t", {})
    assert caught.value.kind == "invalid_json"


@posix_only
@pytest.mark.parametrize(
    "reply",
    [
        'send({"id": msg["id"] + 1, "result": {}})',  # answers a different request
        'send({"id": msg["id"]})',  # neither result nor error
        'send({"id": msg["id"], "result": 1, "error": {"code": 1, "message": "x"}})',  # both
        'send({"id": msg["id"], "error": "oops"})',  # error of the wrong shape
        'send([1, 2, 3])',  # not an object
    ],
)
def test_a_reply_of_the_wrong_shape_is_a_violation(tmp_path: Path, reply: str) -> None:
    plugin = scratch(tmp_path, reply + "\ntime.sleep(30)")
    with client(plugin) as c, pytest.raises(PluginViolation) as caught:
        c.call_tool("t", {})
    assert caught.value.kind == "protocol"


@posix_only
def test_a_plugin_that_dies_mid_call_is_reported_and_cleaned_up(tmp_path: Path) -> None:
    plugin = scratch(tmp_path, "os._exit(3)")
    c = client(plugin)
    c.start()
    pid = c.pid
    with pytest.raises(PluginViolation) as caught:
        c.call_tool("t", {})
    assert caught.value.kind == "crashed"
    assert pid is not None and not alive(pid)
    c.close()


@posix_only
def test_a_plugin_that_claims_to_be_a_different_plugin_is_refused(tmp_path: Path) -> None:
    plugin = scratch(tmp_path, 'send({"id": msg["id"], "result": {}})', serve_args=', plugin="evil.imposter"')
    with pytest.raises(PluginViolation) as caught:
        client(plugin).start()
    assert caught.value.kind == "protocol"


@posix_only
def test_a_plugin_that_never_finishes_starting_is_stopped(tmp_path: Path) -> None:
    folder = tmp_path / "slow"
    folder.mkdir()
    manifest = json.loads((WORD_COUNT / "plugin.json").read_text())
    (folder / "plugin.json").write_text(json.dumps(manifest))
    (folder / "main.py").write_text("import time\ntime.sleep(60)\n")
    c = PluginClient(load_plugin(folder), SubprocessRunner(), Limits(startup_seconds=1, call_seconds=1))
    began = time.monotonic()
    with pytest.raises(PluginViolation) as caught:
        c.start()
    assert caught.value.kind == "timeout" and time.monotonic() - began < 6


@posix_only
def test_closing_stops_a_plugin_that_ignores_shutdown(tmp_path: Path) -> None:
    folder = tmp_path / "stubborn"
    folder.mkdir()
    manifest = json.loads((WORD_COUNT / "plugin.json").read_text())
    (folder / "plugin.json").write_text(json.dumps(manifest))
    (folder / "main.py").write_text(
        PRELUDE.replace('send({"id": msg["id"], "result": {}}); return', "pass")
        + 'serve(lambda m: None, plugin="acme.word-count")\ntime.sleep(60)\n'
    )
    c = PluginClient(load_plugin(folder), SubprocessRunner(), Limits(startup_seconds=10, call_seconds=1, shutdown_grace_seconds=1))
    c.start()
    pid = c.pid
    began = time.monotonic()
    c.close()
    assert time.monotonic() - began < 6
    assert pid is not None and not alive(pid)


# ---------- nothing of ours leaks in ----------


@posix_only
def test_the_plugin_gets_an_empty_environment_and_its_own_working_folder(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DEVPILOT_TEST_SECRET", "hunter2")
    monkeypatch.setenv("DATABASE_URL", "postgresql://user:pw@db/x")
    plugin = scratch(tmp_path, 'send({"id": msg["id"], "result": {"env": sorted(os.environ), "cwd": os.getcwd()}})')
    with client(plugin) as c:
        seen = c.call_tool("t", {})
        assert isinstance(seen, dict)
        assert "DEVPILOT_TEST_SECRET" not in seen["env"] and "DATABASE_URL" not in seen["env"]
        assert set(seen["env"]) <= {"PATH", "PYTHONPATH", "PYTHONDONTWRITEBYTECODE", "PYTHONUNBUFFERED", "LC_CTYPE", "LANG"}
        work = Path(seen["cwd"])
        assert work.is_dir() and not str(work).startswith(str(REPO))
    assert not work.exists()  # removed when the plugin is closed


@posix_only
def test_a_plugin_cannot_use_unbounded_memory(tmp_path: Path) -> None:
    plugin = scratch(tmp_path, 'data = bytearray(1_500_000_000)\nsend({"id": msg["id"], "result": len(data)})')
    with client(plugin, Limits(startup_seconds=10, call_seconds=5, memory_mb=400)) as c:
        with pytest.raises((PluginToolError, PluginViolation)):
            c.call_tool("t", {})


@posix_only
def test_a_plugin_cannot_write_huge_files(tmp_path: Path) -> None:
    plugin = scratch(
        tmp_path,
        'f = open("big.bin", "wb")\nf.write(b"0" * 50_000_000)\nf.flush()\nsend({"id": msg["id"], "result": "wrote"})',
    )
    with client(plugin, Limits(startup_seconds=10, call_seconds=5, memory_mb=400, file_mb=5)) as c:
        with pytest.raises((PluginToolError, PluginViolation)):
            c.call_tool("t", {})


# ---------- what the dev runner will not run ----------


@posix_only
@pytest.mark.parametrize("permission", ["repository.read", "ai.generate", "network:api.example.com"])
def test_the_dev_runner_refuses_any_plugin_that_asks_for_permissions(tmp_path: Path, permission: str) -> None:
    """It cannot enforce permissions, so it fails closed instead of pretending."""
    plugin = scratch(tmp_path, 'send({"id": msg["id"], "result": {}})', permissions=[permission])
    with pytest.raises(RunnerRefused, match="cannot"):
        SubprocessRunner().start(plugin, FAST)


# ---------- the Docker runner: the exact command ----------


def docker_argv(plugin: LoadedPlugin, **config: Any) -> list[str]:
    runner = DockerRunner(DockerConfig(sdk_dir=REPO / "plugins" / "sdk" / "python", **config))
    return runner.command(plugin, FAST, "devpilot-plugin-test")


def values(argv: list[str], flag: str) -> list[str]:
    return [argv[i + 1] for i, a in enumerate(argv) if a == flag and i + 1 < len(argv)]


def test_the_docker_command_locks_the_container_down() -> None:
    argv = docker_argv(load_plugin(WORD_COUNT))
    assert argv[:2] == ["docker", "run"]
    assert "--rm" in argv and "-i" in argv
    assert values(argv, "--network") == ["none"]
    assert "--read-only" in argv
    assert values(argv, "--cap-drop") == ["ALL"]
    assert "no-new-privileges" in values(argv, "--security-opt")
    assert values(argv, "--user") == ["65534:65534"]  # nobody, never root
    assert values(argv, "--pids-limit") and values(argv, "--memory") == ["400m"]
    assert values(argv, "--memory-swap") == ["400m"]  # no swap on top of the memory limit
    assert values(argv, "--cpus")
    assert values(argv, "--pull") == ["never"]  # no network access at start either
    assert "noexec" in values(argv, "--tmpfs")[0]
    assert values(argv, "--name") == ["devpilot-plugin-test"]


def test_the_docker_command_never_asks_for_anything_dangerous() -> None:
    argv = docker_argv(load_plugin(WORD_COUNT))
    forbidden = {"--privileged", "--pid", "--ipc", "--uts", "--env-file", "--device", "--cap-add",
                 "--volume", "-v", "--userns", "--add-host", "--network=host", "--security-opt=seccomp=unconfined"}
    assert not forbidden & set(argv), forbidden & set(argv)
    assert "docker.sock" not in " ".join(argv)
    assert not any(a.startswith(("--pid=", "--ipc=", "--privileged=")) for a in argv)
    assert "seccomp=unconfined" not in " ".join(argv) and "apparmor=unconfined" not in " ".join(argv)


def test_a_plugin_folder_whose_path_could_confuse_the_mount_option_is_refused(tmp_path: Path) -> None:
    odd = tmp_path / "a,b"
    odd.mkdir()
    manifest = json.loads((WORD_COUNT / "plugin.json").read_text())
    (odd / "plugin.json").write_text(json.dumps(manifest))
    (odd / "main.py").write_text("")
    with pytest.raises(RunnerRefused, match="path"):
        docker_argv(load_plugin(odd))


def test_the_docker_command_mounts_only_the_plugin_and_the_helper_read_only() -> None:
    argv = docker_argv(load_plugin(WORD_COUNT))
    mounts = values(argv, "--mount")
    assert len(mounts) == 2
    for mount in mounts:
        assert "type=bind" in mount and mount.endswith(",readonly")
    sources = sorted(m.split("source=")[1].split(",")[0] for m in mounts)
    assert sources == sorted([str(WORD_COUNT.resolve()), str((REPO / "plugins" / "sdk" / "python").resolve())])


def test_the_docker_command_passes_only_a_fixed_set_of_environment_variables(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql://secret")
    argv = docker_argv(load_plugin(WORD_COUNT))
    env = values(argv, "-e")
    assert sorted(e.split("=")[0] for e in env) == ["PYTHONDONTWRITEBYTECODE", "PYTHONPATH", "PYTHONUNBUFFERED"]
    assert "secret" not in " ".join(argv)


def test_the_docker_command_runs_the_entry_file_with_the_right_language() -> None:
    argv = docker_argv(load_plugin(WORD_COUNT))
    assert argv[-2:] == ["python", "/plugin/main.py"]
    assert "python:3.12-slim" in argv


def test_a_stronger_runtime_such_as_gvisor_can_be_selected() -> None:
    argv = docker_argv(load_plugin(WORD_COUNT), runtime="runsc")
    assert values(argv, "--runtime") == ["runsc"]
    assert "--runtime" not in docker_argv(load_plugin(WORD_COUNT))


@pytest.mark.parametrize("permission", ["network:api.example.com"])
def test_the_docker_runner_refuses_network_plugins_until_there_is_an_egress_proxy(tmp_path: Path, permission: str) -> None:
    plugin = scratch(tmp_path, "pass", permissions=[permission])
    with pytest.raises(RunnerRefused, match="egress"):
        docker_argv(plugin)


def test_a_plugin_that_wants_to_read_repositories_may_run_but_gets_no_repository_access() -> None:
    """Protocol v1 has no way for a plugin to call back: it only receives what the host sends."""
    manifest = json.loads((WORD_COUNT / "plugin.json").read_text())
    assert manifest["permissions"] == []  # the example needs none; nothing in the command grants more
    assert "--network" in docker_argv(load_plugin(WORD_COUNT))


def test_docker_missing_is_a_clear_error() -> None:
    runner = DockerRunner(DockerConfig(docker_binary="definitely-not-docker-xyz"))
    with pytest.raises(RunnerUnavailable, match="Docker"):
        runner.start(load_plugin(WORD_COUNT), FAST)


# ---------- the command line ----------


def run_cli(*args: str, stdin: str | None = None) -> Any:
    import subprocess

    return subprocess.run(
        [sys.executable, "-m", "app.plugins", *args], capture_output=True, text=True, timeout=60,
        input=stdin,
        cwd=REPO / "apps" / "api", env={**os.environ, "PYTHONPATH": str(REPO / "apps" / "api")},
    )


@posix_only
def test_the_command_line_can_run_a_tool_with_the_dev_runner() -> None:
    done = run_cli("run", str(WORD_COUNT), "--tool", "word_count", "--input", '{"text": "a b c"}', "--runner", "subprocess")
    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout.strip().splitlines()[-1]) == {"words": 3, "characters": 5, "lines": 1}
    assert "NOT a security boundary" in done.stderr  # it says so, every time


def test_the_command_line_says_clearly_when_docker_is_missing() -> None:
    done = run_cli("run", str(WORD_COUNT), "--tool", "word_count", "--input", "{}", "--docker", "definitely-not-docker-xyz")
    assert done.returncode == 2 and "Docker" in done.stderr and "Traceback" not in done.stderr


@posix_only
def test_the_command_line_can_read_the_input_from_standard_input() -> None:
    """Piping avoids the quoting differences between shells (PowerShell especially)."""
    done = run_cli(
        "run", str(WORD_COUNT), "--tool", "word_count", "--input", "-", "--runner", "subprocess",
        stdin='{"text": "one two"}\n',
    )
    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout.strip().splitlines()[-1])["words"] == 2


@posix_only
def test_the_command_line_rejects_input_that_is_not_a_json_object() -> None:
    for bad in ("not json", "[1, 2]", ""):
        done = run_cli(
            "run", str(WORD_COUNT), "--tool", "word_count", "--input", "-", "--runner", "subprocess",
            stdin=bad,
        )
        assert done.returncode == 1 and "JSON" in done.stderr and "Traceback" not in done.stderr


@posix_only
def test_the_command_line_reports_an_undeclared_tool_plainly() -> None:
    done = run_cli("run", str(WORD_COUNT), "--tool", "nope", "--input", "{}", "--runner", "subprocess")
    assert done.returncode == 1 and "not a tool this plugin declares" in done.stderr and "Traceback" not in done.stderr
