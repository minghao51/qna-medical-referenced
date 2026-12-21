"""Response models for the read-only evaluation endpoints."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict


class EvaluationRunListItem(BaseModel):
    run_dir: str
    status: Any = None
    duration_s: int | float | None = None
    failed_thresholds_count: int | float | None = None
    dedup: Any = None
    source: str
    tracking: Any = None


class HistoryRetrievalMetrics(BaseModel):
    query_count: int | float | None = None
    hit_rate_at_k: int | float | None = None
    mrr: int | float | None = None
    ndcg_at_k: int | float | None = None
    latency_p50_ms: int | float | None = None
    latency_p95_ms: int | float | None = None
    precision_at_k: int | float | None = None
    recall_at_k: int | float | None = None
    hyde_enabled: bool | None = None
    hyde_queries_count: int | float | None = None
    hyde_hit_rate: int | float | None = None
    hyde_mrr: int | float | None = None
    hyde_source_hit_rate: int | float | None = None


class EvaluationHistoryRun(BaseModel):
    run_dir: str
    artifact_compatibility: str
    comparable: bool
    timestamp: str
    status: Any = None
    duration_s: int | float | None = None
    failed_thresholds_count: int | float | None = None
    retrieval_metrics: HistoryRetrievalMetrics
    l6_answer_quality_metrics: dict[str, Any]
    source: str
    experiment_name: Any = None
    variant_name: Any = None
    index_config_hash: Any = None
    wandb_url: Any = None
    wandb_run_id: Any = None
    dedup: Any = None
    tracking: Any = None


class EvaluationHistorySummary(BaseModel):
    total_runs: int
    avg_hit_rate: int | float | None = None
    avg_mrr: int | float | None = None
    avg_latency_p50: int | float | None = None
    avg_duration: int | float | None = None
    sources: dict[str, int]


class EvaluationHistoryResponse(BaseModel):
    runs: list[EvaluationHistoryRun]
    summary: EvaluationHistorySummary
    sources: dict[str, str]


class AblationResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    ablation_runs: list[Any]
    message: str | None = None


class FullAblationRun(BaseModel):
    model_config = ConfigDict(extra="allow")

    variant: Any = None
    run_dir: str
    chunks_attempted: Any = None
    chunks_inserted: Any = None
    chunks_duplicate: Any = None
    ndcg_at_k: Any = None
    mrr: Any = None
    hit_rate_at_k: Any = None
    precision_at_k: Any = None
    recall_at_k: Any = None
    latency_p50_ms: Any = None
    delta_ndcg: int | float | None = None


class FullAblationFinding(BaseModel):
    title: str
    detail: str
    impact: str


class FullAblationResponse(BaseModel):
    runs: list[FullAblationRun]
    message: str | None = None
    dimensions: dict[str, list[FullAblationRun]] | None = None
    findings: list[FullAblationFinding] | None = None
    optimal_variant: Any = None
    baseline_variant: str | None = None
    total_variants: int | None = None


class StepRecordsResponse(BaseModel):
    stage: str
    run_dir: str
    records: Any
    total_count: int


class L6RecordsResponse(BaseModel):
    run_dir: str
    records: list[Any]
    total_count: int
    malformed_count: int


class AnswerQualityResponse(BaseModel):
    run_dir: str
    results: list[Any]


class EvaluateSingleResponse(BaseModel):
    query: str
    answer: str
    metrics: dict[str, dict[str, Any]]
