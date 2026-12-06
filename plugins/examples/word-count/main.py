"""The whole plugin: declare a tool, handle it, serve the protocol."""

from pathlib import Path
from typing import Any

from devpilot_plugin import Plugin, PluginError

# The id and the tool names come from plugin.json, so the code and the manifest can't disagree.
plugin = Plugin.from_manifest(Path(__file__).with_name("plugin.json"))


@plugin.tool("word_count")
def word_count(tool_input: dict[str, Any]) -> dict[str, int]:
    text = tool_input.get("text")
    if not isinstance(text, str):
        raise PluginError("text must be a string")  # shown to whoever called the tool
    return {"words": len(text.split()), "characters": len(text), "lines": len(text.splitlines())}


if __name__ == "__main__":
    plugin.serve()
