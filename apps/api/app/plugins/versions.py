"""Plain MAJOR.MINOR.PATCH versions and explicit ranges such as ">=0.1.0,<0.2.0".

Deliberately small and strict: no pre-release tags, no "^" or "~", no wildcards. A plugin has to
say exactly which DevPilot versions it was written for.
"""

import re
from typing import TYPE_CHECKING

from app.version import __version__

if TYPE_CHECKING:
    from app.plugins.manifest import Manifest

HOST_VERSION: str = __version__
Version = tuple[int, int, int]

_VERSION = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")
_COMPARATOR = re.compile(r"^(>=|<=|==|>|<)(\d+\.\d+\.\d+)$")


def parse_version(text: str) -> Version:
    match = _VERSION.match(text)
    if not match:
        raise ValueError(
            f"'{text}' is not a version like 1.2.3 (three numbers, no prefix or suffix)"
        )
    major, minor, patch = match.groups()
    return int(major), int(minor), int(patch)


def parse_range(text: str) -> list[tuple[str, Version]]:
    """">=0.1.0,<0.2.0" -> [(">=", (0,1,0)), ("<", (0,2,0))]. Raises ValueError if it is not one."""
    parts = text.split(",")
    result: list[tuple[str, Version]] = []
    for part in parts:
        match = _COMPARATOR.match(part)
        if not match:
            raise ValueError(
                f"'{text}' is not a version range: write comparisons joined by commas, "
                "such as >=0.1.0,<0.2.0"
            )
        result.append((match.group(1), parse_version(match.group(2))))
    return result


def satisfies(version: str, version_range: str) -> bool:
    actual = parse_version(version)
    checks = {
        ">=": lambda a, b: a >= b,
        "<=": lambda a, b: a <= b,
        "==": lambda a, b: a == b,
        ">": lambda a, b: a > b,
        "<": lambda a, b: a < b,
    }
    return all(checks[op](actual, bound) for op, bound in parse_range(version_range))


def is_compatible(manifest: "Manifest", host_version: str = HOST_VERSION) -> bool:
    """Does this plugin say it works with the given DevPilot version?"""
    return satisfies(host_version, manifest.compatibility.devpilot)
