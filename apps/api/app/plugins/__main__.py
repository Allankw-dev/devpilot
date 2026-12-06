"""`python -m app.plugins validate <folder>`: check a plugin before you share it."""

import argparse
import sys
from pathlib import Path

from app.plugins.loader import load_plugin, validate_plugin
from app.plugins.versions import HOST_VERSION, is_compatible


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.plugins")
    sub = parser.add_subparsers(dest="command", required=True)
    check = sub.add_parser("validate", help="check a plugin folder")
    check.add_argument("folder", type=Path)
    args = parser.parse_args(argv)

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


if __name__ == "__main__":
    sys.exit(main())
