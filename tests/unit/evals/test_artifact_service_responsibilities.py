"""Artifact service responsibilities: typed errors, reader, projections, stage loader."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from src.core.exceptions import (
    AppError,
    ArtifactNotFoundError,
    InvalidArtifactSelectionError,
    MalformedArtifactError,
)
from src.evals import artifact_ablation, artifact_history, artifact_reader
from src.evals.artifact_service import EvaluationService, InvalidRunDirectoryError


def _write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


def _run(
    evals_dir: Path,
    name: str,
    *,
    summary=None,
    retrieval=None,
    manifest=None,
    step_metrics=None,
    l6_lines=None,
) -> Path:
    run_dir = evals_dir / name
    run_dir.mkdir(parents=True)
    if summary is not None:
        _write_json(run_dir / "summary.json", summary)
    if retrieval is not None:
        _write_json(run_dir / "retrieval_metrics.json", retrieval)
    if manifest is not None:
        _write_json(run_dir / "manifest.json", manifest)
    if step_metrics is not None:
        _write_json(run_dir / "step_metrics.json", step_metrics)
    if l6_lines is not None:
        (run_dir / "l6_answer_quality.jsonl").write_text(
            "\n".join(l6_lines) + "\n", encoding="utf-8"
        )
    return run_dir


def test_typed_artifact_errors_derive_from_app_error_and_legacy_exceptions():
    not_found = ArtifactNotFoundError("missing artifact")
    invalid = InvalidArtifactSelectionError("invalid selection")
    malformed = MalformedArtifactError("malformed artifact")

    assert isinstance(not_found, AppError)
    assert isinstance(not_found, FileNotFoundError)
    assert str(not_found) == "missing artifact"
    assert not_found.status_code == 404

    assert isinstance(invalid, AppError)
    assert isinstance(invalid, ValueError)
    assert str(invalid) == "invalid selection"
    assert invalid.status_code == 400

    assert isinstance(malformed, AppError)
    assert isinstance(malformed, ValueError)
    assert str(malformed) == "malformed artifact"
    assert malformed.status_code == 500

    assert issubclass(InvalidRunDirectoryError, InvalidArtifactSelectionError)
    assert issubclass(InvalidRunDirectoryError, ValueError)
    assert issubclass(InvalidRunDirectoryError, AppError)


def test_catalog_exceptions_are_typed_app_errors_with_legacy_attributes():
    from src.evals import research_catalog

    assert issubclass(research_catalog.CatalogError, AppError)
    assert issubclass(research_catalog.CatalogNotFoundError, AppError)
    assert issubclass(research_catalog.CatalogNotFoundError, ArtifactNotFoundError)
    unavailable = research_catalog.CatalogUnavailableError("file_missing", "missing")
    assert isinstance(unavailable, AppError)
    assert unavailable.reason == "file_missing"
    assert unavailable.availability == "missing"
    changed = research_catalog.CatalogRevisionChangedError("a" * 64)
    assert isinstance(changed, AppError)
    assert changed.current_revision_sha256 == "a" * 64


def test_service_raises_typed_errors_that_legacy_except_clauses_still_catch(tmp_path):
    evals_dir = tmp_path / "evals"
    evals_dir.mkdir()
    service = EvaluationService(evals_dir, evals_dir / "latest_run.txt")

    with pytest.raises(ArtifactNotFoundError):
        service.load_latest_evaluation()
    with pytest.raises(FileNotFoundError):
        service.load_latest_evaluation()
    with pytest.raises(InvalidRunDirectoryError):
        service.resolve_run_dir("../escape")
    with pytest.raises(InvalidArtifactSelectionError):
        service.resolve_run_dir("../escape")

    run_dir = _run(
        evals_dir,
        "20260102T000000Z_bad",
        summary={"status": "ok"},
        retrieval={"query_count": 1},
        step_metrics={"l3": "not-a-dict"},
    )
    with pytest.raises(MalformedArtifactError):
        service.load_step_metrics("l3", run_dir.name)
    with pytest.raises(ValueError):
        service.load_step_metrics("l3", run_dir.name)


def test_run_artifact_reader_owns_run_resolution_and_reads(tmp_path):
    evals_dir = tmp_path / "evals"
    evals_dir.mkdir()
    run_dir = _run(
        evals_dir,
        "20260102T000000Z_run",
        summary={"status": "ok", "duration_s": 2},
        retrieval={"query_count": 3},
        manifest={"config": {"experiment_config": {"metadata": {"name": "run"}}}},
    )
    (evals_dir / "latest_run.txt").write_text(str(run_dir), encoding="utf-8")
    reader = artifact_reader.RunArtifactReader(evals_dir, evals_dir / "latest_run.txt")

    assert reader.list_run_dirs() == [run_dir]
    assert reader.get_latest_run_dir() == run_dir
    assert reader.resolve_run_dir(run_dir.name) == run_dir.resolve()
    assert reader.read_summary(run_dir) == {"status": "ok", "duration_s": 2}
    assert reader.read_retrieval_metrics(run_dir) == {"query_count": 3}
    assert reader.is_valid_local_run(run_dir) is True
    with pytest.raises(ArtifactNotFoundError):
        reader.resolve_run_dir("20260103T000000Z_missing")
    with pytest.raises(InvalidRunDirectoryError):
        reader.resolve_run_dir("../outside")


def test_history_projection_uses_one_comparison_policy(tmp_path):
    assert artifact_history.comparison_policy() == {
        "comparable": False,
        "aggregates": {
            "avg_hit_rate": None,
            "avg_mrr": None,
            "avg_latency_p50": None,
            "avg_duration": None,
        },
    }
    evals_dir = tmp_path / "evals"
    evals_dir.mkdir()
    run_dir = _run(
        evals_dir,
        "20260102T000000Z_run",
        summary={"status": "ok", "duration_s": 2, "failed_thresholds_count": 0},
        retrieval={"query_count": 1, "hit_rate_at_k": 0.5},
        manifest={"artifact_contract_version": 1},
    )
    service = EvaluationService(evals_dir, evals_dir / "latest_run.txt")
    runs = service.local_history_runs(10)
    assert runs[0]["comparable"] is False
    assert service.aggregate_history_summary(runs)["avg_hit_rate"] is None
    assert service.load_run_payload(run_dir)["comparable"] is False


def test_ablation_projection_is_pure_over_runs():
    runs = [
        {"variant": "baseline", "ndcg_at_k": 0.5, "run_dir": "b"},
        {"variant": "pdf_pymupdf", "ndcg_at_k": 0.6, "run_dir": "p"},
    ]
    projected = artifact_ablation.project_full_ablation(runs)
    assert [run["variant"] for run in projected["runs"]] == ["pdf_pymupdf", "baseline"]
    assert projected["runs"][0]["delta_ndcg"] == 0.1
    assert projected["dimensions"]["pdf_extraction"] == projected["runs"]
    assert projected["optimal_variant"] == "pdf_pymupdf"
    assert projected["baseline_variant"] == "baseline"
    assert projected["total_variants"] == 2
    assert artifact_ablation.normalize_ablation_payload({"rrf_hybrid": {"mrr": 0.5}}) == {
        "ablation_runs": [
            {
                "strategy": "rrf_hybrid",
                "hit_rate_at_k": 0,
                "mrr": 0.5,
                "ndcg_at_k": 0,
                "latency_p50_ms": None,
                "is_baseline": True,
            }
        ]
    }


def test_shared_step_stage_loader_preserves_records_and_metrics_differences(tmp_path):
    evals_dir = tmp_path / "evals"
    evals_dir.mkdir()
    run_dir = _run(
        evals_dir,
        "20260102T000000Z_run",
        summary={"status": "ok"},
        retrieval={"query_count": 1},
        step_metrics={"l3": {"timing_ms": 10, "records": [{"id": "r1"}, {"id": "r2"}]}},
    )
    service = EvaluationService(evals_dir, evals_dir / "latest_run.txt")

    records = service.load_step_records("l3", 1, run_dir.name)
    assert records == {
        "stage": "l3",
        "run_dir": run_dir.name,
        "records": [{"id": "r1"}],
        "total_count": 2,
    }
    missing_stage_records = service.load_step_records("l4", 10, run_dir.name)
    assert missing_stage_records == {
        "stage": "l4",
        "run_dir": run_dir.name,
        "records": [],
        "total_count": 0,
    }
    metrics = service.load_step_metrics("l3", run_dir.name)
    assert metrics == {
        "timing_ms": 10,
        "records": [{"id": "r1"}, {"id": "r2"}],
        "run_dir": run_dir.name,
    }
    with pytest.raises(ArtifactNotFoundError):
        service.load_step_metrics("l4", run_dir.name)
    with pytest.raises(ArtifactNotFoundError):
        service.load_step_records("l3", 10, "20260103T000000Z_missing")
