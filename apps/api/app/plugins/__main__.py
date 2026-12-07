"""`python -m app.plugins validate <folder>`: check a plugin before you share it."""

import argparse
import json
import sys
from pathlib import Path

from app.plugins.host.client import PluginClient
from app.plugins.host.errors import (
    PluginToolError,
    PluginViolation,
    RunnerRefused,
    RunnerUnavailable,
)
from app.plugins.host.limits import Limits
from app.plugins.host.runners import DockerConfig, DockerRunner, Runner, SubprocessRunner
from app.plugins.loader import load_plugin, validate_plugin
from app.plugins.versions import HOST_VERSION, is_compatible


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.plugins")
    sub = parser.add_subparsers(dest="command", required=True)
    check = sub.add_parser("validate", help="check a plugin folder")
    check.add_argument("folder", type=Path)
    run = sub.add_parser("run", help="run one tool of a plugin and print its result")
    run.add_argument("folder", type=Path)
    run.add_argument("--tool", required=True, help="the id of a tool the plugin declares")
    run.add_argument(
        "--input", default="{}",
        help="the tool's input, as JSON; use - to read it from standard input",
    )
    run.add_argument(
        "--runner", choices=["docker", "subprocess"], default="docker",
        help="docker: a locked-down container (default). subprocess: local development only",
    )
    run.add_argument("--docker", default="docker", help="the docker program to use")
    args = parser.parse_args(argv)
    if args.command == "run":
        return _run(args)

    problems = validate_plugin(args.folder)
    if problems:
        print(f"PROBLEMS in {args.folder}:")
        for problem in problems:
            print(f"  - {problem}")
        return 1

    plugin = load_plugin(args.folder)
    manifest = plugin.manifest
    kinds = ", ".join(f"{e.type}: {e.id}" for e in manifest.extensions)
    print(f"OK  {manifest.id} {manifest.version}  ({kinds})")
    if manifest.permissions:
        print("Permissions it asks for:")
        for info in manifest.permission_summary():
            approval = ", each use needs approval" if info.requires_approval else ""
            print(f"  - {info.name} [{info.risk}{approval}]: {info.description}")
    else:
        print("Permissions it asks for: none")
    if not is_compatible(manifest):
        print(
            f"Note: it says it works with DevPilot {manifest.compatibility.devpilot}, "
            f"and this is {HOST_VERSION}."
        )
    return 0


def _run(args: argparse.Namespace) -> int:
    problems = validate_plugin(args.folder)
    if problems:
        print(f"PROBLEMS in {args.folder}:", file=sys.stderr)
        for problem in problems:
            print(f"  - {problem}", file=sys.stderr)
        return 1
    raw = sys.stdin.read() if args.input == "-" else args.input
    try:
        tool_input = json.loads(raw)
    except ValueError:
        print("--input must be valid JSON", file=sys.stderr)
        return 1
    if not isinstance(tool_input, dict):
        print("--input must be a JSON object", file=sys.stderr)
        return 1

    runner: Runner
    if args.runner == "subprocess":
        print(
            "WARNING: the subprocess runner is for local development only. It is NOT a security "
            "boundary: the plugin runs as you.",
            file=sys.stderr,
        )
        runner = SubprocessRunner()
    else:
        runner = DockerRunner(DockerConfig(docker_binary=args.docker))

    try:
        with PluginClient(load_plugin(args.folder), runner, Limits()) as plugin:
            result = plugin.call_tool(args.tool, tool_input)
    except (RunnerUnavailable, RunnerRefused) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except PluginToolError as exc:
        print(f"The plugin reported an error ({exc.code}): {exc}", file=sys.stderr)
        return 1
    except PluginViolation as exc:
        print(f"{exc}", file=sys.stderr)
        if exc.stderr_tail:
            print("What the plugin wrote to its log:", file=sys.stderr)
            print(exc.stderr_tail, file=sys.stderr)
        return 3
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
