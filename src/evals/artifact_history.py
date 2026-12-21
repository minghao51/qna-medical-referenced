"""Pure history and run-payload projection policy for evaluation artifacts."""

from __future__ import annotations

import math
from typing import Any

from src.evals.artifacts import ARTIFACT_CONTRACT_VERSION
from src.evals.assessment.l6_contract import SUMMARY_L6_METRICS_KEY

_HISTORY_NUMERIC_FIELDS = {
    "duration_s",
    "failed_thresholds_count",
    "query_count",
    "query_count_scored",
    "hit_rate_at_k",
    "precision_at_k",
    "recall_at_k",
    "mrr",
    "ndcg_at_k",
    "source_hit_rate",
    "exact_chunk_hit_rate",
    "evidence_hit_rate",
    "latency_p50_ms",
    "latency_p95_ms",
    "hit_rate_at_k_high_conf",
    "mrr_high_conf",
    "dedup_hit_rate_at_k",
    "dedup_precision_at_k",
    "dedup_mrr",
    "unique_source_hit_rate_at_k",
    "unique_source_precision_at_k",
    "duplicate_source_ratio_mean",
    "duplicate_doc_ratio_mean",
    "exact_chunk_hit_rate_high_conf",
    "evidence_hit_rate_high_conf",
    "topic_false_positive_rate",
    "hyde_queries_count",
    "hyde_hit_rate",
    "hyde_mrr",
    "hyde_source_hit_rate",
    "mean",
    "count",
    "error_count",
    "error_rate",
    "metric_evaluations_total",
    "metric_evaluations_ok",
    "metric_evaluations_failed",
    "metric_error_rate",
    "score",
    "timing_ms",
    "timing_s",
    "document_count",
    "chunk_count",
    "pairs_evaluated",
    "pdf_file_count",
    "replacement_char_count",
    "table_row_split_violations",
    "row_count",
    "ids_count",
    "embedding_dim",
}
_HISTORY_NUMERIC_SUFFIXES = (
    "_rate",
    "_ratio",
    "_mean",
    "_median",
    "_count",
    "_ms",
    "_score",
    "_coverage",
    "_violations",
    "_chars",
    "_length",
    "_size",
    "_evaluated",
    "_inserted",
    "_attempted",
    "_pages",
    "_files",
    "_chunks",
)


def finite_history_number(value: Any) -> int | float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        return value if math.isfinite(value) else None
    except OverflowError:
        return None


def sanitize_artifact_value(
    value: Any, field: str | None = None, *, numeric_fields: bool = True
) -> Any:
    if field in {"manifest", "experiment_config", "config", "tracking", "dedup"}:
        # These are diagnostic configuration/metadata, not measured metrics.
        numeric_fields = False
    if field == "comparable":
        return False
    if numeric_fields and (
        field in _HISTORY_NUMERIC_FIELDS
        or (field is not None and field.endswith(_HISTORY_NUMERIC_SUFFIXES))
    ):
        return finite_history_number(value)
    if isinstance(value, dict):
        return {
            key: sanitize_artifact_value(item, key, numeric_fields=numeric_fields)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [sanitize_artifact_value(item, numeric_fields=numeric_fields) for item in value]
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value


def artifact_compatibility(manifest: Any) -> str:
    """Read old/unknown records without upgrading their evidence contract."""
    if not isinstance(manifest, dict) or "artifact_contract_version" not in manifest:
        return "legacy"
    version = manifest["artifact_contract_version"]
    return (
        "versioned"
        if type(version) is int and version == ARTIFACT_CONTRACT_VERSION
        else "unsupported"
    )


def extract_experiment_config(manifest: dict[str, Any] | None) -> dict[str, Any]:
    if not manifest:
        return {}
    config = manifest.get("config")
    if not isinstance(config, dict):
        return {}
    experiment_config = config.get("experiment_config")
    return experiment_config if isinstance(experiment_config, dict) else {}


def comparison_policy() -> dict[str, Any]:
    """One policy for unverified cross-run comparison and its null aggregates."""
    return {
        "comparable": False,
        "aggregates": {
            "avg_hit_rate": None,
            "avg_mrr": None,
            "avg_latency_p50": None,
            "avg_duration": None,
        },
    }


def project_history_run(
    run_dir_name: str,
    *,
    summary: dict[str, Any],
    retrieval: dict[str, Any],
    manifest: dict[str, Any],
) -> dict[str, Any]:
    experiment_cfg = extract_experiment_config(manifest)
    metadata = experiment_cfg.get("metadata")
    metadata = metadata if isinstance(metadata, dict) else {}
    experiment = manifest.get("experiment")
    experiment = experiment if isinstance(experiment, dict) else {}
    tracking = summary.get("tracking")
    tracking = tracking if isinstance(tracking, dict) else {}
    wandb = tracking.get("wandb")
    wandb = wandb if isinstance(wandb, dict) else {}
    l6_metrics = summary.get(SUMMARY_L6_METRICS_KEY, {})
    return {
        "run_dir": str(run_dir_name),
        "artifact_compatibility": artifact_compatibility(manifest),
        "comparable": comparison_policy()["comparable"],
        "timestamp": run_dir_name.split("_")[0] if "_" in run_dir_name else "",
        "status": summary.get("status"),
        "duration_s": finite_history_number(summary.get("duration_s")),
        "failed_thresholds_count": finite_history_number(summary.get("failed_thresholds_count")),
        "retrieval_metrics": {
            "query_count": finite_history_number(retrieval.get("query_count")),
            "hit_rate_at_k": finite_history_number(retrieval.get("hit_rate_at_k")),
            "mrr": finite_history_number(retrieval.get("mrr")),
            "ndcg_at_k": finite_history_number(retrieval.get("ndcg_at_k")),
            "latency_p50_ms": finite_history_number(retrieval.get("latency_p50_ms")),
            "latency_p95_ms": finite_history_number(retrieval.get("latency_p95_ms")),
            "precision_at_k": finite_history_number(retrieval.get("precision_at_k")),
            "recall_at_k": finite_history_number(retrieval.get("recall_at_k")),
            "hyde_enabled": (
                retrieval.get("hyde_enabled")
                if isinstance(retrieval.get("hyde_enabled"), bool)
                else None
            ),
            "hyde_queries_count": finite_history_number(retrieval.get("hyde_queries_count")),
            "hyde_hit_rate": finite_history_number(retrieval.get("hyde_hit_rate")),
            "hyde_mrr": finite_history_number(retrieval.get("hyde_mrr")),
            "hyde_source_hit_rate": finite_history_number(retrieval.get("hyde_source_hit_rate")),
        },
        "l6_answer_quality_metrics": sanitize_artifact_value(l6_metrics)
        if isinstance(l6_metrics, dict)
        else {},
        "source": "local",
        "experiment_name": metadata.get("name"),
        "variant_name": experiment_cfg.get("variant_name"),
        "index_config_hash": experiment.get("index_config_hash"),
        "wandb_url": wandb.get("run_url"),
        "wandb_run_id": wandb.get("run_id"),
        "dedup": summary.get("dedup", {}),
        "tracking": summary.get("tracking", {}),
    }


def project_history_summary(runs: list[dict[str, Any]]) -> dict[str, Any]:
    source_breakdown: dict[str, int] = {}
    for run in runs:
        source = str(run.get("source") or "unknown")
        source_breakdown[source] = source_breakdown.get(source, 0) + 1
    return {
        "total_runs": len(runs),
        **comparison_policy()["aggregates"],
        "sources": source_breakdown,
    }
