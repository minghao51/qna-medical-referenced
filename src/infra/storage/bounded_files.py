"""Confined, size-capped file reads shared by bounded artifact readers.

A reader resolves the requested path and verifies it stays under an explicit
root before opening it, reads at most ``max_bytes + 1`` bytes, and returns a
small result value instead of raising so each caller keeps its own mapping
from ``problem`` to its domain outcome.
"""

from __future__ import annotations

import hashlib
import os
import stat
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

BoundedProblem = Literal["missing", "outside_root", "too_large"]


@dataclass(frozen=True)
class BoundedRead:
    """Result of one confined, size-capped read."""

    data: bytes | None
    problem: BoundedProblem | None


def _open_confined_regular_file(resolved: Path, root_resolved: Path) -> int | None:
    """Open ``resolved`` via directory descriptors without following symlinks."""
    try:
        relative = resolved.relative_to(root_resolved)
    except ValueError:
        return None
    parts = relative.parts
    if not parts:
        return None

    directory_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    dir_fd: int | None = None
    file_fd: int | None = None
    try:
        anchor = Path(root_resolved.anchor or os.sep)
        dir_fd = os.open(anchor, directory_flags)
        for part in root_resolved.relative_to(anchor).parts:
            next_fd = os.open(part, directory_flags, dir_fd=dir_fd)
            old_fd = dir_fd
            dir_fd = next_fd
            os.close(old_fd)
        for part in parts[:-1]:
            next_fd = os.open(part, directory_flags, dir_fd=dir_fd)
            old_fd = dir_fd
            dir_fd = next_fd
            os.close(old_fd)
        file_fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW, dir_fd=dir_fd)
    except OSError:
        if file_fd is not None:
            try:
                os.close(file_fd)
            except OSError:
                pass
            file_fd = None
        return None
    finally:
        if dir_fd is not None:
            try:
                os.close(dir_fd)
            except OSError:
                pass
    if file_fd is None:
        return None
    try:
        if not stat.S_ISREG(os.fstat(file_fd).st_mode):
            os.close(file_fd)
            return None
    except OSError:
        try:
            os.close(file_fd)
        except OSError:
            pass
        return None
    return file_fd


def _read_at_most(fd: int, limit: int) -> bytes:
    chunks = bytearray()
    while len(chunks) < limit:
        chunk = os.read(fd, limit - len(chunks))
        if not chunk:
            break
        chunks.extend(chunk)
    return bytes(chunks)


def read_confined_bytes(path: Path, *, root: Path, max_bytes: int) -> BoundedRead:
    """Read ``path`` only when it resolves inside ``root`` and fits ``max_bytes``."""
    try:
        resolved = path.resolve()
        root_resolved = root.resolve()
    except (OSError, RuntimeError):
        return BoundedRead(data=None, problem="missing")
    if not resolved.is_relative_to(root_resolved):
        return BoundedRead(data=None, problem="outside_root")
    try:
        fd = _open_confined_regular_file(resolved, root_resolved)
    except (OSError, ValueError):
        return BoundedRead(data=None, problem="missing")
    if fd is None:
        return BoundedRead(data=None, problem="missing")
    try:
        data = _read_at_most(fd, max_bytes + 1)
    except OSError:
        return BoundedRead(data=None, problem="missing")
    finally:
        try:
            os.close(fd)
        except OSError:
            pass
    if len(data) > max_bytes:
        return BoundedRead(data=None, problem="too_large")
    return BoundedRead(data=data, problem=None)


def sha256_hex(data: bytes) -> str:
    """Return the lowercase hex SHA-256 digest of ``data``."""
    return hashlib.sha256(data).hexdigest()
