"""Reading a plugin from a folder. The files are untrusted too, so every step is checked."""

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from app.plugins.manifest import Manifest, parse_manifest

MANIFEST_NAME = "plugin.json"
MAX_MANIFEST_BYTES = 256 * 1024


class PluginInvalid(Exception):
    def __init__(self, problems: list[str]) -> None:
        super().__init__("; ".join(problems))
        self.problems = problems


@dataclass(frozen=True)
class LoadedPlugin:
    folder: Path
    manifest: Manifest
    entrypoint: Path


def _no_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    """A repeated key would let a later value silently replace an earlier one."""
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate key '{key}'")
        result[key] = value
    return result


def _describe(error: ValidationError) -> list[str]:
    problems = []
    for item in error.errors():
        where = ".".join(str(part) for part in item["loc"])
        message = str(item["msg"]).removeprefix("Value error, ")
        if item["type"] == "extra_forbidden":
            message = "not a known field"
        problems.append(f"{where}: {message}" if where else message)
    return problems


def validate_plugin(folder: Path) -> list[str]:
    """Every problem with the plugin in `folder`, in plain words. Empty means it is valid."""
    try:
        load_plugin(folder)
    except PluginInvalid as exc:
        return exc.problems
    return []


def load_plugin(folder: Path) -> LoadedPlugin:
    folder = Path(folder)
    if not folder.is_dir():
        raise PluginInvalid([f"{folder}: not a folder"])
    path = folder / MANIFEST_NAME
    if not path.is_file():
        raise PluginInvalid([f"{MANIFEST_NAME}: not found in the plugin folder"])
    size = path.stat().st_size
    if size > MAX_MANIFEST_BYTES:
        raise PluginInvalid(
            [f"{MANIFEST_NAME}: too large ({size} bytes; the limit is {MAX_MANIFEST_BYTES})"]
        )
    try:
        data = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=_no_duplicate_keys)
    except UnicodeDecodeError:
        raise PluginInvalid([f"{MANIFEST_NAME}: not valid UTF-8 text"]) from None
    except json.JSONDecodeError as exc:
        raise PluginInvalid(
            [f"{MANIFEST_NAME}: not valid JSON (line {exc.lineno}, column {exc.colno})"]
        ) from None
    except ValueError as exc:
        raise PluginInvalid([f"{MANIFEST_NAME}: {exc}"]) from None
    if not isinstance(data, dict):
        raise PluginInvalid([f"{MANIFEST_NAME}: must be a JSON object"])

    try:
        manifest = parse_manifest(data)
    except ValidationError as exc:
        raise PluginInvalid(_describe(exc)) from None

    relative = manifest.runtime.entrypoint
    entry = folder / relative
    if not entry.exists():
        raise PluginInvalid([f"runtime.entrypoint: {relative} does not exist in the plugin folder"])
    real = entry.resolve()
    if not real.is_relative_to(folder.resolve()):
        raise PluginInvalid([f"runtime.entrypoint: {relative} resolves outside the plugin folder"])
    if not real.is_file():
        raise PluginInvalid([f"runtime.entrypoint: {relative} is not a file"])
    return LoadedPlugin(folder=folder.resolve(), manifest=manifest, entrypoint=real)
