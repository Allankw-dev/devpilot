"""Spotting text that looks like a credential, so it is never stored or sent to an AI model.

This is a safety net, not a guarantee: it catches well-known token formats, `password = "..."`
style assignments (quoted, or unquoted as in .env files, shell and YAML), bearer tokens and
passwords inside connection URLs. A chunk that matches is skipped entirely.
"""

import re

_PATTERNS = [
    re.compile(r"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),  # AWS access key id
    re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b"),  # GitHub tokens
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{40,}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_\-]{35}\b"),  # Google API key
    re.compile(r"\bsk-ant-[A-Za-z0-9_\-]{20,}"),  # Anthropic
    re.compile(r"\bsk-[A-Za-z0-9]{32,}\b"),  # OpenAI-style
    re.compile(r"\bxox[abprs]-[A-Za-z0-9\-]{10,}"),  # Slack
    re.compile(r"\b[sr]k_live_[A-Za-z0-9]{20,}\b"),  # Stripe live keys
    re.compile(r"\bSG\.[A-Za-z0-9_\-]{16,}\.[A-Za-z0-9_\-]{16,}\b"),  # SendGrid
    re.compile(r"\bnpm_[A-Za-z0-9]{36}\b"),  # npm
    re.compile(r"\bglpat-[A-Za-z0-9_\-]{20,}"),  # GitLab
    re.compile(r"\bhf_[A-Za-z0-9]{30,}\b"),  # Hugging Face
    re.compile(r"\beyJ[A-Za-z0-9_\-]{8,}\.eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}"),  # JWT
    re.compile(r"\bbearer\s+[A-Za-z0-9\-._~+/]{20,}", re.IGNORECASE),
    re.compile(
        r"""(?ix)
        (?:password|passwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|private[_-]?key)
        ["']?\s*[:=]\s*["'][^"'\s]{20,}["']
        """
    ),
    # Unquoted: AWS_SECRET_ACCESS_KEY=..., `DB_PASSWORD: ...` in YAML, ?api_key=... in a URL.
    # The value must hold a letter and a digit and must not be a call or an index (`f(`, `x[`),
    # so `token = tokens_by_user_2024[user]` and `MAX_TOKENS=4096` stay ordinary code. The
    # possessive `{16,}+` stops the value from shrinking to dodge that check.
    re.compile(
        r"""(?ix)
        \b[a-z0-9_]*
        (?:password|passwd|secret|token|api_?key|access_?key|private_?key)
        [a-z0-9_]*\s*[:=]\s*
        (?=[a-z0-9/+_.=~\-]*[a-z])(?=[a-z0-9/+_.=~\-]*[0-9])
        [a-z0-9/+_.=~\-]{16,}+(?![(\[])
        """
    ),
]

# scheme://user:password@host. Checked by a function, so obvious placeholders can be let through.
_URL_CREDENTIALS = re.compile(r"\b[a-z][a-z0-9+.\-]*://([^/\s:@'\"]+):([^/\s@'\"]+)@", re.I)
_PLACEHOLDER_PASSWORDS = frozenset(
    {"password", "passwd", "pass", "secret", "changeme", "example", "postgres", "root"}
)


def _url_has_password(text: str) -> bool:
    for match in _URL_CREDENTIALS.finditer(text):
        user, password = match.group(1), match.group(2)
        if (
            len(password) >= 6
            and password != user
            and password.lower() not in _PLACEHOLDER_PASSWORDS
            and password[0] not in "$<{*%"
        ):
            return True
    return False


def contains_secret(text: str) -> bool:
    return any(p.search(text) for p in _PATTERNS) or _url_has_password(text)
