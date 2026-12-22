"""Descriptor-based confined open rejects symlink swaps after resolution."""

from __future__ import annotations

from pathlib import Path

from src.infra.storage.bounded_files import BoundedRead, read_confined_bytes


def test_symlink_resolving_inside_root_is_still_allowed(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    target = root / "target.bin"
    target.write_bytes(b"inside")
    link = root / "link.bin"
    link.symlink_to(target)

    result = read_confined_bytes(link, root=root, max_bytes=64)

    assert result == BoundedRead(data=b"inside", problem=None)


def test_final_component_symlink_at_resolved_path_is_rejected(monkeypatch, tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    target = root / "target.bin"
    target.write_bytes(b"payload")
    swapped = root / "swapped.bin"
    swapped.symlink_to(target)
    requested = root / "requested.bin"

    # Simulate a race where the path resolves to a safe location, then the
    # final component is replaced by a symlink before the open.
    original_resolve = Path.resolve

    def fake_resolve(self, *args, **kwargs):
        if self == requested:
            return swapped
        return original_resolve(self, *args, **kwargs)

    monkeypatch.setattr(Path, "resolve", fake_resolve)

    result = read_confined_bytes(requested, root=root, max_bytes=64)

    assert result == BoundedRead(data=None, problem="missing")


def test_resolved_root_ancestor_symlink_is_rejected(monkeypatch, tmp_path):
    real_root = tmp_path / "real_root"
    real_root.mkdir()
    (real_root / "data.bin").write_bytes(b"payload")
    alias = tmp_path / "alias"
    alias.symlink_to(real_root)
    requested = tmp_path / "requested.bin"
    root = tmp_path / "root"

    original_resolve = Path.resolve

    def fake_resolve(self, *args, **kwargs):
        if self == requested:
            return alias / "data.bin"
        if self == root:
            return alias
        return original_resolve(self, *args, **kwargs)

    monkeypatch.setattr(Path, "resolve", fake_resolve)

    result = read_confined_bytes(requested, root=root, max_bytes=64)

    assert result == BoundedRead(data=None, problem="missing")


def test_intermediate_component_symlink_at_resolved_path_is_rejected(monkeypatch, tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    real_dir = root / "real"
    real_dir.mkdir()
    (real_dir / "data.bin").write_bytes(b"payload")
    swapped_dir = root / "swapped"
    swapped_dir.symlink_to(real_dir)
    requested = root / "requested.bin"

    original_resolve = Path.resolve

    def fake_resolve(self, *args, **kwargs):
        if self == requested:
            return swapped_dir / "data.bin"
        return original_resolve(self, *args, **kwargs)

    monkeypatch.setattr(Path, "resolve", fake_resolve)

    result = read_confined_bytes(requested, root=root, max_bytes=64)

    assert result == BoundedRead(data=None, problem="missing")
