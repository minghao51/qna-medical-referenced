"""Explicit route tests for run-scoped evaluation handlers and full ablation."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from starlette.requests import Request

from src.app.routes import evaluation

LATEST = "20260102T000000Z_latest"
OLDER = "20260101T000000Z_older"
MANIFEST_ONLY = "20251231T000000Z_manifest_only"
MISSING = "20260109T000000Z_missing"
INVALID = "bad run"


def _auth_request() -> Request:
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/evaluation/latest",
        "headers": [],
        "app": FastAPI(),
    }
    request = Request(scope)
    request.state.auth = object()
    return request


def _write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def _write_run(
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
    run_dir.mkdir()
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
            "\n".join(l6_lines) + "\n",
            encoding="utf-8",
        )
    return run_dir


@pytest.fixture
def scoped_eval(tmp_path, monkeypatch):
    evals_dir = tmp_path / "evals"
    evals_dir.mkdir()
    latest = _write_run(
        evals_dir,
        LATEST,
        summary={"status": "ok", "duration_s": 12.5, "failed_thresholds_count": 0},
        retrieval={"query_count": 2, "hit_rate_at_k": 0.8},
        manifest={"experiment": {"index_config_hash": "idx-latest"}},
        step_metrics={"l3": {"timing_ms": 12, "records": [{"id": "latest-r1"}]}},
        l6_lines=[
            json.dumps({"query_id": "q1"}),
            "not-json",
            json.dumps({"query_id": "q2"}),
        ],
    )
    older = _write_run(
        evals_dir,
        OLDER,
        summary={"status": "failed", "duration_s": 8, "failed_thresholds_count": 1},
        retrieval={"query_count": 1, "hit_rate_at_k": 0.5},
        manifest={"experiment": {"index_config_hash": "idx-older"}},
        step_metrics={"l3": {"timing_ms": 20, "records": [{"id": "older-r1"}]}},
        l6_lines=[json.dumps({"query_id": "old-1"})],
    )
    manifest_only = _write_run(
        evals_dir,
        MANIFEST_ONLY,
        manifest={"config": {}},
    )
    (evals_dir / "latest_run.txt").write_text(str(latest), encoding="utf-8")
    monkeypatch.setattr(evaluation, "EVALS_DIR", evals_dir)
    monkeypatch.setattr(evaluation, "LATEST_POINTER", evals_dir / "latest_run.txt")
    return SimpleNamespace(
        evals_dir=evals_dir,
        latest=latest,
        older=older,
        manifest_only=manifest_only,
    )


def test_evaluation_run_route_latest_explicit_missing_invalid(scoped_eval):
    request = _auth_request()

    latest_payload = evaluation.get_evaluation_run(LATEST, request)
    assert latest_payload["run_dir"] == LATEST
    assert latest_payload["summary"]["status"] == "ok"
    assert latest_payload["retrieval_metrics"]["hit_rate_at_k"] == 0.8

    older_payload = evaluation.get_evaluation_run(OLDER, request)
    assert older_payload["run_dir"] == OLDER
    assert older_payload["summary"]["status"] == "failed"

    with pytest.raises(HTTPException) as missing:
        evaluation.get_evaluation_run(MISSING, request)
    assert missing.value.status_code == 404
    assert missing.value.detail == f"Run directory not found: {MISSING}"

    with pytest.raises(HTTPException) as invalid:
        evaluation.get_evaluation_run(INVALID, request)
    assert invalid.value.status_code == 400
    assert invalid.value.detail == "Invalid run directory identifier"


def test_step_metrics_route_matrix(scoped_eval):
    request = _auth_request()

    latest_metrics = evaluation.get_step_metrics("l3", request)
    assert latest_metrics == {
        "timing_ms": 12,
        "records": [{"id": "latest-r1"}],
        "run_dir": LATEST,
    }

    explicit_metrics = evaluation.get_step_metrics("l3", request, run_dir=OLDER)
    assert explicit_metrics == {
        "timing_ms": 20,
        "records": [{"id": "older-r1"}],
        "run_dir": OLDER,
    }

    with pytest.raises(HTTPException) as missing:
        evaluation.get_step_metrics("l3", request, run_dir=MISSING)
    assert missing.value.status_code == 404
    assert missing.value.detail == f"Run directory not found: {MISSING}"

    with pytest.raises(HTTPException) as invalid:
        evaluation.get_step_metrics("l3", request, run_dir="../escape")
    assert invalid.value.status_code == 400
    assert invalid.value.detail == "Invalid run directory identifier"

    with pytest.raises(HTTPException) as invalid_stage:
        evaluation.get_step_metrics("l9", request)
    assert invalid_stage.value.status_code == 400
    assert invalid_stage.value.detail == (
        "Invalid stage. Must be one of: ['l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6']"
    )

    with pytest.raises(HTTPException) as missing_stage:
        evaluation.get_step_metrics("l5", request, run_dir=OLDER)
    assert missing_stage.value.status_code == 404
    assert missing_stage.value.detail == "Stage not found in metrics"

    with pytest.raises(HTTPException) as no_metrics:
        evaluation.get_step_metrics("l3", request, run_dir=MANIFEST_ONLY)
    assert no_metrics.value.status_code == 404
    assert no_metrics.value.detail == "Step metrics not found"


def test_step_records_route_matrix(scoped_eval):
    request = _auth_request()

    latest_records = evaluation.get_step_records("l3", request, limit=10)
    assert latest_records == {
        "stage": "l3",
        "run_dir": LATEST,
        "records": [{"id": "latest-r1"}],
        "total_count": 1,
    }

    explicit_records = evaluation.get_step_records("l3", request, limit=10, run_dir=OLDER)
    assert explicit_records == {
        "stage": "l3",
        "run_dir": OLDER,
        "records": [{"id": "older-r1"}],
        "total_count": 1,
    }

    with pytest.raises(HTTPException) as missing:
        evaluation.get_step_records("l3", request, limit=10, run_dir=MISSING)
    assert missing.value.status_code == 404
    assert missing.value.detail == f"Run directory not found: {MISSING}"

    with pytest.raises(HTTPException) as invalid:
        evaluation.get_step_records("l3", request, limit=10, run_dir="../escape")
    assert invalid.value.status_code == 400
    assert invalid.value.detail == "Invalid run directory identifier"

    with pytest.raises(HTTPException) as no_metrics:
        evaluation.get_step_records("l3", request, limit=10, run_dir=MANIFEST_ONLY)
    assert no_metrics.value.status_code == 404
    assert no_metrics.value.detail == "Step metrics not found"


def test_l6_records_route_matrix(scoped_eval):
    request = _auth_request()

    latest_records = evaluation.get_l6_records(request, limit=10)
    assert latest_records == {
        "run_dir": LATEST,
        "records": [{"query_id": "q1"}, {"query_id": "q2"}],
        "total_count": 3,
        "malformed_count": 1,
    }

    explicit_records = evaluation.get_l6_records(request, limit=10, run_dir=OLDER)
    assert explicit_records == {
        "run_dir": OLDER,
        "records": [{"query_id": "old-1"}],
        "total_count": 1,
        "malformed_count": 0,
    }

    limited_records = evaluation.get_l6_records(request, limit=1)
    assert limited_records == {
        "run_dir": LATEST,
        "records": [{"query_id": "q1"}],
        "total_count": 3,
        "malformed_count": 1,
    }

    with pytest.raises(HTTPException) as missing:
        evaluation.get_l6_records(request, limit=10, run_dir=MISSING)
    assert missing.value.status_code == 404
    assert missing.value.detail == f"Run directory not found: {MISSING}"

    with pytest.raises(HTTPException) as invalid:
        evaluation.get_l6_records(request, limit=10, run_dir="../escape")
    assert invalid.value.status_code == 400
    assert invalid.value.detail == "Invalid run directory identifier"

    with pytest.raises(HTTPException) as no_records:
        evaluation.get_l6_records(request, limit=10, run_dir=MANIFEST_ONLY)
    assert no_records.value.status_code == 404
    assert no_records.value.detail == "L6 answer quality records not found"


def test_answer_quality_route_matrix(scoped_eval):
    request = _auth_request()

    latest_quality = evaluation.get_answer_quality_details(LATEST, request)
    assert latest_quality == {
        "run_dir": LATEST,
        "results": [{"query_id": "q1"}, {"query_id": "q2"}],
    }

    explicit_quality = evaluation.get_answer_quality_details(OLDER, request)
    assert explicit_quality == {
        "run_dir": OLDER,
        "results": [{"query_id": "old-1"}],
    }

    with pytest.raises(HTTPException) as missing:
        evaluation.get_answer_quality_details(MISSING, request)
    assert missing.value.status_code == 404
    assert missing.value.detail == f"Run directory not found: {MISSING}"

    with pytest.raises(HTTPException) as invalid:
        evaluation.get_answer_quality_details(INVALID, request)
    assert invalid.value.status_code == 400
    assert invalid.value.detail == "Invalid run directory identifier"

    with pytest.raises(HTTPException) as no_results:
        evaluation.get_answer_quality_details(MANIFEST_ONLY, request)
    assert no_results.value.status_code == 404
    assert no_results.value.detail == "Answer quality results not found for this run"


def test_ablation_full_route_reports_missing_ablation_dir(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)

    result = evaluation.get_full_ablation_results(_auth_request())

    assert result == {"runs": [], "message": "No ablation results available"}


def _write_ablation_run(
    ablation_dir: Path,
    name: str,
    *,
    variant: str,
    ndcg: float,
) -> None:
    run_dir = ablation_dir / name
    run_dir.mkdir()
    _write_json(
        run_dir / "manifest.json",
        {
            "experiment": {"variant": variant},
            "index_preparation": {
                "indexing_stats": {
                    "attempted": 10,
                    "inserted": 8,
                    "skipped_duplicate_content": 2,
                }
            },
        },
    )
    _write_json(
        run_dir / "retrieval_metrics.json",
        {
            "ndcg_at_k": ndcg,
            "mrr": 0.5,
            "hit_rate_at_k": 0.8,
            "precision_at_k": 0.7,
            "recall_at_k": 0.6,
            "latency_p50_ms": 12,
        },
    )


def test_ablation_full_route_returns_ranked_variants(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    ablation_dir = tmp_path / "data" / "evals_comprehensive_ablation"
    ablation_dir.mkdir(parents=True)
    _write_ablation_run(
        ablation_dir,
        "20260404T000000Z_baseline",
        variant="baseline",
        ndcg=0.5,
    )
    _write_ablation_run(
        ablation_dir,
        "20260405T000000Z_pdf_pymupdf",
        variant="pdf_pymupdf",
        ndcg=0.6,
    )

    result = evaluation.get_full_ablation_results(_auth_request())

    assert set(result) == {
        "runs",
        "dimensions",
        "findings",
        "optimal_variant",
        "baseline_variant",
        "total_variants",
    }
    assert [run["variant"] for run in result["runs"]] == ["pdf_pymupdf", "baseline"]
    assert result["runs"][1]["delta_ndcg"] == 0.0
    assert result["runs"][0]["delta_ndcg"] == 0.1
    assert result["dimensions"]["pdf_extraction"] == result["runs"]
    assert result["optimal_variant"] == "pdf_pymupdf"
    assert result["baseline_variant"] == "baseline"
    assert result["total_variants"] == 2


def test_success_paths_return_http_200(scoped_eval, tmp_path, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    monkeypatch.chdir(tmp_path)
    app = FastAPI()

    @app.middleware("http")
    async def _authenticate(request, call_next):
        request.state.auth = object()
        return await call_next(request)

    app.include_router(evaluation.router)
    client = TestClient(app, raise_server_exceptions=False)

    assert client.get(f"/evaluation/run/{LATEST}").status_code == 200
    assert client.get(f"/evaluation/run/{OLDER}").status_code == 200
    missing_ablation = client.get("/evaluation/ablation/full")
    assert missing_ablation.status_code == 200
    assert missing_ablation.json() == {"runs": [], "message": "No ablation results available"}

    ablation_dir = tmp_path / "data" / "evals_comprehensive_ablation"
    ablation_dir.mkdir(parents=True)
    _write_ablation_run(
        ablation_dir,
        "20260404T000000Z_baseline",
        variant="baseline",
        ndcg=0.5,
    )
    response = client.get("/evaluation/ablation/full")
    assert response.status_code == 200
    assert response.json()["baseline_variant"] == "baseline"
