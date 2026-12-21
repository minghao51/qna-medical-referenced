#!/usr/bin/env python3
"""Create the demo deployment env file with generated secrets.

Run from the repository root:

    uv run python scripts/prepare_demo_env.py --origin https://lab.example.com

Writes `.env.demo` (mode 600) from `.env.demo.example` and fills the session
secret, operator API key and its bcrypt-hashed API key record. It never prints
the generated secrets and refuses to overwrite an existing file without
``--force``. Tunnel and provider credentials remain for the operator to fill in.
"""

from __future__ import annotations

import argparse
import contextlib
import ipaddress
import json
import os
import re
import secrets
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

REPO_ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = REPO_ROOT / ".env.demo.example"

_KEYS = (
    "DEMO_ORIGIN",
    "APP__API__SESSION_SIGNING_SECRET",
    "OPERATOR_API_KEY",
    "APP__API__API_KEYS_JSON",
)

_SECRET_FILE_MODE = 0o600
_HOSTNAME_LABEL_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")


def _is_valid_hostname(hostname: str) -> bool:
    try:
        ipaddress.ip_address(hostname)
    except ValueError:
        pass
    else:
        return True
    try:
        ascii_host = hostname.encode("idna").decode("ascii")
    except UnicodeError:
        return False
    if not ascii_host or len(ascii_host) > 253:
        return False
    if ascii_host.startswith(".") or ascii_host.endswith("."):
        return False
    return all(_HOSTNAME_LABEL_RE.fullmatch(label) for label in ascii_host.split("."))


def validate_demo_origin(value: str) -> str:
    """Validate the Cloudflare Access origin and return its normal form.

    Accepts an https URL with a host and optional valid port, no credentials,
    and no path, query or fragment. A trailing slash is stripped, matching the
    previous script behaviour.
    """
    origin = value.strip().rstrip("/")
    if not origin:
        raise ValueError("--origin must be a full https URL")
    if any(ch.isspace() for ch in origin):
        raise ValueError("--origin must not contain whitespace")
    try:
        parsed = urlsplit(origin)
    except ValueError as exc:
        raise ValueError("--origin is not a valid URL") from exc
    if parsed.scheme != "https":
        raise ValueError("--origin must be a full https URL")
    if not parsed.netloc:
        raise ValueError("--origin must include a hostname")
    if parsed.username is not None or parsed.password is not None or "@" in parsed.netloc:
        raise ValueError("--origin must not include credentials")
    if parsed.path or parsed.query or parsed.fragment:
        raise ValueError("--origin must be a host only, with no path, query or fragment")
    if parsed.netloc.endswith(":"):
        raise ValueError("--origin has an invalid port")
    try:
        hostname = parsed.hostname
        port = parsed.port
    except ValueError as exc:
        raise ValueError("--origin has an invalid hostname or port") from exc
    if not hostname:
        raise ValueError("--origin must include a hostname")
    if port is not None and port < 1:
        raise ValueError("--origin has an invalid port")
    if not _is_valid_hostname(hostname):
        raise ValueError("--origin has an invalid hostname")
    return origin


def render_demo_env(template: str, values: dict[str, str]) -> str:
    lines: list[str] = []
    seen: set[str] = set()
    for line in template.splitlines():
        stripped = line.lstrip()
        if stripped and not stripped.startswith("#") and "=" in line:
            key = line.split("=", 1)[0].strip()
            if key in values:
                lines.append(f"{key}={values[key]}")
                seen.add(key)
                continue
        lines.append(line)
    missing = set(values) - seen
    if missing:
        raise SystemExit(f"Template is missing required keys: {sorted(missing)}")
    return "\n".join(lines) + "\n"


def _write_open_secret_fd(fd: int, content: str) -> None:
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        os.fchmod(handle.fileno(), _SECRET_FILE_MODE)
        handle.write(content)
        handle.flush()


def _replace_secret_file(target: Path, content: str) -> None:
    fd, tmp_name = tempfile.mkstemp(
        dir=target.parent,
        prefix=f".{target.name}.",
        suffix=".tmp",
    )
    try:
        _write_open_secret_fd(fd, content)
        os.replace(tmp_name, target)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp_name)
        raise


def write_secret_file(
    path: str | os.PathLike[str],
    content: str,
    *,
    overwrite: bool = False,
) -> None:
    """Write a secret file with mode 0600 without following symlinks.

    Creates the file exclusively unless ``overwrite`` is true; overwriting
    writes a 0600 temporary file in the same directory and replaces the target
    atomically.
    """
    target = Path(path)
    if target.is_symlink():
        raise ValueError(f"Refusing to write secret file to symlink: {target}")
    if overwrite:
        _replace_secret_file(target, content)
        return
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(target, flags, _SECRET_FILE_MODE)
    try:
        _write_open_secret_fd(fd, content)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(target)
        raise


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--origin",
        required=True,
        help="Cloudflare Access hostname, e.g. https://lab.example.com (no trailing slash)",
    )
    parser.add_argument(
        "--target",
        default=".env.demo",
        help="Output path (default: .env.demo in the current directory)",
    )
    parser.add_argument("--force", action="store_true", help="Overwrite an existing target")
    args = parser.parse_args()

    try:
        origin = validate_demo_origin(args.origin)
    except ValueError as exc:
        parser.error(str(exc))

    target = Path(args.target)
    if target.is_symlink():
        raise SystemExit(f"Refusing to write secret file to symlink: {target}")
    if target.exists() and not args.force:
        raise SystemExit(f"{target} already exists; pass --force to overwrite")
    if not TEMPLATE.exists():
        raise SystemExit(f"Missing template: {TEMPLATE}")

    # Import lazily so --help and validation do not construct application settings.
    sys.path.insert(0, str(REPO_ROOT))
    from src.app.security import generate_api_key_record

    operator_key = secrets.token_hex(32)
    session_secret = secrets.token_hex(32)
    record = generate_api_key_record(
        "ingress",
        operator_key,
        owner="gateway",
        role="operator",
    )

    content = render_demo_env(
        TEMPLATE.read_text(encoding="utf-8"),
        {
            "DEMO_ORIGIN": origin,
            "APP__API__SESSION_SIGNING_SECRET": session_secret,
            "OPERATOR_API_KEY": operator_key,
            "APP__API__API_KEYS_JSON": json.dumps([record], separators=(",", ":")),
        },
    )
    try:
        write_secret_file(target, content, overwrite=args.force)
    except FileExistsError:
        raise SystemExit(f"{target} already exists; pass --force to overwrite") from None
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
    print(f"Wrote {target} (mode 600).")
    print("Fill CLOUDFLARE_TUNNEL_TOKEN and provider keys; do not commit this file.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
