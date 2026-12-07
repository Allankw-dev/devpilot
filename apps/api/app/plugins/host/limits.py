from dataclasses import dataclass


@dataclass(frozen=True)
class Limits:
    """What one plugin process may use. The defaults are for a small tool; raise them per plugin."""

    startup_seconds: float = 10.0  # to start and answer `initialize`
    call_seconds: float = 30.0  # for one call
    shutdown_grace_seconds: float = 2.0  # to exit after `shutdown`, then it is killed
    memory_mb: int = 256
    cpu_seconds: int = 60  # CPU time for the whole process (dev runner)
    cpus: float = 0.5  # share of a CPU (Docker)
    file_mb: int = 10  # largest file it may write
    nofile: int = 64  # open files
    pids: int = 64  # processes and threads (Docker)
    max_message_bytes: int = 1_000_000  # one line of the protocol, either direction
    max_output_bytes_per_call: int = 4_000_000  # everything it prints while one call runs
    max_stderr_bytes: int = 64_000  # the tail of its logs we keep
