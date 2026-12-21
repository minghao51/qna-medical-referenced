"""Confined, size-capped file reads shared by bounded artifact readers."""

from __future__ import annotations

import hashlib

from src.infra.storage.bounded_files import BoundedRead, read_confined_bytes, sha256_hex


def test_reads_bytes_inside_root_and_hashes_them(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    path = root / "source.bin"
    path.write_bytes(b"bounded bytes")

    result = read_confined_bytes(path, root=root, max_bytes=64)

    assert result == BoundedRead(data=b"bounded bytes", problem=None)
    assert result.data is not None
    assert sha256_hex(result.data) == hashlib.sha256(b"bounded bytes").hexdigest()


def test_exact_size_cap_is_allowed_and_one_byte_more_is_too_large(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    path = root / "source.bin"
    path.write_bytes(b"x" * 11)

    assert read_confined_bytes(path, root=root, max_bytes=10) == BoundedRead(
        data=None, problem="too_large"
    )
    assert read_confined_bytes(path, root=root, max_bytes=11) == BoundedRead(
        data=b"x" * 11, problem=None
    )


def test_missing_file_missing_root_and_directory_report_missing(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    nested = root / "directory"
    nested.mkdir()

    assert read_confined_bytes(root / "absent.bin", root=root, max_bytes=10) == BoundedRead(
        data=None, problem="missing"
    )
    assert read_confined_bytes(nested, root=root, max_bytes=10) == BoundedRead(
        data=None, problem="missing"
    )
    missing_root = tmp_path / "missing-root"
    assert read_confined_bytes(missing_root / "a.bin", root=missing_root, max_bytes=10) == (
        BoundedRead(data=None, problem="missing")
    )


def test_paths_outside_root_report_outside_root(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    outside = tmp_path / "outside.bin"
    outside.write_bytes(b"secret")
    link = root / "link.bin"
    link.symlink_to(outside)

    assert read_confined_bytes(link, root=root, max_bytes=10) == BoundedRead(
        data=None, problem="outside_root"
    )
    assert read_confined_bytes(root / ".." / "outside.bin", root=root, max_bytes=10) == (
        BoundedRead(data=None, problem="outside_root")
    )
