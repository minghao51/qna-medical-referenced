"""Confined, size-capped file reads shared by bounded artifact readers.

A reader resolves the requested path and verifies it stays under an explicit
root before opening it, reads at most ``max_bytes + 1`` bytes, and returns a
small result value instead of raising so each caller keeps its own mapping
from ``problem`` to its domain outcome.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

BoundedProblem = Literal["missing", "outside_root", "too_large"]


@dataclass(frozen=True)
class BoundedRead:
    """Result of one confined, size-capped read."""

    data: bytes | None
    problem: BoundedProblem | None


def read_confined_bytes(path: Path, *, root: Path, max_bytes: int) -> BoundedRead:
    """Read ``path`` only when it resolves inside ``root`` and fits ``max_bytes``."""
    try:
        resolved = path.resolve()
        root_resolved = root.resolve()
    except (OSError, RuntimeError):
        return BoundedRead(data=None, problem="missing")
    if not resolved.is_relative_to(root_resolved):
        return BoundedRead(data=None, problem="outside_root")
    if not resolved.is_file():
        return BoundedRead(data=None, problem="missing")
    try:
        with resolved.open("rb") as handle:
            data = handle.read(max_bytes + 1)
    except OSError:
        return BoundedRead(data=None, problem="missing")
    if len(data) > max_bytes:
        return BoundedRead(data=None, problem="too_large")
    return BoundedRead(data=data, problem=None)


def sha256_hex(data: bytes) -> str:
    """Return the lowercase hex SHA-256 digest of ``data``."""
    return hashlib.sha256(data).hexdigest()
