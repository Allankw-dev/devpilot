"""Talking to a running plugin, and cutting it off the moment it misbehaves.

The protocol is `jsonrpc-stdio/1` (docs/PLUGINS.md): one JSON message per line. The plugin is
untrusted, so the client reads defensively:

- every wait has a deadline, so a plugin that hangs cannot hang the host;
- one line may not exceed `max_message_bytes` (it is read in bounded pieces, so a plugin cannot make
  us buffer an endless line), and one call may not produce more than `max_output_bytes_per_call`;
- a reply must be a JSON object for the request we sent, with exactly one of `result` or `error`;
- at the first violation the process (and anything it started) is killed.

Calls are one at a time per plugin.
"""

import io
import itertools
import json
import queue
import threading
from collections import deque
from typing import Any, cast

from app.plugins.host.errors import PluginToolError, PluginViolation, ViolationKind
from app.plugins.host.limits import Limits
from app.plugins.host.runners import ProcessHandle, Runner
from app.plugins.loader import LoadedPlugin

_EOF = object()
_OVERSIZE = object()
_FLOOD = object()


class PluginClient:
    def __init__(self, plugin: LoadedPlugin, runner: Runner, limits: Limits | None = None) -> None:
        self.plugin = plugin
        self._runner = runner
        self._limits = limits or Limits()
        self._handle: ProcessHandle | None = None
        self._lines: queue.Queue[object] = queue.Queue()
        self._stderr: deque[bytes] = deque()
        self._stderr_size = 0
        self._ids = itertools.count(1)
        self._lock = threading.Lock()
        self._call_bytes = 0
        self._stopped = False

    # ---- lifecycle ----

    def __enter__(self) -> "PluginClient":
        self.start()
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    @property
    def pid(self) -> int | None:
        return self._handle.pid if self._handle else None

    def start(self) -> None:
        if self._handle is not None:
            return
        self._handle = self._runner.start(self.plugin, self._limits)
        threading.Thread(target=self._read_stdout, daemon=True).start()
        threading.Thread(target=self._drain_stderr, daemon=True).start()
        try:
            reply = self._request("initialize", {}, self._limits.startup_seconds)
            result = reply.get("result")
            manifest = self.plugin.manifest
            expected = {"plugin": manifest.id, "protocol": manifest.runtime.protocol}
            if (
                "error" in reply
                or not isinstance(result, dict)
                or any(result.get(key) != value for key, value in expected.items())
            ):
                self._violate("protocol")
        except BaseException:
            self.close()
            raise

    def close(self) -> None:
        handle, self._handle = self._handle, None
        if handle is None:
            return
        try:
            if not self._stopped and handle.poll() is None:
                try:
                    handle.stdin.write(self._encode(next(self._ids), "shutdown", {}))
                    handle.stdin.flush()
                except (OSError, ValueError):
                    pass
                try:
                    handle.stdin.close()
                except OSError:
                    pass
                if not handle.wait(self._limits.shutdown_grace_seconds):
                    handle.kill()
            else:
                handle.kill()
        finally:
            handle.cleanup()

    # ---- calls ----

    def call_tool(self, extension_id: str, tool_input: dict[str, Any]) -> Any:
        """Call a tool the manifest declares. Returns its result.

        Raises ValueError for a tool the plugin does not declare (nothing is sent), PluginToolError
        if the plugin answers with an error, and PluginViolation if it broke a rule and was stopped.
        """
        declared = {e.id for e in self.plugin.manifest.extensions if e.type == "tool"}
        if extension_id not in declared:
            raise ValueError(f"'{extension_id}' is not a tool this plugin declares")
        with self._lock:
            params = {"extension": extension_id, "input": tool_input}
            reply = self._request("tool.call", params, self._limits.call_seconds)
        if "error" in reply:
            error = reply["error"]
            raise PluginToolError(error["code"], error["message"])
        return reply["result"]

    # ---- the protocol ----

    def _encode(self, request_id: int, method: str, params: dict[str, Any]) -> bytes:
        message = {"id": request_id, "method": method, "params": params}
        line = json.dumps(message).encode("utf-8") + b"\n"
        if len(line) > self._limits.max_message_bytes:
            raise ValueError("the request is larger than the message limit")
        return line

    def _request(self, method: str, params: dict[str, Any], timeout: float) -> dict[str, Any]:
        handle = self._handle
        if handle is None or self._stopped:
            raise RuntimeError("the plugin is not running")
        request_id = next(self._ids)
        line = self._encode(request_id, method, params)
        self._call_bytes = 0
        try:
            handle.stdin.write(line)
            handle.stdin.flush()
        except (OSError, ValueError):
            self._violate("crashed")

        try:
            item = self._lines.get(timeout=timeout)
        except queue.Empty:
            self._violate("timeout")
        if item is _EOF:
            self._violate("crashed")
        if item is _OVERSIZE:
            self._violate("oversize_message")
        if item is _FLOOD:
            self._violate("output_flood")
        assert isinstance(item, bytes)
        return self._check_reply(item, request_id)

    def _check_reply(self, raw: bytes, request_id: int) -> dict[str, Any]:
        try:
            reply = json.loads(raw)
        except ValueError:
            self._violate("invalid_json")
        if not isinstance(reply, dict) or reply.get("id") != request_id:
            self._violate("protocol")
        has_result, has_error = "result" in reply, "error" in reply
        if has_result == has_error:  # neither, or both
            self._violate("protocol")
        if has_error:
            error = reply["error"]
            if not (
                isinstance(error, dict)
                and isinstance(error.get("code"), int)
                and not isinstance(error.get("code"), bool)
                and isinstance(error.get("message"), str)
            ):
                self._violate("protocol")
        checked: dict[str, Any] = reply
        return checked

    def _violate(self, kind: ViolationKind) -> Any:
        """Stop the plugin and raise. Never returns."""
        self._stopped = True
        if self._handle is not None:
            self._handle.kill()
        raise PluginViolation(kind, self.stderr_tail())

    # ---- reading the pipes (on their own threads, so the host never blocks on them) ----

    def stderr_tail(self) -> str:
        return b"".join(self._stderr).decode("utf-8", errors="replace")

    def _read_stdout(self) -> None:
        assert self._handle is not None
        # The pipe is unbuffered: asked for lines, it would read byte by byte. The buffer stays in
        # this thread: closing one from another thread waits for a read that may never end.
        stream = io.BufferedReader(cast(io.RawIOBase, self._handle.stdout))
        limit = self._limits.max_message_bytes
        try:
            while True:
                line = stream.readline(limit + 1)
                if not line:
                    self._lines.put(_EOF)
                    return
                if len(line) > limit and not line.endswith(b"\n"):
                    self._lines.put(_OVERSIZE)
                    return
                self._call_bytes += len(line)
                if self._call_bytes > self._limits.max_output_bytes_per_call:
                    self._lines.put(_FLOOD)
                    return
                # A blank line counts, but never waits in the queue: a flood of them would fill it.
                if line.strip():
                    self._lines.put(line)
        except (OSError, ValueError):
            self._lines.put(_EOF)

    def _drain_stderr(self) -> None:
        """Keep the tail of its logs for the author, and never let a full pipe stall the plugin."""
        assert self._handle is not None
        stream = self._handle.stderr
        cap = self._limits.max_stderr_bytes
        try:
            while True:
                chunk = stream.read(4096)
                if not chunk:
                    return
                self._stderr.append(chunk)
                self._stderr_size += len(chunk)
                while self._stderr_size > cap and self._stderr:
                    self._stderr_size -= len(self._stderr.popleft())
        except (OSError, ValueError):
            return
