from typing import Literal

ViolationKind = Literal[
    "timeout",  # did not answer in time
    "oversize_message",  # one message longer than allowed
    "output_flood",  # too much output for one call
    "invalid_json",  # a reply that is not JSON
    "protocol",  # a reply of the wrong shape, for the wrong request, or from the wrong plugin
    "crashed",  # the process ended or its pipe broke
]

MAX_ERROR_MESSAGE = 500


class HostError(Exception):
    """Base class for everything the host raises about a plugin."""


class RunnerRefused(HostError):
    """This runner will not run this plugin (it cannot enforce what the plugin asks for)."""


class RunnerUnavailable(HostError):
    """The runner cannot run at all here (for example Docker is not installed)."""


class PluginViolation(HostError):
    """The plugin broke a rule of the protocol or its limits. It has been stopped."""

    def __init__(self, kind: ViolationKind, stderr_tail: str = "") -> None:
        super().__init__(f"The plugin was stopped: {kind}")
        self.kind = kind
        # What the plugin wrote to standard error: for the plugin's author and the logs, never for
        # the person who triggered the call.
        self.stderr_tail = stderr_tail


class PluginToolError(HostError):
    """The plugin answered a call with an error of its own. Its message is untrusted text."""

    def __init__(self, code: int, message: str) -> None:
        super().__init__(message[:MAX_ERROR_MESSAGE])
        self.code = code
