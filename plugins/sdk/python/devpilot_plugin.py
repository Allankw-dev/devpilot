"""A tiny helper for writing a DevPilot plugin in Python. One file, no dependencies: copy it next to
your plugin if you like.

A plugin is a separate program. DevPilot starts it and talks to it over standard input and output,
one JSON message per line (protocol `jsonrpc-stdio/1`, described in docs/PLUGINS.md):

    -> {"id": 1, "method": "initialize"}
    <- {"id": 1, "result": {"plugin": "acme.word-count", "protocol": "jsonrpc-stdio/1"}}
    -> {"id": 2, "method": "tool.call", "params": {"extension": "word_count", "input": {...}}}
    <- {"id": 2, "result": {...}}
    -> {"id": 3, "method": "shutdown"}
    <- {"id": 3, "result": {}}

Write to standard error for logs; standard output is the protocol and must carry nothing else.
"""

import json
import sys
from collections.abc import Callable
from pathlib import Path
from typing import IO, Any

PROTOCOL = "jsonrpc-stdio/1"
MAX_LINE_BYTES = 1_000_000

# Error codes (the JSON-RPC ones, plus -32000 for "your own code said no").
PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
PLUGIN_ERROR = -32000


class PluginError(Exception):
    """Raise this from a handler to send the message back to the caller. Any other exception is
    reported generically (its details go to standard error, not to the caller)."""


class Plugin:
    def __init__(self, plugin_id: str, tool_ids: set[str], protocol: str = PROTOCOL) -> None:
        self.id = plugin_id
        self.protocol = protocol
        self._declared = tool_ids
        self._tools: dict[str, Callable[[dict[str, Any]], Any]] = {}

    @classmethod
    def from_manifest(cls, manifest_path: str | Path) -> "Plugin":
        """Take the plugin id and its tool names from plugin.json, so they can't disagree."""
        data = json.loads(Path(manifest_path).read_text(encoding="utf-8"))
        tools = {e["id"] for e in data["extensions"] if e["type"] == "tool"}
        return cls(data["id"], tools, data["runtime"]["protocol"])

    def tool(self, extension_id: str) -> Callable[[Callable[[dict[str, Any]], Any]], Any]:
        """Register the function that handles the tool `extension_id` from your manifest."""
        if extension_id not in self._declared:
            raise ValueError(f"'{extension_id}' is not a tool declared in plugin.json")

        def register(fn: Callable[[dict[str, Any]], Any]) -> Callable[[dict[str, Any]], Any]:
            self._tools[extension_id] = fn
            return fn

        return register

    # ---- the protocol loop ----

    def serve(self, stdin: IO[str] | None = None, stdout: IO[str] | None = None) -> None:
        stdin = stdin or sys.stdin
        stdout = stdout or sys.stdout
        for line in stdin:
            line = line.strip()
            if not line:
                continue
            reply, stop = self._handle(line)
            stdout.write(json.dumps(reply) + "\n")
            stdout.flush()
            if stop:
                return

    def _handle(self, line: str) -> tuple[dict[str, Any], bool]:
        if len(line.encode("utf-8")) > MAX_LINE_BYTES:
            return _error(None, INVALID_REQUEST, "The request is too large"), False
        try:
            message = json.loads(line)
        except ValueError:
            return _error(None, PARSE_ERROR, "The request is not valid JSON"), False
        if not isinstance(message, dict):
            return _error(None, INVALID_REQUEST, "The request must be a JSON object"), False
        request_id = message.get("id")
        method = message.get("method")
        params = message.get("params") or {}
        if not isinstance(method, str) or not isinstance(params, dict):
            return _error(request_id, INVALID_REQUEST, "A request needs a method and object params"), False

        if method == "initialize":
            return {"id": request_id, "result": {"plugin": self.id, "protocol": self.protocol}}, False
        if method == "shutdown":
            return {"id": request_id, "result": {}}, True
        if method == "tool.call":
            return self._call_tool(request_id, params), False
        return _error(request_id, METHOD_NOT_FOUND, f"Unknown method '{method}'"), False

    def _call_tool(self, request_id: Any, params: dict[str, Any]) -> dict[str, Any]:
        name = params.get("extension")
        handler = self._tools.get(name) if isinstance(name, str) else None
        if handler is None:
            return _error(request_id, INVALID_PARAMS, f"Unknown extension '{name}'")
        tool_input = params.get("input", {})
        if not isinstance(tool_input, dict):
            return _error(request_id, INVALID_PARAMS, "input must be an object")
        try:
            return {"id": request_id, "result": handler(tool_input)}
        except PluginError as exc:
            return _error(request_id, PLUGIN_ERROR, str(exc))
        except Exception:
            import traceback

            traceback.print_exc(file=sys.stderr)  # for the plugin's author; not sent to the caller
            return _error(request_id, PLUGIN_ERROR, "The plugin failed while handling the request")


def _error(request_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"id": request_id, "error": {"code": code, "message": message}}
