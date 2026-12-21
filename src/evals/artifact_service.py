"""Service helpers for evaluation artifact discovery and loading.

``EvaluationService`` is the stable facade over three responsibilities:

- :class:`RunArtifactReader` resolves runs and reads artifact files;
- :mod:`src.evals.artifact_history` owns pure history/payload projection;
- :mod:`src.evals.artifact_ablation` owns ablation normalization/projection.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, TextIO, cast

from src.core.exceptions import (
    ArtifactNotFoundError,
    MalformedArtifactError,
)
from src.evals.artifact_ablation import (
    normalize_ablation_payload as _normalize_ablation_payload,
)
from src.evals.artifact_ablation import project_full_ablation
from src.evals.artifact_history import (
    artifact_compatibility as _artifact_compatibility,
)
from src.evals.artifact_history import (
    comparison_policy,
    project_history_run,
    project_history_summary,
    sanitize_artifact_value,
)
from src.evals.artifact_history import (
    extract_experiment_config as _extract_experiment_config,
)
from src.evals.artifact_reader import InvalidRunDirectoryError as InvalidRunDirectoryError
from src.evals.artifact_reader import RunArtifactReader
from src.evals.assessment.l6_contract import L6_ANSWER_QUALITY_ROWS

logger = logging.getLogger(__name__)

# Per-record guard for JSONL reads: a single malformed/oversized line must not
# turn a small drill-down page into an unbounded payload or a 500 response.
_MAX_JSONL_RECORD_CHARS = 1_000_000
# Fixed-size chunks used to drain the remainder of an oversized line.
_JSONL_DRAIN_CHARS = 64 * 1024


def _read_bounded_jsonl_line(handle: TextIO, max_chars: int) -> tuple[str | None, bool, bool]:
    """Read one line with bounded memory.

    Returns ``(stripped_line, oversized, at_eof)``. A blank line yields
    ``(None, False, False)``; a line whose stripped length exceeds ``max_chars``
    yields ``(None, True, False)`` after its remainder is drained in fixed
    chunks without being stored. Whitespace padding is tracked separately so
    ``str.strip`` semantics match full-line iteration.
    """
    first = handle.readline(max_chars + 1)
    if first == "":
        return None, False, True
    if first.endswith("\n") or len(first) < max_chars + 1:
        stripped = first.strip()
        if not stripped:
            return None, False, False
        if len(stripped) > max_chars:
            return None, True, False
        return stripped, False, False

    buffer_parts: list[str] = []
    buffered = 0
    pending_parts: list[str] = []
    pending_len = 0
    too_long = False
    seen_content = False

    def commit_pending() -> None:
        nonlocal buffered, pending_parts, pending_len, too_long
        if not pending_len:
            return
        if buffered + pending_len > max_chars + 1:
            too_long = True
        elif not too_long:
            buffer_parts.extend(pending_parts)
            buffered += pending_len
        pending_parts = []
        pending_len = 0

    def feed(chunk: str) -> None:
        nonlocal buffered, pending_parts, pending_len, too_long, seen_content
        if not chunk:
            return
        if not seen_content:
            chunk = chunk.lstrip()
            if not chunk:
                return
            seen_content = True
        core = chunk.rstrip()
        trailing = chunk[len(core) :]
        if core:
            commit_pending()
            if not too_long:
                room = max_chars + 1 - buffered
                if len(core) > room:
                    too_long = True
                    buffer_parts.append(core[:room])
                    buffered += room
                else:
                    buffer_parts.append(core)
                    buffered += len(core)
        if trailing:
            pending_len += len(trailing)
            if not too_long and pending_len <= max_chars + 1:
                pending_parts.append(trailing)

    chunk = first
    while True:
        if chunk.endswith("\n"):
            feed(chunk[:-1])
            break
        feed(chunk)
        chunk = handle.readline(_JSONL_DRAIN_CHARS)
        if chunk == "":
            break

    if not seen_content:
        return None, False, False
    if too_long or buffered > max_chars:
        return None, True, False
    return "".join(buffer_parts), False, False


class EvaluationService:
    """Load and shape evaluation artifacts from the filesystem."""

    def __init__(
        self,
        evals_dir: Path,
        latest_pointer: Path,
        comprehensive_ablation_dir: Path | None = None,
    ) -> None:
        self._evals_dir = evals_dir
        self._latest_pointer = latest_pointer
        self._reader = RunArtifactReader(evals_dir, latest_pointer)
        self._comprehensive_ablation_dir = comprehensive_ablation_dir or Path(
            "data/evals_comprehensive_ablation"
        )

    def list_run_dirs(self) -> list[Path]:
        return self._reader.list_run_dirs()

    def read_json_if_exists(self, path: Path) -> Any:
        return self._reader.read_json_if_exists(path)

    def read_retrieval_metrics(self, run_dir: Path) -> dict[str, Any]:
        return self._reader.read_retrieval_metrics(run_dir)

    def read_summary(self, run_dir: Path) -> dict[str, Any]:
        return self._reader.read_summary(run_dir)

    def is_valid_local_run(self, run_dir: Path) -> bool:
        return self._reader.is_valid_local_run(run_dir)

    def get_latest_run_dir(self) -> Path | None:
        return self._reader.get_latest_run_dir()

    def get_latest_existing_run_dir(self) -> Path | None:
        return self._reader.get_latest_existing_run_dir()

    def get_all_runs(self) -> list[dict[str, Any]]:
        result = []
        for run_dir in self.list_run_dirs():
            if not self.is_valid_local_run(run_dir):
                continue
            try:
                summary = self.read_summary(run_dir)
                result.append(
                    {
                        "run_dir": str(run_dir.name),
                        "status": summary.get("status"),
                        "duration_s": summary.get("duration_s"),
                        "failed_thresholds_count": summary.get("failed_thresholds_count"),
                        "dedup": summary.get("dedup", {}),
                        "source": "local",
                        "tracking": summary.get("tracking", {}),
                    }
                )
            except Exception as exc:
                logger.debug("Failed to read summary for run %s: %s", run_dir.name, exc)
                result.append({"run_dir": str(run_dir.name), "status": "error", "source": "local"})
        return cast(list[dict[str, Any]], sanitize_artifact_value(result))

    def read_failed_thresholds(self, run_dir: Path) -> list[dict[str, Any]]:
        return self._reader.read_failed_thresholds(run_dir)

    @staticmethod
    def extract_experiment_config(manifest: dict[str, Any] | None) -> dict[str, Any]:
        return _extract_experiment_config(manifest)

    @staticmethod
    def normalize_ablation_payload(payload: Any) -> dict[str, Any]:
        return _normalize_ablation_payload(payload)

    @staticmethod
    def artifact_compatibility(manifest: Any) -> str:
        """Read old/unknown records without upgrading their evidence contract."""
        return _artifact_compatibility(manifest)

    def local_history_runs(self, limit: int) -> list[dict[str, Any]]:
        artifact_names = ("summary.json", "retrieval_metrics.json", "manifest.json")
        runs = [
            run_dir
            for run_dir in self.list_run_dirs()
            if any((run_dir / name).exists() for name in artifact_names)
        ][:limit]
        result_runs = []
        for run_dir in runs:
            summary = self.read_summary(run_dir)
            retrieval = self.read_retrieval_metrics(run_dir)
            manifest_data = self.read_json_if_exists(run_dir / "manifest.json")
            manifest = manifest_data if isinstance(manifest_data, dict) else {}
            result_runs.append(
                project_history_run(
                    run_dir.name,
                    summary=summary,
                    retrieval=retrieval,
                    manifest=manifest,
                )
            )
        return cast(list[dict[str, Any]], sanitize_artifact_value(result_runs))

    @staticmethod
    def aggregate_history_summary(runs: list[dict[str, Any]]) -> dict[str, Any]:
        return project_history_summary(runs)

    def load_run_payload(self, run_dir: Path) -> dict[str, Any]:
        result: dict[str, Any] = {"run_dir": str(run_dir.name)}

        summary = self.read_json_if_exists(run_dir / "summary.json")
        step_metrics = self.read_json_if_exists(run_dir / "step_metrics.json")
        retrieval_metrics = self.read_json_if_exists(run_dir / "retrieval_metrics.json")
        manifest = self.read_json_if_exists(run_dir / "manifest.json")

        result["artifact_compatibility"] = self.artifact_compatibility(manifest)
        # A recognized artifact format is not a verified semantic identity.
        result["comparable"] = comparison_policy()["comparable"]
        if isinstance(summary, dict) and summary:
            result["summary"] = summary
        if isinstance(step_metrics, dict) and step_metrics:
            result["step_metrics"] = step_metrics
        if isinstance(retrieval_metrics, dict) and retrieval_metrics:
            result["retrieval_metrics"] = retrieval_metrics
        if isinstance(manifest, dict) and manifest:
            result["manifest"] = manifest
            experiment_cfg = self.extract_experiment_config(manifest)
            if experiment_cfg:
                result["experiment_config"] = {
                    "ingestion": experiment_cfg.get("ingestion"),
                    "retrieval": experiment_cfg.get("retrieval"),
                    "metadata": experiment_cfg.get("metadata"),
                }
        result["failed_thresholds"] = self.read_failed_thresholds(run_dir)
        return cast(dict[str, Any], sanitize_artifact_value(result))

    def load_latest_evaluation(self) -> dict[str, Any]:
        run_dir = self.get_latest_run_dir()
        if run_dir is None:
            raise ArtifactNotFoundError("No evaluation runs found")
        return self.load_run_payload(run_dir)

    def resolve_run_dir(self, run_dir_name: str | None) -> Path:
        """Resolve an optional run selection strictly inside the evaluation root."""
        return self._reader.resolve_run_dir(run_dir_name)

    def load_evaluation_run(self, run_dir_name: str) -> dict[str, Any]:
        target_dir = self.resolve_run_dir(run_dir_name)
        return self.load_run_payload(target_dir)

    def load_ablation_results(self) -> dict[str, Any]:
        run_dir = self.get_latest_existing_run_dir()
        if run_dir is None:
            raise ArtifactNotFoundError("No evaluation runs found")

        candidate_paths = [run_dir / "ablation_results.json", run_dir / "retrieval_ablations.json"]
        ablation_path = next((path for path in candidate_paths if path.exists()), None)
        if ablation_path is None:
            return {"ablation_runs": [], "message": "No ablation results available"}

        payload = self.read_json_if_exists(ablation_path)
        if not payload and ablation_path.exists() and ablation_path.stat().st_size > 0:
            raise MalformedArtifactError("Failed to load ablation results")
        return self.normalize_ablation_payload(payload)

    def load_full_ablation_results(self) -> dict[str, Any]:
        ablation_dir = self._comprehensive_ablation_dir
        if not ablation_dir.exists():
            return {"runs": [], "message": "No ablation results available"}

        min_clean_run_date = "20260404"
        runs = []
        for run_dir in sorted(ablation_dir.iterdir()):
            if not run_dir.is_dir():
                continue
            run_prefix = run_dir.name.split("T", 1)[0]
            if len(run_prefix) != 8 or not run_prefix.isdigit() or run_prefix < min_clean_run_date:
                continue

            manifest_path = run_dir / "manifest.json"
            metrics_path = run_dir / "retrieval_metrics.json"
            if not manifest_path.exists() or not metrics_path.exists():
                continue

            manifest = self.read_json_if_exists(manifest_path)
            metrics = self.read_json_if_exists(metrics_path)
            if not isinstance(manifest, dict) or not isinstance(metrics, dict):
                logger.warning("Failed to load run %s", run_dir.name)
                continue

            variant = manifest.get("experiment", {}).get("variant") or manifest.get("variant_name")
            if not variant:
                parts = run_dir.name.split("Z_", 1)
                variant = parts[1] if len(parts) > 1 else run_dir.name

            idx_stats = manifest.get("index_preparation", {}).get("indexing_stats", {})
            runs.append(
                {
                    "variant": variant,
                    "run_dir": run_dir.name,
                    "chunks_attempted": idx_stats.get("attempted"),
                    "chunks_inserted": idx_stats.get("inserted"),
                    "chunks_duplicate": idx_stats.get("skipped_duplicate_content"),
                    "ndcg_at_k": metrics.get("ndcg_at_k"),
                    "mrr": metrics.get("mrr"),
                    "hit_rate_at_k": metrics.get("hit_rate_at_k"),
                    "precision_at_k": metrics.get("precision_at_k"),
                    "recall_at_k": metrics.get("recall_at_k"),
                    "latency_p50_ms": metrics.get("latency_p50_ms"),
                }
            )

        return project_full_ablation(runs)

    def _load_step_stage(self, run_dir: str | None, stage: str) -> tuple[Path, bool, Any]:
        target_dir = self.resolve_run_dir(run_dir)
        step_metrics = self.read_json_if_exists(target_dir / "step_metrics.json")
        if not isinstance(step_metrics, dict) or not step_metrics:
            raise ArtifactNotFoundError("Step metrics not found")
        if stage not in step_metrics:
            return target_dir, False, None
        return target_dir, True, step_metrics[stage]

    def load_step_records(
        self, stage: str, limit: int, run_dir: str | None = None
    ) -> dict[str, Any]:
        target_dir, present, stage_data = self._load_step_stage(run_dir, stage)
        if not present:
            stage_data = {}
        records = stage_data.get("records", []) if isinstance(stage_data, dict) else []
        return {
            "stage": stage,
            "run_dir": target_dir.name,
            "records": records[:limit],
            "total_count": len(records),
        }

    def load_l6_records(self, limit: int, run_dir: str | None = None) -> dict[str, Any]:
        target_dir = self.resolve_run_dir(run_dir)
        l6_rows_path = target_dir / "l6_answer_quality.jsonl"
        if not l6_rows_path.exists():
            raise ArtifactNotFoundError("L6 answer quality records not found")

        # Stream the file with bounded line framing so a small page never loads
        # the whole artifact or an unterminated oversized line; keep valid
        # records up to ``limit`` and skip malformed/oversized lines safely.
        records: list[Any] = []
        total_count = 0
        malformed_count = 0
        with l6_rows_path.open(encoding="utf-8") as handle:
            while True:
                line, oversized, at_eof = _read_bounded_jsonl_line(handle, _MAX_JSONL_RECORD_CHARS)
                if at_eof:
                    break
                if oversized:
                    total_count += 1
                    malformed_count += 1
                    logger.warning("Skipping oversized L6 record in %s", target_dir.name)
                    continue
                if line is None:
                    continue
                total_count += 1
                try:
                    record = json.loads(line)
                except json.JSONDecodeError:
                    malformed_count += 1
                    logger.warning("Skipping malformed L6 record in %s", target_dir.name)
                    continue
                if len(records) < limit:
                    records.append(record)
        return {
            "run_dir": target_dir.name,
            "records": records,
            "total_count": total_count,
            "malformed_count": malformed_count,
        }

    def load_step_metrics(self, stage: str, run_dir: str | None = None) -> dict[str, Any]:
        target_dir, present, stage_metrics = self._load_step_stage(run_dir, stage)
        if not present:
            raise ArtifactNotFoundError("Stage not found in metrics")
        if not isinstance(stage_metrics, dict):
            raise MalformedArtifactError("Stage metrics are malformed")
        return {**stage_metrics, "run_dir": target_dir.name}

    def load_answer_quality_details(self, run_dir_name: str) -> dict[str, Any]:
        target_dir = self.resolve_run_dir(run_dir_name)

        results_path = target_dir / L6_ANSWER_QUALITY_ROWS
        if not results_path.exists():
            raise ArtifactNotFoundError("Answer quality results not found for this run")

        results = []
        for line in results_path.read_text(encoding="utf-8").strip().split("\n"):
            if not line:
                continue
            try:
                results.append(json.loads(line))
            except Exception as exc:
                logger.debug("Failed to parse L6 result line: %s", exc)
        return {"run_dir": run_dir_name, "results": results}
