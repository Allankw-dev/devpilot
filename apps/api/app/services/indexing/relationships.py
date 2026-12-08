"""Reading import statements out of source files.

This is the first half of the dependency graph: for one file, what does it import? (The second
half, deciding which file each import points at, is `graph.py`.)

Rules:

- Nothing is executed. Python is parsed with `ast.parse` (parsing runs no code) and JavaScript and
  TypeScript are scanned with a small tokenizer and regular expressions that never backtrack across
  the whole file.
- Only the text of the import is kept (`app.db.models`, `./api`), never the code around it, so
  nothing here can leak a secret that sits in a chunk.
- Best effort. A file that does not parse gives no imports, never an error: one broken file must
  not fail an index run. Dynamic imports built from variables are invisible, and so is every
  language not listed in `SUPPORTED_LANGUAGES`.
"""

import ast
import re
from dataclasses import dataclass

RELATIONS_VERSION = 1  # bump to make every file's imports be read again (no embedding is redone)

SUPPORTED_LANGUAGES = frozenset({"python", "javascript", "typescript"})
MAX_IMPORTS_PER_FILE = 500
MAX_SPEC_CHARS = 300
MAX_NAMES_CHARS = 500


@dataclass(frozen=True)
class RawImport:
    spec: str  # python: "app.db" or ".utils" (dots mean relative); js: "./api", "react", "@/lib/x"
    line: int  # 1-based
    names: tuple[str, ...] = ()  # python only: the `a`, `b` of `from x import a, b`


def extract_imports(text: str, language: str | None) -> list[RawImport]:
    """Every import in the file, in order of appearance. Empty for an unsupported language."""
    if language == "python":
        found = _python_imports(text)
    elif language in ("javascript", "typescript"):
        found = _js_imports(text)
    else:
        return []
    return found[:MAX_IMPORTS_PER_FILE]


def names_column(names: tuple[str, ...]) -> str | None:
    """The `names` column value: comma separated, cut to fit (a cut name is simply not tried)."""
    if not names:
        return None
    joined = ",".join(names)
    if len(joined) <= MAX_NAMES_CHARS:
        return joined
    cut = joined[:MAX_NAMES_CHARS]
    return cut.rsplit(",", 1)[0] if "," in cut else None


# ---------- Python ----------


def _python_imports(text: str) -> list[RawImport]:
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return []
    found: list[RawImport] = []
    for node in ast.walk(tree):  # walks into functions and try blocks: lazy imports count
        if isinstance(node, ast.Import):
            for alias in node.names:
                if 0 < len(alias.name) <= MAX_SPEC_CHARS:
                    found.append(RawImport(alias.name, node.lineno))
        elif isinstance(node, ast.ImportFrom):
            module = "." * node.level + (node.module or "")
            if not module or len(module) > MAX_SPEC_CHARS:
                continue
            names = tuple(a.name for a in node.names if a.name != "*")
            found.append(RawImport(module, node.lineno, names))
    found.sort(key=lambda i: i.line)
    return found


# ---------- JavaScript and TypeScript ----------

# `import x from "a"`, `import "a"`, `export * from "a"`, `export { x } from "a"`. The part before
# the string cannot contain a quote or a semicolon, so a match never reaches into the next
# statement, and it is capped, so a hostile file full of `export` keywords cannot make the scan
# quadratic.
_JS_STATIC = re.compile(
    r"""\b(?:import|export)\b(?:[^'"`;]{0,2000}?\bfrom\b)?\s*(['"])([^'"\n]{1,300})\1"""
)
_JS_CALL = re.compile(r"""\b(?:require|import)\s*\(\s*(['"])([^'"\n]{1,300})\1\s*\)""")


def _js_imports(text: str) -> list[RawImport]:
    code = _blank_comments(text)
    found: dict[tuple[int, str], RawImport] = {}
    for pattern in (_JS_STATIC, _JS_CALL):
        for m in pattern.finditer(code):
            spec = m.group(2).strip()
            if not spec:
                continue
            line = code.count("\n", 0, m.start()) + 1
            found.setdefault((line, spec), RawImport(spec, line))
    return sorted(found.values(), key=lambda i: i.line)


def _blank_comments(text: str) -> str:
    """The text with comments replaced by spaces (newlines kept, so line numbers still match).
    Strings are left alone, so `"http://x"` is not mistaken for a comment."""
    out: list[str] = []
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        two = text[i : i + 2]
        if two == "//":
            j = text.find("\n", i)
            j = n if j == -1 else j
            out.append(" " * (j - i))
            i = j
        elif two == "/*":
            j = text.find("*/", i + 2)
            j = n if j == -1 else j + 2
            out.append("".join("\n" if ch == "\n" else " " for ch in text[i:j]))
            i = j
        elif c in "'\"`":
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == "\\" else 1
                if c != "`" and j < n and text[j] == "\n":
                    break  # an unterminated quote ends at the line: do not swallow the file
            j = min(j + 1, n)
            out.append(text[i:j])
            i = j
        else:
            out.append(c)
            i += 1
    return "".join(out)
