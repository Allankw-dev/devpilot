"""Ways to start a plugin process.

`DockerRunner` is the one meant for real use: a locked-down container (see `DockerRunner.command`).
`SubprocessRunner` is for developing plugins on your own machine. It limits memory, time and output
and clears the environment, but it is **not a security boundary**: the plugin runs as you, with your
files and your network. So it refuses any plugin that asks for permissions, instead of pretending it
can enforce them.
"""

import os
import shutil
import signal
import subprocess
import sys
import tempfile
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO

from app.plugins.host.errors import RunnerRefused, RunnerUnavailable
from app.plugins.host.limits import Limits
from app.plugins.loader import LoadedPlugin
from app.plugins.permissions import is_network_permission


def default_sdk_dir() -> Path | None:
    """The Python helper that ships in this repository, if this checkout has it."""
    candidate = Path(__file__).resolve().parents[5] / "plugins" / "sdk" / "python"
    return candidate if candidate.is_dir() else None


class ProcessHandle:
    """A running plugin process: its three pipes, and the ways to stop it."""

    def __init__(
        self,
        popen: "subprocess.Popen[bytes]",
        *,
        stop: Callable[[], None] | None = None,
        cleanup: Callable[[], None] | None = None,
    ) -> None:
        self._popen = popen
        self._stop = stop
        self._cleanup = cleanup
        assert popen.stdin and popen.stdout and popen.stderr
        self.stdin: IO[bytes] = popen.stdin
        self.stdout: IO[bytes] = popen.stdout
        self.stderr: IO[bytes] = popen.stderr
        self.pid = popen.pid

    def poll(self) -> int | None:
        return self._popen.poll()

    def wait(self, timeout: float) -> bool:
        """True if it has exited (waiting up to `timeout` seconds)."""
        try:
            self._popen.wait(timeout=timeout)
            return True
        except subprocess.TimeoutExpired:
            return False

    def kill(self) -> None:
        """Stop it now, and anything it started, and reap it."""
        if self._stop is not None:
            try:
                self._stop()
            except Exception:
                pass
        if sys.platform != "win32":  # mypy understands sys.platform, not os.name
            try:
                os.killpg(self.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
        try:
            self._popen.kill()
        except OSError:
            pass
        self.wait(5)

    def cleanup(self) -> None:
        for stream in (self.stdin, self.stdout, self.stderr):
            try:
                stream.close()
            except OSError:
                pass
        if self._cleanup is not None:
            self._cleanup()


class Runner:
    def start(self, plugin: LoadedPlugin, limits: Limits) -> ProcessHandle:
        raise NotImplementedError


# ---------- development runner (NOT a security boundary) ----------


class SubprocessRunner(Runner):
    def __init__(self, sdk_dir: Path | None = None) -> None:
        self.sdk_dir = sdk_dir if sdk_dir is not None else default_sdk_dir()

    def start(self, plugin: LoadedPlugin, limits: Limits) -> ProcessHandle:
        if plugin.manifest.permissions:
            raise RunnerRefused(
                "The development runner cannot enforce permissions, so it will not run a plugin "
                f"that asks for any ({', '.join(plugin.manifest.permissions)}). "
                "Use the Docker runner."
            )
        runtime = plugin.manifest.runtime
        if runtime.language == "python":
            argv = [sys.executable, "-s", "-B", str(plugin.entrypoint)]
        else:
            node = shutil.which("node")
            if node is None:
                raise RunnerUnavailable("Node.js was not found, and this plugin is written for it.")
            argv = [node, str(plugin.entrypoint)]

        # A fresh, empty environment: none of our variables (database URL, API keys) reach it.
        env = {"PYTHONDONTWRITEBYTECODE": "1", "PYTHONUNBUFFERED": "1"}
        env["PATH"] = os.defpath if os.name != "posix" else "/usr/bin:/bin"
        if os.name != "posix":
            env["SYSTEMROOT"] = os.environ.get("SYSTEMROOT", r"C:\Windows")
        if self.sdk_dir is not None:
            env["PYTHONPATH"] = str(self.sdk_dir)

        work = tempfile.mkdtemp(prefix="devpilot-plugin-")
        popen = subprocess.Popen(
            argv,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=work,
            env=env,
            bufsize=0,
            close_fds=True,
            start_new_session=os.name == "posix",
            preexec_fn=_posix_limits(limits) if os.name == "posix" else None,  # noqa: PLW1509
        )
        return ProcessHandle(popen, cleanup=lambda: shutil.rmtree(work, ignore_errors=True))


def _posix_limits(limits: Limits) -> Callable[[], None]:
    def apply() -> None:
        # Only ever called on POSIX (see `preexec_fn`). The check also tells mypy, so type-checking
        # on Windows, where the `resource` module does not exist, skips the rest of this body.
        if sys.platform == "win32":
            return
        import resource

        mem = limits.memory_mb * 1024 * 1024
        size = limits.file_mb * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (mem, mem))
        resource.setrlimit(resource.RLIMIT_CPU, (limits.cpu_seconds, limits.cpu_seconds))
        resource.setrlimit(resource.RLIMIT_FSIZE, (size, size))
        resource.setrlimit(resource.RLIMIT_NOFILE, (limits.nofile, limits.nofile))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

    return apply


