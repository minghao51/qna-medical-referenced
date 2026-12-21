"""Run-scoped artifact discovery, selection and file reads."""

from __future__ import annotations

import json
import logging
from functools import lru_cache
from pathlib import Path
from typing import Any

from src.core.exceptions import ArtifactNotFoundError, InvalidArtifactSelectionError

logger = logging.getLogger(__name__)


class InvalidRunDirectoryError(InvalidArtifactSelectionError):
    """An explicit run selection was not a confined evaluation-run name."""


@lru_cache(maxsize=256)
def _read_json_cached(path_str: str, mtime_ns: int, size: int) -> Any:
    del mtime_ns, size
    try:
        return json.loads(Path(path_str).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        raise


class RunArtifactReader:
    """Run discovery, confinement and artifact-file reads under one evaluation root."""

    def __init__(self, evals_dir: Path, latest_pointer: Path) -> None:
        self._evals_dir = evals_dir
        self._latest_pointer = latest_pointer

    def list_run_dirs(self) -> list[Path]:
        if not self._evals_dir.exists():
            return []
        return sorted(
            [
                path
                for path in self._evals_dir.iterdir()
                if path.is_dir() and "_" in path.name and path.name[0].isdigit()
            ],
            reverse=True,
        )

    def read_json_if_exists(self, path: Path) -> Any:
        if not path.exists():
            return {}
        try:
            stat = path.stat()
            return _read_json_cached(str(path.resolve()), stat.st_mtime_ns, stat.st_size)
        except Exception as exc:
            logger.warning("Failed to read JSON from %s: %s", path, exc)
            return {}

    def read_retrieval_metrics(self, run_dir: Path) -> dict[str, Any]:
        retrieval = self.read_json_if_exists(run_dir / "retrieval_metrics.json")
        return retrieval if isinstance(retrieval, dict) else {}

    def read_summary(self, run_dir: Path) -> dict[str, Any]:
        summary = self.read_json_if_exists(run_dir / "summary.json")
        return summary if isinstance(summary, dict) else {}

    def is_valid_local_run(self, run_dir: Path) -> bool:
        if not (run_dir / "summary.json").exists():
            return False
        if not (run_dir / "retrieval_metrics.json").exists():
            return False
        retrieval = self.read_retrieval_metrics(run_dir)
        query_count = retrieval.get("query_count")
        return isinstance(query_count, (int, float)) and query_count > 0

    def get_latest_run_dir(self) -> Path | None:
        if self._latest_pointer.exists():
            run_dir = Path(self._latest_pointer.read_text(encoding="utf-8").strip())
            if run_dir.exists() and self.is_valid_local_run(run_dir):
                return run_dir
        for run_dir in self.list_run_dirs():
            if self.is_valid_local_run(run_dir):
                return run_dir
        return None

    def get_latest_existing_run_dir(self) -> Path | None:
        if self._latest_pointer.exists():
            run_dir = Path(self._latest_pointer.read_text(encoding="utf-8").strip())
            if run_dir.exists():
                return run_dir
        runs = self.list_run_dirs()
        return runs[0] if runs else None

    def read_failed_thresholds(self, run_dir: Path) -> list[dict[str, Any]]:
        summary = self.read_summary(run_dir)
        explicit = summary.get("failed_thresholds")
        if isinstance(explicit, list):
            return [item for item in explicit if isinstance(item, dict)]

        step_findings = self.read_json_if_exists(run_dir / "step_findings.json")
        findings: list[dict[str, Any]] = step_findings if isinstance(step_findings, list) else []
        threshold_findings = []
        for finding in findings:
            if not isinstance(finding, dict):
                continue
            if finding.get("stage") != "threshold":
                continue
            threshold_findings.append(
                {
                    "metric": finding.get("metric"),
                    "value": finding.get("value"),
                    "threshold_op": finding.get("threshold_op"),
                    "threshold_value": finding.get("threshold_value"),
                    "message": finding.get("message"),
                    "severity": finding.get("severity"),
                }
            )
        return threshold_findings

    def resolve_run_dir(self, run_dir_name: str | None) -> Path:
        """Resolve an optional run selection strictly inside the evaluation root.

        No argument selects the latest valid run, as before. An explicit run is
        confined to one directory name under ``_evals_dir``; traversal, separators,
        dot-only names and symlink escapes are rejected instead of falling back.
        """
        if run_dir_name is None:
            run_dir = self.get_latest_run_dir()
            if run_dir is None:
                raise ArtifactNotFoundError("No evaluation runs found")
            return run_dir

        name = str(run_dir_name).strip()
        if (
            not name
            or name in {".", ".."}
            or "\x00" in name
            or "/" in name
            or "\\" in name
            or Path(name).name != name
        ):
            raise InvalidRunDirectoryError("Invalid run directory identifier")

        try:
            root = self._evals_dir.resolve()
            candidate = (root / name).resolve()
        except (OSError, RuntimeError) as exc:
            raise InvalidRunDirectoryError("Invalid run directory identifier") from exc
        if candidate.parent != root or candidate.name != name:
            raise InvalidRunDirectoryError("Invalid run directory identifier")
        if not candidate.is_dir():
            raise ArtifactNotFoundError(f"Run directory not found: {name}")
        return candidate
