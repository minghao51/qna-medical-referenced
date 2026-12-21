"""Bounded L6 JSONL framing: same counts as line iteration, bounded chunks."""

from __future__ import annotations

import json
from pathlib import Path

from src.evals import artifact_service
from src.evals.artifact_service import EvaluationService


class _RecordingHandle:
    """Wrap a text handle and record every readline size and returned length."""

    def __init__(self, handle, sizes: list[int], lengths: list[int]) -> None:
        self._handle = handle
        self._sizes = sizes
        self._lengths = lengths

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        return self._handle.__exit__(*exc_info)

    def readline(self, size: int = -1) -> str:
        self._sizes.append(size)
        line: str = self._handle.readline(size)
        self._lengths.append(len(line))
        return line

    def __iter__(self):
        raise AssertionError("unbounded line iteration must not be used")


def _service(tmp_path: Path) -> tuple[EvaluationService, Path]:
    evals_dir = tmp_path / "evals"
    run_dir = evals_dir / "20260102T000000Z_framing"
    run_dir.mkdir(parents=True)
    (run_dir / "l6_answer_quality.jsonl").write_bytes(b"")
    return (
        EvaluationService(evals_dir=evals_dir, latest_pointer=evals_dir / "latest_run.txt"),
        run_dir,
    )


def _record_reads(monkeypatch, target: Path, sizes: list[int], lengths: list[int]) -> None:
    real_open = Path.open

    def recording_open(self, *args, **kwargs):
        handle = real_open(self, *args, **kwargs)
        if self.resolve() == target.resolve():
            return _RecordingHandle(handle, sizes, lengths)
        return handle

    monkeypatch.setattr(Path, "open", recording_open)


def test_multi_megabyte_unterminated_line_keeps_counts_and_bounded_reads(tmp_path, monkeypatch):
    service, run_dir = _service(tmp_path)
    valid = json.dumps({"id": 1}).encode("utf-8")
    giant = b"x" * (3 * 1024 * 1024)
    l6_path = run_dir / "l6_answer_quality.jsonl"
    l6_path.write_bytes(valid + b"\n" + giant)

    sizes: list[int] = []
    lengths: list[int] = []
    _record_reads(monkeypatch, l6_path, sizes, lengths)

    result = service.load_l6_records(10, run_dir.name)

    assert result["run_dir"] == run_dir.name
    assert result["records"] == [{"id": 1}]
    assert result["total_count"] == 2
    assert result["malformed_count"] == 1
    assert sizes
    assert all(size != -1 for size in sizes)
    assert max(sizes) <= artifact_service._MAX_JSONL_RECORD_CHARS + 1
    assert max(lengths) <= artifact_service._MAX_JSONL_RECORD_CHARS + 1
    assert max(lengths) < len(giant)


def test_whitespace_only_giant_line_stays_blank_and_padded_records_still_parse(
    tmp_path, monkeypatch
):
    service, run_dir = _service(tmp_path)
    valid = json.dumps({"id": 1}).encode("utf-8")
    l6_path = run_dir / "l6_answer_quality.jsonl"
    l6_path.write_bytes(
        b"\n"
        + (b" " * (2 * 1024 * 1024))
        + b"\n"
        + valid
        + b" " * (2 * 1024 * 1024)
        + b"\n"
        + (b" " * (2 * 1024 * 1024))
        + valid
        + b"\n"
    )

    sizes: list[int] = []
    lengths: list[int] = []
    _record_reads(monkeypatch, l6_path, sizes, lengths)

    result = service.load_l6_records(10, run_dir.name)

    assert result["records"] == [{"id": 1}, {"id": 1}]
    assert result["total_count"] == 2
    assert result["malformed_count"] == 0
    assert max(lengths) <= artifact_service._MAX_JSONL_RECORD_CHARS + 1


def test_limit_and_malformed_lines_are_unchanged(tmp_path, monkeypatch):
    service, run_dir = _service(tmp_path)
    l6_path = run_dir / "l6_answer_quality.jsonl"
    l6_path.write_text(
        "\n".join(
            [
                json.dumps({"id": 1}),
                "not-json",
                "",
                json.dumps({"id": 2}),
                json.dumps({"id": 3}),
            ]
        )
        + "\n",
        encoding="utf-8",
    )

    result = service.load_l6_records(2, run_dir.name)

    assert result["records"] == [{"id": 1}, {"id": 2}]
    assert result["total_count"] == 4
    assert result["malformed_count"] == 1