# ---------- the real runner: a locked-down Docker container ----------


@dataclass(frozen=True)
class DockerConfig:
    docker_binary: str = "docker"
    python_image: str = "python:3.12-slim"  # pin by digest in production
    node_image: str = "node:22-slim"
    runtime: str | None = None  # "runsc" selects gVisor, a much stronger boundary, if installed
    user: str = "65534:65534"  # nobody
    sdk_dir: Path | None = field(default_factory=default_sdk_dir)


class DockerRunner(Runner):
    def __init__(self, config: DockerConfig | None = None) -> None:
        self.config = config or DockerConfig()

    def command(self, plugin: LoadedPlugin, limits: Limits, name: str) -> list[str]:
        """The exact `docker run` command for this plugin.

        Every line is a decision: no network at all, a read-only root filesystem, no Linux
        capabilities, no way to gain privileges, a non-root user, hard limits on memory, processes,
        CPU and open files, a small non-executable scratch space, and only two read-only mounts (the
        plugin and the helper library). No environment of ours is passed, no credentials, no Docker
        socket. The image is never pulled at run time.
        """
        cfg = self.config
        manifest = plugin.manifest
        if any(is_network_permission(p) for p in manifest.permissions):
            raise RunnerRefused(
                "Plugins that ask for network access are not supported yet: it needs an egress "
                "proxy that lets through only the declared hosts, and that does not exist. "
                "Until then the container has no network at all."
            )
        folder = str(plugin.folder)
        mounts = [f"type=bind,source={_mount_path(folder)},target=/plugin,readonly"]
        python = manifest.runtime.language == "python"
        env: list[str] = []
        if python:
            if cfg.sdk_dir is not None:
                sdk = _mount_path(str(cfg.sdk_dir.resolve()))
                mounts.append(f"type=bind,source={sdk},target=/sdk,readonly")
                env.append("PYTHONPATH=/sdk")
            env += ["PYTHONDONTWRITEBYTECODE=1", "PYTHONUNBUFFERED=1"]
            image, entry = cfg.python_image, ["python", f"/plugin/{manifest.runtime.entrypoint}"]
        else:
            env.append("NODE_ENV=production")
            image, entry = cfg.node_image, ["node", f"/plugin/{manifest.runtime.entrypoint}"]

        memory = f"{limits.memory_mb}m"
        fsize = limits.file_mb * 1024 * 1024
        argv = [
            cfg.docker_binary, "run", "--rm", "-i", "--name", name,
            "--network", "none",
            "--read-only",
            "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges",
            "--user", cfg.user,
            "--pids-limit", str(limits.pids),
            "--memory", memory, "--memory-swap", memory,
            "--cpus", str(limits.cpus),
            "--ulimit", f"nofile={limits.nofile}:{limits.nofile}",
            "--ulimit", f"fsize={fsize}:{fsize}",
            "--pull", "never",
            "--tmpfs", "/tmp:rw,noexec,nosuid,size=16m",
            "--workdir", "/plugin",
        ]
        if cfg.runtime:
            argv += ["--runtime", cfg.runtime]
        for mount in mounts:
            argv += ["--mount", mount]
        for variable in env:
            argv += ["-e", variable]
        return [*argv, image, *entry]

    def start(self, plugin: LoadedPlugin, limits: Limits) -> ProcessHandle:
        binary = self.config.docker_binary
        if shutil.which(binary) is None:
            raise RunnerUnavailable(
                f"Docker was not found (looked for '{binary}'). Install Docker to run plugins, or "
                "use the development runner on your own machine (--runner subprocess)."
            )
        name = f"devpilot-plugin-{uuid.uuid4().hex[:16]}"
        argv = self.command(plugin, limits, name)
        popen = subprocess.Popen(
            argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            bufsize=0, start_new_session=os.name == "posix",
        )

        def stop() -> None:
            subprocess.run([binary, "kill", name], capture_output=True, timeout=15, check=False)

        return ProcessHandle(popen, stop=stop)


def _mount_path(path: str) -> str:
    """`--mount` options are comma separated, so a comma or newline in a path could add options."""
    if "," in path or "\n" in path or "\r" in path or '"' in path:
        raise RunnerRefused(
            f"The path '{path}' contains a character that is not allowed in a mount path"
        )
    return path
