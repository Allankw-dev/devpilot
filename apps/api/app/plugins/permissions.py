"""What a plugin may ask for. A closed list: anything not here is refused.

Declaring a permission is a request, not a grant. The host checks every call against the
declaration, against what the organization allows, and (for the ones marked `requires_approval`)
against a person's approval at the moment of use. See docs/PLUGINS.md.
"""

import re
from dataclasses import dataclass
from typing import Literal

Risk = Literal["low", "medium", "high"]

NETWORK_PREFIX = "network:"


@dataclass(frozen=True)
class PermissionInfo:
    name: str
    description: str
    risk: Risk
    requires_approval: bool = False


PERMISSIONS: dict[str, PermissionInfo] = {
    p.name: p
    for p in [
        PermissionInfo(
            "repository.read",
            "Read files and code chunks of the repositories the person selects for it",
            "medium",
        ),
        PermissionInfo(
            "repository.search",
            "Search the code index of the repositories the person selects",
            "medium",
        ),
        PermissionInfo(
            "pull_request.read",
            "Read pull requests and their diffs in selected repositories",
            "medium",
        ),
        PermissionInfo("issues.read", "Read issues in selected repositories", "medium"),
        PermissionInfo(
            "ci.read", "Read CI runs and their logs (logs can contain secrets)", "medium"
        ),
        PermissionInfo(
            "ai.generate",
            "Ask the AI model your organization configured (counts against its usage limits)",
            "medium",
        ),
        PermissionInfo("notifications.send", "Send a notification through DevPilot", "low"),
        PermissionInfo(
            "pull_request.comment",
            "Post a comment on a pull request. A person approves each one before it is posted",
            "high",
            requires_approval=True,
        ),
    ]
}

# Where a plugin may connect to: one named host per permission, as `network:<host>`.
_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOST = re.compile(rf"^{_LABEL}(?:\.{_LABEL})+$")
# Names that point inside a network, never at a public service.
_INTERNAL_SUFFIXES = {
    "local", "localhost", "internal", "lan", "intranet", "corp", "home", "invalid",
}


def check_network_host(host: str) -> str:
    """Return the host if it is an acceptable public DNS name, else raise ValueError.

    No wildcards, no IP addresses, no ports or paths, no single-label or internal names: the aim is
    "this one external service". (The host's own network rules still apply when it connects.)
    """
    if len(host) > 253 or not _HOST.match(host):
        raise ValueError(
            f"'{host}' is not a plain lowercase host name like api.example.com "
            "(no wildcards, addresses, ports or paths)"
        )
    top = host.rsplit(".", 1)[1]
    if top in _INTERNAL_SUFFIXES:
        raise ValueError(f"'{host}' is an internal name, not a public service")
    if not any(ch.isalpha() for ch in top):
        raise ValueError(f"'{host}' looks like an IP address; name the service instead")
    return host


def is_network_permission(name: str) -> bool:
    return name.startswith(NETWORK_PREFIX)


def describe_permission(name: str) -> PermissionInfo:
    """What a permission means, for showing to a person. Raises KeyError for an unknown one."""
    if is_network_permission(name):
        host = check_network_host(name[len(NETWORK_PREFIX):])
        return PermissionInfo(
            name, f"Make network requests to {host} (and only that host)", "high"
        )
    return PERMISSIONS[name]
