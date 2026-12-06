"""The plugin manifest (`plugin.json`): everything a plugin declares about itself.

A manifest is untrusted input from a stranger, so it is parsed strictly: unknown keys are errors,
text has length limits, permissions come from a closed list, and there is nowhere to put a command
line.
The full reference is docs/PLUGINS.md.
"""

import json
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

from app.plugins.permissions import (
    PERMISSIONS,
    PermissionInfo,
    check_network_host,
    describe_permission,
    is_network_permission,
)
from app.plugins.versions import parse_range, parse_version

EXTENSION_TYPES = (
    "agent",
    "tool",
    "analyzer",
    "git_provider",
    "workflow_trigger",
    "workflow_action",
    "notifier",
    "model_provider",
    "retrieval",
)
ExtensionType = Literal[
    "agent", "tool", "analyzer", "git_provider", "workflow_trigger", "workflow_action",
    "notifier", "model_provider", "retrieval",
]

# Extension types that exist to talk to an outside service must say which one.
NEEDS_NETWORK = {"model_provider", "git_provider", "notifier"}

MAX_SCHEMA_BYTES = 20_000

_ID = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+$")
_EXTENSION_ID = re.compile(r"^[a-z][a-z0-9_]{0,59}$")
_CONFIG_KEY = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
_LICENSE = re.compile(r"^[A-Za-z0-9.+-]{1,60}$")
_PATH_PART = re.compile(r"^[A-Za-z0-9_.-]+$")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _https_url(value: str) -> str:
    if len(value) > 300 or not re.match(r"^https://[^\s/$.?#][^\s]*$", value):
        raise ValueError("must be an https:// address")
    return value


class Author(_Strict):
    name: Annotated[str, Field(min_length=1, max_length=80)]
    url: str | None = None

    @field_validator("url")
    @classmethod
    def _url(cls, value: str | None) -> str | None:
        return None if value is None else _https_url(value)


class Compatibility(_Strict):
    devpilot: str

    @field_validator("devpilot")
    @classmethod
    def _range(cls, value: str) -> str:
        parse_range(value)
        return value


class Runtime(_Strict):
    """How the host starts the plugin. The host picks the command from `language`; the plugin only
    names its entry file, so a manifest can never ask us to run an arbitrary command."""

    type: Literal["process"]
    language: Literal["python", "node"]
    entrypoint: str
    protocol: Literal["jsonrpc-stdio/1"]

    @field_validator("entrypoint")
    @classmethod
    def _entrypoint(cls, value: str) -> str:
        if not value or len(value) > 200:
            raise ValueError("must be a relative file path of 1 to 200 characters")
        if value.startswith("/") or re.match(r"^[A-Za-z]:", value) or "\\" in value:
            raise ValueError(
                "must be a relative path with forward slashes, inside the plugin folder"
            )
        for part in value.split("/"):
            if part in ("", ".", "..") or not _PATH_PART.match(part):
                raise ValueError(
                    "must be a plain relative path (letters, digits, _ . -), "
                    "with no '.', '..' or empty parts"
                )
        return value


class Extension(_Strict):
    type: ExtensionType
    id: str
    name: Annotated[str, Field(min_length=1, max_length=80)]
    description: Annotated[str, Field(min_length=1, max_length=500)]
    input_schema: dict[str, object] | None = None

    @field_validator("id")
    @classmethod
    def _id(cls, value: str) -> str:
        if not _EXTENSION_ID.match(value):
            raise ValueError(
                "must be lowercase letters, digits and underscores, starting with a letter"
            )
        return value

    @model_validator(mode="after")
    def _tool_input(self) -> "Extension":
        if self.type == "tool":
            if self.input_schema is None or self.input_schema.get("type") != "object":
                raise ValueError("a tool needs an input_schema that describes an object")
        if self.input_schema is not None and len(json.dumps(self.input_schema)) > MAX_SCHEMA_BYTES:
            raise ValueError(f"input_schema is larger than {MAX_SCHEMA_BYTES} bytes")
        return self


class ConfigField(_Strict):
    key: str
    label: Annotated[str, Field(min_length=1, max_length=80)]
    type: Literal["string", "secret", "boolean", "number"]
    required: StrictBool = False
    description: Annotated[str, Field(max_length=300)] | None = None

    @field_validator("key")
    @classmethod
    def _key(cls, value: str) -> str:
        if not _CONFIG_KEY.match(value):
            raise ValueError(
                "must be lowercase letters, digits and underscores, starting with a letter"
            )
        return value


class Manifest(_Strict):
    manifest_version: Literal[1]
    id: str
    name: Annotated[str, Field(min_length=1, max_length=80)]
    version: str
    description: Annotated[str, Field(min_length=1, max_length=500)]
    author: Author
    license: str
    homepage: str | None = None
    compatibility: Compatibility
    runtime: Runtime
    extensions: Annotated[list[Extension], Field(min_length=1, max_length=20)]
    permissions: Annotated[list[str], Field(max_length=30)] = []
    config: Annotated[list[ConfigField], Field(max_length=30)] = []

    @field_validator("id")
    @classmethod
    def _id(cls, value: str) -> str:
        if not 5 <= len(value) <= 100 or not _ID.match(value):
            raise ValueError(
                "must be a dotted lowercase name like acme.word-count (5 to 100 characters)"
            )
        return value

    @field_validator("version")
    @classmethod
    def _version(cls, value: str) -> str:
        parse_version(value)
        return value

    @field_validator("license")
    @classmethod
    def _license(cls, value: str) -> str:
        if not _LICENSE.match(value):
            raise ValueError("must be an SPDX license identifier such as Apache-2.0 or MIT")
        return value

    @field_validator("homepage")
    @classmethod
    def _homepage(cls, value: str | None) -> str | None:
        return None if value is None else _https_url(value)

    @field_validator("permissions")
    @classmethod
    def _permissions(cls, value: list[str]) -> list[str]:
        seen: set[str] = set()
        for name in value:
            if name in seen:
                raise ValueError(f"'{name}' is listed twice")
            seen.add(name)
            if is_network_permission(name):
                try:
                    check_network_host(name.removeprefix("network:"))
                except ValueError as exc:
                    raise ValueError(f"network permission: {exc}") from None
            elif name not in PERMISSIONS:
                raise ValueError(
                    f"Unknown permission '{name}'. The known permissions are: "
                    f"{', '.join(sorted(PERMISSIONS))}, and network:<host>"
                )
        return value

    @model_validator(mode="after")
    def _consistency(self) -> "Manifest":
        seen: set[str] = set()
        for extension in self.extensions:
            if extension.id in seen:
                raise ValueError(f"Extension id '{extension.id}' is used twice")
            seen.add(extension.id)
        keys: set[str] = set()
        for field in self.config:
            if field.key in keys:
                raise ValueError(f"Config key '{field.key}' is used twice")
            keys.add(field.key)
        if any(e.type in NEEDS_NETWORK for e in self.extensions) and not any(
            is_network_permission(p) for p in self.permissions
        ):
            raise ValueError(
                "An extension that talks to an outside service must declare where, "
                "with a network:<host> permission"
            )
        return self

    def permission_summary(self) -> list[PermissionInfo]:
        """What a person would be agreeing to by installing this plugin."""
        return [describe_permission(name) for name in self.permissions]


def parse_manifest(data: dict[str, object]) -> Manifest:
    """Validate a manifest read from JSON. Raises pydantic.ValidationError."""
    return Manifest.model_validate(data)
