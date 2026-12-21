"""Deterministic temporary workspaces and HTTP contract scenario definitions.

Every artifact is written under ``tmp_path``. The repository ``data/`` tree,
the network and real providers are never touched. Request-level constants are
patched on the route modules (CWD is switched to ``tmp_path`` where a response
contains a file path), so the fixtures are deterministic across checkouts.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from pydantic import SecretStr

from src.app.factory import create_app
from src.app.middleware import rate_limit as rate_limit_middleware
from src.app.middleware.auth import APIKeyConfig
from src.app.routes import chat, documents, evaluation, experiments
from src.config import settings
from src.config.context import get_runtime_state
from src.evals import research_catalog
from src.infra.storage.file_chat_history_store import FileChatHistoryStore
from tests.unit.app.contract_capture import Request

CONTRACT_API_KEY = "contract-test-key"
CONTRACT_KEY_ID = "contract-test-key-id"
AUTH_HEADERS = {"X-API-Key": CONTRACT_API_KEY}
VOLATILE_FIELDS = ("request_id",)

EVAL_LATEST = "20260102T000000Z_latest"
EVAL_OLDER = "20260101T000000Z_older"
EVAL_MANIFEST_ONLY = "20251231T000000Z_manifest_only"
EVAL_MISSING = "20260109T000000Z_missing"


@dataclass(frozen=True)
class _FakeKeyRecord:
    key_id: str = CONTRACT_KEY_ID
    owner: str | None = None
    role: str | None = None
    status: str = "active"

    def matches(self, presented_key: str) -> bool:
        return presented_key == CONTRACT_API_KEY


_RECORD = _FakeKeyRecord()


def _get_fake_records(cls: type[APIKeyConfig]) -> list[_FakeKeyRecord]:
    return [_RECORD]


def _get_fake_record_map(cls: type[APIKeyConfig]) -> dict[str, _FakeKeyRecord]:
    return {CONTRACT_KEY_ID: _RECORD}


@contextmanager
def contract_client(monkeypatch: Any, tmp_path: Path) -> Iterator[Any]:
    """Build an authenticated TestClient isolated from project data and providers."""
    from fastapi.testclient import TestClient

    monkeypatch.setattr("src.app.factory.validate_security_configuration", lambda: None)
    monkeypatch.setattr("src.app.factory.initialize_runtime_index_async", lambda: None)
    monkeypatch.setattr(rate_limit_middleware, "RATE_LIMIT_DB", tmp_path / "rate_limits.db")
    api_config = settings.api.model_dump()
    api_config.update(
        {
            "api_keys": CONTRACT_API_KEY,
            "api_keys_json": None,
            "session_signing_secret": SecretStr("synthetic-session-signing-secret-for-tests"),
            "anonymous_chat_rate_limit_per_minute": 50,
            "chat_session_cookie_name": "chat_session_id",
            "chat_session_cookie_max_age_seconds": 3600,
            "trust_proxy_headers": False,
            "rate_limit_bypass_key_ids": CONTRACT_KEY_ID,
            "rate_limit_bypass_roles": "",
        }
    )
    monkeypatch.setattr(settings, "api", SimpleNamespace(**api_config))
    monkeypatch.setattr(APIKeyConfig, "get_records", classmethod(_get_fake_records))
    monkeypatch.setattr(APIKeyConfig, "get_record_map", classmethod(_get_fake_record_map))

    app = create_app()
    app.state.llm_client = SimpleNamespace()
    app.state.chat_history_store = FileChatHistoryStore(tmp_path / "chat_history.json")
    client = TestClient(app, raise_server_exceptions=False)
    try:
        yield client
    finally:
        get_runtime_state().reset()
        client.close()


def _authed(
    key: str,
    path: str,
    *,
    method: str = "GET",
    headers: Mapping[str, str] | None = None,
    json: Any = None,
    extract: Any = None,
) -> Request:
    return Request(
        key=key,
        path=path,
        method=method,
        headers=AUTH_HEADERS if headers is None else headers,
        json=json,
        extract=extract,
    )


def _write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(value, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def build_research_requests(monkeypatch: Any, tmp_path: Path) -> list[Request]:
    fixtures = tmp_path / "fixtures"
    review = tmp_path / "review"
    reference = tmp_path / "reference"
    fixtures.mkdir()
    review.mkdir()
    reference.mkdir()

    _write_json(
        fixtures / "golden_queries_all.json",
        {
            "golden_queries": [
                {
                    "query_id": "q-all-1",
                    "query": "alpha",
                    "expected_keywords": ["alpha"],
                    "expected_sources": ["doc-a"],
                    "dataset_split": "dev",
                    "difficulty": "easy",
                    "query_category": "factual",
                    "source_family": "guideline",
                    "topic": "lipids",
                    "label_confidence": "high",
                    "review_status": "approved",
                },
                {
                    "query_id": "q-all-2",
                    "query": "beta",
                    "dataset_split": "test",
                },
            ]
        },
    )
    _write_json(
        fixtures / "golden_queries_expanded.json",
        {"golden_queries": [{"query": "beta"}]},
    )
    _write_json(
        fixtures / "golden_conversations.json",
        {
            "golden_conversations": [
                {
                    "conversation_id": "conv-1",
                    "conversation_category": "contextual_followup",
                    "turns": [
                        {"role": "user", "content": "hi"},
                        {"role": "assistant", "content": "hello"},
                    ],
                }
            ]
        },
    )
    _write_json(
        review / "dataset.json",
        [
            {"case_id": "case-1", "answerability": "answerable"},
            {"case_id": "case-2", "answerability": "unanswerable"},
        ],
    )
    _write_json(
        review / "manifest.json",
        {"cases": {"case-1": {"review_status": "approved"}}},
    )
    (reference / "reference_ranges.csv").write_text(
        "test,unit,low,high\nLDL,mmol/L,0,3.4\n",
        encoding="utf-8",
    )

    monkeypatch.setattr(research_catalog, "FIXTURE_ROOT", fixtures)
    monkeypatch.setattr(research_catalog, "REVIEW_ROOT", review)
    monkeypatch.setattr(research_catalog, "REFERENCE_ROOT", reference)
    monkeypatch.setattr(research_catalog, "PROJECT_ROOT", tmp_path / "project")
    monkeypatch.setattr(research_catalog, "CHROMA_PERSIST_DIRECTORY", tmp_path / "chroma-d11")

    all_revision = hashlib.sha256((fixtures / "golden_queries_all.json").read_bytes()).hexdigest()
    conversation_revision = hashlib.sha256(
        (fixtures / "golden_conversations.json").read_bytes()
    ).hexdigest()

    return [
        _authed(key="research_datasets_list", path="/research-data/datasets"),
        _authed(key="research_dataset_detail_available", path="/research-data/datasets/golden-all"),
        _authed(
            key="research_dataset_detail_summary_only",
            path="/research-data/datasets/d11-review",
        ),
        _authed(
            key="research_dataset_detail_missing_source",
            path="/research-data/datasets/golden-original",
        ),
        _authed(
            key="research_dataset_detail_unknown",
            path="/research-data/datasets/unknown-dataset",
        ),
        _authed(
            key="research_dataset_cases_available",
            path=(
                f"/research-data/datasets/golden-all/cases?revision={all_revision}&limit=1&offset=1"
            ),
        ),
        _authed(
            key="research_dataset_cases_conversation",
            path=(
                "/research-data/datasets/golden-conversations/cases"
                f"?revision={conversation_revision}"
            ),
        ),
        _authed(
            key="research_dataset_cases_summary_only",
            path="/research-data/datasets/d11-review/cases?revision=abc",
        ),
        _authed(
            key="research_dataset_cases_unknown",
            path="/research-data/datasets/unknown-dataset/cases?revision=abc",
        ),
        _authed(
            key="research_dataset_cases_stale_revision",
            path=f"/research-data/datasets/golden-all/cases?revision={'0' * 64}",
        ),
        _authed(
            key="research_dataset_cases_missing_source",
            path="/research-data/datasets/golden-original/cases?revision=abc",
        ),
    ]


def build_experiments_requests(monkeypatch: Any, tmp_path: Path) -> list[Request]:
    monkeypatch.chdir(tmp_path)
    exp_dir = Path("experiments")
    outputs_dir = exp_dir / "outputs"
    (exp_dir / "v1").mkdir(parents=True)
    outputs_dir.mkdir(parents=True)

    (exp_dir / "valid_exp.yaml").write_text(
        "schema_version: 1\n"
        "metadata:\n"
        "  name: Valid Experiment\n"
        "  description: Deterministic config\n"
        "evaluation:\n"
        "  primary_metric: ndcg_at_k\n"
        "variants:\n"
        "  - name: baseline\n"
        "  - name: variant_a\n",
        encoding="utf-8",
    )
    (exp_dir / "v1" / "nested_exp.yaml").write_text(
        "schema_version: 1\nmetadata:\n  name: Nested Experiment\n",
        encoding="utf-8",
    )
    (exp_dir / "malformed_exp.yaml").write_text(
        "schema_version: [unclosed\n",
        encoding="utf-8",
    )
    (exp_dir / "oversized_exp.yaml").write_bytes(b" " * (5 * 1024 * 1024 + 1))
    outside_config = tmp_path / "outside.yaml"
    outside_config.write_text("schema_version: 1\n", encoding="utf-8")
    (exp_dir / "linked_exp.yaml").symlink_to(outside_config)

    report = {
        "experiment_name": "valid_exp",
        "timestamp": "2026-01-01T00:00:00Z",
        "winner": {"name": "variant_a"},
        "any_target_met": True,
        "config": {"run_name": "contract"},
        "baseline": {"name": "baseline", "metrics": {"ndcg_at_k": 0.5}},
        "variants": [{"name": "variant_a", "metrics": {"ndcg_at_k": 0.6}}],
    }
    raw_report = (json.dumps(report, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode()
    (outputs_dir / "valid_exp_report.json").write_bytes(raw_report)
    (outputs_dir / "malformed_report.json").write_text("{bad json", encoding="utf-8")
    (outputs_dir / "unsupported_report.json").write_text("{}", encoding="utf-8")
    (outputs_dir / "oversized_report.json").write_bytes(b" " * (5 * 1024 * 1024 + 1))
    outside_report = tmp_path / "outside_report.json"
    outside_report.write_text(
        json.dumps(report, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    (outputs_dir / "linked_report.json").symlink_to(outside_report)
    (outputs_dir / "bad name_report.json").write_text("{}", encoding="utf-8")

    monkeypatch.setattr(experiments, "EXPERIMENTS_DIR", exp_dir)
    monkeypatch.setattr(experiments, "OUTPUTS_DIR", outputs_dir)

    return [
        _authed(key="experiments_list", path="/experiments"),
        _authed(key="experiments_results_present", path="/experiments/valid_exp/results"),
        _authed(key="experiments_results_missing", path="/experiments/missing/results"),
        _authed(key="experiments_results_malformed", path="/experiments/malformed/results"),
        _authed(key="experiments_results_unsupported", path="/experiments/unsupported/results"),
        _authed(key="experiments_results_oversized", path="/experiments/oversized/results"),
        _authed(key="experiments_results_symlinked", path="/experiments/linked/results"),
        _authed(
            key="experiments_results_invalid_name",
            path="/experiments/bad%20name/results",
        ),
        _authed(key="experiments_config_present", path="/experiments/valid_exp/config"),
        _authed(key="experiments_config_present_v1", path="/experiments/nested_exp/config"),
        _authed(key="experiments_config_missing", path="/experiments/missing/config"),
        _authed(key="experiments_config_malformed", path="/experiments/malformed_exp/config"),
        _authed(key="experiments_config_oversized", path="/experiments/oversized_exp/config"),
        _authed(key="experiments_config_symlinked", path="/experiments/linked_exp/config"),
        _authed(
            key="experiments_config_invalid_name",
            path="/experiments/bad%20name/config",
        ),
    ]


def _write_eval_run(
    evals_dir: Path,
    name: str,
    *,
    summary: dict[str, Any] | None = None,
    retrieval: dict[str, Any] | None = None,
    manifest: dict[str, Any] | None = None,
    step_metrics: dict[str, Any] | None = None,
    l6_lines: list[str] | None = None,
    ablation: dict[str, Any] | None = None,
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
            "\n".join(l6_lines) + "\n",
            encoding="utf-8",
        )
    if ablation is not None:
        _write_json(run_dir / "ablation_results.json", ablation)
    return run_dir


def _write_comprehensive_ablation_run(
    ablation_dir: Path,
    name: str,
    *,
    variant: str | None,
    ndcg: float,
    attempted: int = 10,
    inserted: int = 8,
    skipped_duplicate: int = 2,
) -> None:
    run_dir = ablation_dir / name
    run_dir.mkdir(parents=True)
    manifest: dict[str, Any] = {
        "index_preparation": {
            "indexing_stats": {
                "attempted": attempted,
                "inserted": inserted,
                "skipped_duplicate_content": skipped_duplicate,
            }
        }
    }
    if variant is not None:
        manifest["experiment"] = {"variant": variant}
    _write_json(run_dir / "manifest.json", manifest)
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


def build_evaluation_requests(monkeypatch: Any, tmp_path: Path) -> list[Request]:
    monkeypatch.chdir(tmp_path)
    evals_dir = tmp_path / "evals"
    evals_dir.mkdir()
    latest = _write_eval_run(
        evals_dir,
        EVAL_LATEST,
        summary={
            "status": "warning",
            "duration_s": 12.5,
            "failed_thresholds_count": 1,
            "dedup": {"reused_existing_run": False},
            "tracking": {
                "wandb": {
                    "run_url": "https://wandb.example/run/latest",
                    "run_id": "w-latest",
                }
            },
            "l6_answer_quality_metrics": {
                "status": "ok",
                "answer_relevancy": {"mean": 0.81, "count": 2},
            },
            "failed_thresholds": [
                {
                    "metric": "hit_rate_at_k",
                    "value": 0.8,
                    "threshold_op": ">=",
                    "threshold_value": 0.85,
                    "message": "below target",
                    "severity": "warning",
                }
            ],
        },
        retrieval={
            "query_count": 2,
            "hit_rate_at_k": 0.8,
            "mrr": 0.7,
            "ndcg_at_k": 0.6,
            "precision_at_k": 0.5,
            "recall_at_k": 0.4,
            "latency_p50_ms": 120,
            "latency_p95_ms": 240,
            "hyde_enabled": True,
            "hyde_queries_count": 1,
            "hyde_hit_rate": 0.75,
        },
        manifest={
            "artifact_contract_version": 1,
            "experiment": {"index_config_hash": "idx-latest", "variant": "baseline"},
            "config": {
                "experiment_config": {
                    "ingestion": {"pdf_extractor_strategy": "pymupdf"},
                    "retrieval": {"search_mode": "rrf_hybrid"},
                    "metadata": {
                        "name": "latest experiment",
                        "description": "deterministic",
                    },
                    "variant_name": "baseline-variant",
                }
            },
        },
        step_metrics={
            "l3": {
                "timing_ms": 12,
                "records": [
                    {"id": "latest-r1", "chunk_count": 2},
                    {"id": "latest-r2", "chunk_count": 3},
                ],
            },
            "l2": {"timing_ms": 5, "records": []},
            "l5": {"timing_ms": 7, "records": [{"id": "latest-r3"}]},
        },
        l6_lines=[
            json.dumps(
                {
                    "query_id": "q1",
                    "query": "alpha?",
                    "answer": "alpha answer",
                    "metrics": {"Relevancy": {"score": 0.9, "reason": "good"}},
                },
                sort_keys=True,
                separators=(",", ":"),
            ),
            "not-json",
            json.dumps(
                {
                    "query_id": "q2",
                    "query": "beta?",
                    "answer": "beta answer",
                    "metrics": {},
                },
                sort_keys=True,
                separators=(",", ":"),
            ),
        ],
        ablation={
            "rrf_hybrid": {
                "hit_rate_at_k": 0.8,
                "mrr": 0.7,
                "ndcg_at_k": 0.6,
                "latency_p50_ms": 120,
            },
            "semantic_only": {
                "hit_rate_at_k": 0.75,
                "mrr": 0.65,
                "ndcg_at_k": 0.55,
                "latency_p50_ms": 90,
            },
        },
    )
    _write_eval_run(
        evals_dir,
        EVAL_OLDER,
        summary={
            "status": "failed",
            "duration_s": 8.0,
            "failed_thresholds_count": 2,
            "dedup": {"reused_existing_run": True},
            "tracking": {
                "wandb": {
                    "run_url": "https://wandb.example/run/older",
                    "run_id": "w-older",
                }
            },
        },
        retrieval={
            "query_count": 1,
            "hit_rate_at_k": 0.5,
            "mrr": 0.4,
            "ndcg_at_k": 0.3,
            "latency_p50_ms": 100,
            "latency_p95_ms": 200,
        },
        manifest={
            "experiment": {"index_config_hash": "idx-older"},
            "config": {"experiment_config": {"metadata": {"name": "older experiment"}}},
        },
        step_metrics={
            "l3": {
                "timing_ms": 20,
                "records": [{"id": "older-r1", "chunk_count": 1}],
            }
        },
        l6_lines=[
            json.dumps(
                {
                    "query_id": "old-1",
                    "query": "old?",
                    "answer": "old answer",
                    "metrics": {},
                },
                sort_keys=True,
                separators=(",", ":"),
            )
        ],
    )
    _write_eval_run(
        evals_dir,
        EVAL_MANIFEST_ONLY,
        manifest={"config": {}},
    )
    (evals_dir / "latest_run.txt").write_text(str(latest), encoding="utf-8")

    ablation_dir = tmp_path / "data" / "evals_comprehensive_ablation"
    ablation_dir.mkdir(parents=True)
    _write_comprehensive_ablation_run(
        ablation_dir,
        "20260403T235959Z_baseline",
        variant="baseline",
        ndcg=0.1,
    )
    _write_comprehensive_ablation_run(
        ablation_dir,
        "20260404T000000Z_baseline",
        variant="baseline",
        ndcg=0.5,
    )
    _write_comprehensive_ablation_run(
        ablation_dir,
        "20260405T000000Z_pdf_pymupdf",
        variant="pdf_pymupdf",
        ndcg=0.6,
    )
    _write_comprehensive_ablation_run(
        ablation_dir,
        "20260406T000000Z_retrieval_semantic_only",
        variant="retrieval_semantic_only",
        ndcg=0.7,
    )
    _write_comprehensive_ablation_run(
        ablation_dir,
        "20260407T000000Z_chunk_semantic",
        variant=None,
        ndcg=0.4,
    )

    monkeypatch.setattr(evaluation, "EVALS_DIR", evals_dir)
    monkeypatch.setattr(evaluation, "LATEST_POINTER", evals_dir / "latest_run.txt")

    missing = EVAL_MISSING
    invalid_path = "bad%20run"
    invalid_query = "..%2Fescape"
    return [
        _authed(key="evaluation_latest", path="/evaluation/latest"),
        _authed(key="evaluation_runs", path="/evaluation/runs"),
        _authed(key="evaluation_history", path="/evaluation/history"),
        _authed(key="evaluation_run_latest", path=f"/evaluation/run/{EVAL_LATEST}"),
        _authed(key="evaluation_run_explicit_older", path=f"/evaluation/run/{EVAL_OLDER}"),
        _authed(key="evaluation_run_missing", path=f"/evaluation/run/{missing}"),
        _authed(key="evaluation_run_invalid", path=f"/evaluation/run/{invalid_path}"),
        _authed(key="evaluation_ablation", path="/evaluation/ablation"),
        _authed(key="evaluation_ablation_full", path="/evaluation/ablation/full"),
        _authed(key="evaluation_step_metrics_latest", path="/evaluation/steps/l3"),
        _authed(
            key="evaluation_step_metrics_explicit",
            path=f"/evaluation/steps/l3?run_dir={EVAL_OLDER}",
        ),
        _authed(
            key="evaluation_step_metrics_missing_run",
            path=f"/evaluation/steps/l3?run_dir={missing}",
        ),
        _authed(
            key="evaluation_step_metrics_invalid_run",
            path=f"/evaluation/steps/l3?run_dir={invalid_query}",
        ),
        _authed(
            key="evaluation_step_metrics_invalid_stage",
            path="/evaluation/steps/l9",
        ),
        _authed(
            key="evaluation_step_metrics_missing_stage",
            path=f"/evaluation/steps/l5?run_dir={EVAL_OLDER}",
        ),
        _authed(key="evaluation_step_records_latest", path="/evaluation/steps/l3/records"),
        _authed(
            key="evaluation_step_records_explicit",
            path=f"/evaluation/steps/l3/records?run_dir={EVAL_OLDER}",
        ),
        _authed(
            key="evaluation_step_records_limit",
            path="/evaluation/steps/l3/records?limit=1",
        ),
        _authed(
            key="evaluation_step_records_missing_run",
            path=f"/evaluation/steps/l3/records?run_dir={missing}",
        ),
        _authed(
            key="evaluation_step_records_invalid_run",
            path=f"/evaluation/steps/l3/records?run_dir={invalid_query}",
        ),
        _authed(key="evaluation_l6_records_latest", path="/evaluation/l6/records"),
        _authed(
            key="evaluation_l6_records_explicit",
            path=f"/evaluation/l6/records?run_dir={EVAL_OLDER}",
        ),
        _authed(key="evaluation_l6_records_limit", path="/evaluation/l6/records?limit=1"),
        _authed(
            key="evaluation_l6_records_missing_run",
            path=f"/evaluation/l6/records?run_dir={missing}",
        ),
        _authed(
            key="evaluation_l6_records_invalid_run",
            path=f"/evaluation/l6/records?run_dir={invalid_query}",
        ),
        _authed(
            key="evaluation_answer_quality_latest",
            path=f"/evaluation/answer-quality/{EVAL_LATEST}",
        ),
        _authed(
            key="evaluation_answer_quality_explicit",
            path=f"/evaluation/answer-quality/{EVAL_OLDER}",
        ),
        _authed(
            key="evaluation_answer_quality_missing",
            path=f"/evaluation/answer-quality/{missing}",
        ),
        _authed(
            key="evaluation_answer_quality_invalid",
            path=f"/evaluation/answer-quality/{invalid_path}",
        ),
        _authed(
            key="evaluation_answer_quality_no_results",
            path=f"/evaluation/answer-quality/{EVAL_MANIFEST_ONLY}",
        ),
    ]


def build_empty_evaluation_requests(monkeypatch: Any, tmp_path: Path) -> list[Request]:
    monkeypatch.chdir(tmp_path)
    evals_dir = tmp_path / "evals"
    evals_dir.mkdir()
    monkeypatch.setattr(evaluation, "EVALS_DIR", evals_dir)
    monkeypatch.setattr(evaluation, "LATEST_POINTER", evals_dir / "latest_run.txt")

    missing = EVAL_MISSING
    return [
        _authed(key="evaluation_empty_latest", path="/evaluation/latest"),
        _authed(key="evaluation_empty_runs", path="/evaluation/runs"),
        _authed(key="evaluation_empty_history", path="/evaluation/history"),
        _authed(key="evaluation_empty_ablation", path="/evaluation/ablation"),
        _authed(key="evaluation_empty_ablation_full", path="/evaluation/ablation/full"),
        _authed(key="evaluation_empty_step_metrics", path="/evaluation/steps/l3"),
        _authed(key="evaluation_empty_step_records", path="/evaluation/steps/l3/records"),
        _authed(key="evaluation_empty_l6_records", path="/evaluation/l6/records"),
        _authed(key="evaluation_empty_run_missing", path=f"/evaluation/run/{missing}"),
        _authed(
            key="evaluation_empty_answer_quality_missing",
            path=f"/evaluation/answer-quality/{missing}",
        ),
    ]


class _ContractVectorStore:
    def __init__(self) -> None:
        self._items = [
            {
                "id": "doc-1",
                "source": "a.pdf",
                "page": 1,
                "source_type": "pdf",
                "source_class": "guideline_pdf",
                "content_type": "paragraph",
                "content_preview": "preview one",
                "content_length": 11,
            },
            {
                "id": "doc-2",
                "source": "b.html",
                "page": 2,
                "source_type": "html",
                "source_class": "guideline_html",
                "content_type": "paragraph",
                "content_preview": "preview two",
                "content_length": 12,
            },
        ]

    def list_documents_paginated(
        self,
        *,
        limit: int,
        offset: int,
        source_type: str | None,
    ) -> dict[str, Any]:
        items = [
            item
            for item in self._items
            if source_type is None or item["source_type"] == source_type
        ]
        return {
            "total": len(items),
            "items": items[offset : offset + limit],
            "source_type_counts": {"pdf": 1, "html": 1},
            "global_source_type_counts": {"pdf": 2, "html": 1},
            "index_metadata": {"version": "v1"},
            "index_identity": "a" * 64,
        }

    def get_document_by_id(self, doc_id: str) -> dict[str, Any] | None:
        if doc_id != "doc-1":
            return None
        return {
            "id": "doc-1",
            "content": "excerpt one",
            "metadata": {
                "canonical_label": "Lipid guideline",
                "display_label": None,
                "logical_name": "lipid_guideline",
                "source_url": "https://example.org/guideline.pdf",
                "domain": "example.org",
                "source_type": "pdf",
                "source_class": "guideline_pdf",
                "page": 4,
            },
            "content_length": 11,
        }


def build_documents_requests(monkeypatch: Any, tmp_path: Path) -> list[Request]:
    store = _ContractVectorStore()
    monkeypatch.setattr(documents, "get_vector_store", lambda request: store)
    get_runtime_state().set_vector_store_initialized("contract-index")
    return [
        _authed(key="documents_list", path="/documents"),
        _authed(key="documents_list_filtered", path="/documents?limit=1&offset=1&source_type=pdf"),
        _authed(key="documents_document_found", path="/documents/doc-1"),
        _authed(key="documents_document_missing", path="/documents/missing-doc"),
    ]


def _terminal_event(response: Any) -> dict[str, Any]:
    events = [
        json.loads(line[len("data: ") :])
        for line in response.text.splitlines()
        if line.startswith("data: ")
    ]
    terminals = [event for event in events if event.get("done") is True]
    assert len(terminals) == 1, f"expected one terminal event, got {len(terminals)}"
    terminal = terminals[0]
    assert isinstance(terminal, dict)
    return terminal


def build_chat_requests(monkeypatch: Any, tmp_path: Path) -> list[Request]:
    async def fake_stream_chat_message(**kwargs: Any):
        yield "ok", {"done": False}
        yield (
            "",
            {
                "done": True,
                "sources": [
                    {
                        "label": "Source A",
                        "source": "example.org",
                        "url": "https://example.org/doc",
                        "page": 1,
                    }
                ],
                "pipeline": None,
            },
        )

    monkeypatch.setattr(chat, "stream_chat_message", fake_stream_chat_message)
    return [
        _authed(
            key="chat_terminal_event",
            path="/chat",
            method="POST",
            headers=AUTH_HEADERS,
            json={"message": "hello"},
            extract=_terminal_event,
        )
    ]


SCENARIO_BUILDERS: Mapping[str, Any] = {
    "research_datasets": build_research_requests,
    "experiments": build_experiments_requests,
    "evaluation": build_evaluation_requests,
    "evaluation_empty": build_empty_evaluation_requests,
    "documents": build_documents_requests,
    "chat": build_chat_requests,
}
