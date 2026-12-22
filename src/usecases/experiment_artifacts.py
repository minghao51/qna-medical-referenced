"""Bounded reads and projections for experiment configs and archived reports.

This is the application boundary behind ``src.app.routes.experiments``. Every
root directory and byte cap is passed in explicitly by the route handlers from
their module constants so tests keep patching the route module.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from src.config.paths import PROJECT_ROOT
from src.experiments.config import load_experiment_file
from src.infra.storage.bounded_files import read_confined_bytes, sha256_hex

logger = logging.getLogger(__name__)

EXPERIMENTS_DIR = PROJECT_ROOT / "experiments"
OUTPUTS_DIR = EXPERIMENTS_DIR / "outputs"
_MAX_FILE_BYTES = 5 * 1024 * 1024
_KNOWN_CONFIG_REFS = {"medical_semantic_chunking_exp": "medical_semantic_exp"}
_REPORT_BY_CONFIG = {config: report for report, config in _KNOWN_CONFIG_REFS.items()}
_EXPERIMENT_NAME_RE = re.compile(r"^[A-Za-z0-9_-][A-Za-z0-9._-]*$")


class ExperimentConfigParseError(Exception):
    """A config file could not be decoded, parsed, or normalized."""


_PARSE_ERRORS = (
    UnicodeDecodeError,
    yaml.YAMLError,
    ValueError,
    TypeError,
    AttributeError,
    KeyError,
    OverflowError,
)


def _parse_experiment_config(path: Path, raw: bytes) -> dict[str, Any]:
    try:
        return load_experiment_file(path, raw_text=raw.decode("utf-8"))
    except _PARSE_ERRORS as exc:
        raise ExperimentConfigParseError(str(exc)) from exc


@dataclass(frozen=True)
class ReportRead:
    """One report file after bounded read, digest, JSON parse and schema check."""

    report_id: str
    raw: bytes | None
    problem: str | None
    payload: Any
    parsed: bool
    schema_kind: str | None
    report_sha256: str | None


def _safe_file(path: Path, root: Path) -> bool:
    try:
        return path.resolve().is_file() and path.resolve().is_relative_to(root.resolve())
    except (OSError, RuntimeError):
        return False


def _read_bounded(path: Path, root: Path, max_bytes: int) -> tuple[bytes | None, str | None]:
    result = read_confined_bytes(path, root=root, max_bytes=max_bytes)
    if result.problem == "too_large":
        return None, "oversized"
    if result.problem == "missing" and _safe_file(path, root):
        # Preserve the historical distinction for an existing confined file
        # whose open/read failed with an OSError.
        return None, "unavailable"
    if result.problem is not None or result.data is None:
        return None, "missing"
    return result.data, None


def _report_schema(data: Any) -> str | None:
    if not isinstance(data, dict) or not isinstance(data.get("experiment_name"), str):
        return None
    if not isinstance(data.get("winner"), (dict, type(None))):
        return None
    if not isinstance(data.get("any_target_met"), (bool, type(None))):
        return None
    if not isinstance(data.get("timestamp"), str):
        return None
    for key, expected in (("baseline", dict), ("variants", list), ("config", dict)):
        if not isinstance(data.get(key), expected):
            return None
    return "legacy_feature_addition"


def read_report(report_id: str, *, outputs_dir: Path, max_bytes: int) -> ReportRead:
    """Read, hash, parse and classify one archived report (shared by list and detail)."""
    path = outputs_dir / f"{report_id}_report.json"
    raw, problem = _read_bounded(path, outputs_dir, max_bytes)
    if raw is None:
        return ReportRead(
            report_id=report_id,
            raw=None,
            problem=problem,
            payload=None,
            parsed=False,
            schema_kind=None,
            report_sha256=None,
        )
    report_sha256 = sha256_hex(raw)
    try:
        payload = json.loads(raw)
    except (UnicodeDecodeError, json.JSONDecodeError):
        return ReportRead(
            report_id=report_id,
            raw=raw,
            problem=problem,
            payload=None,
            parsed=False,
            schema_kind=None,
            report_sha256=report_sha256,
        )
    return ReportRead(
        report_id=report_id,
        raw=raw,
        problem=problem,
        payload=payload,
        parsed=True,
        schema_kind=_report_schema(payload),
        report_sha256=report_sha256,
    )


def report_entry(report_id: str, *, outputs_dir: Path, max_bytes: int) -> dict[str, Any]:
    """Listing projection of one report; availability and error keys stay explicit."""
    entry: dict[str, Any] = {
        "file": f"outputs/{report_id}_report.json",
        "report_id": report_id,
        "schema_kind": "unsupported",
        "report_sha256": None,
        "config_ref": _KNOWN_CONFIG_REFS.get(report_id),
        "availability": "unavailable",
    }
    if not _EXPERIMENT_NAME_RE.fullmatch(report_id):
        entry["error"] = "invalid_report_id"
        return entry
    report = read_report(report_id, outputs_dir=outputs_dir, max_bytes=max_bytes)
    if report.raw is None:
        entry["error"] = report.problem or "unavailable"
        return entry
    entry["report_sha256"] = report.report_sha256
    if not report.parsed:
        entry["error"] = "malformed"
        return entry
    if report.schema_kind is None:
        entry["availability"] = "unsupported"
        return entry
    data = report.payload
    winner = data.get("winner")
    entry.update(
        schema_kind=report.schema_kind,
        availability="available",
        experiment_name=data.get("experiment_name", report_id),
        timestamp=data.get("timestamp", ""),
        winner=winner.get("name") if isinstance(winner, dict) else None,
        any_target_met=data.get("any_target_met"),
    )
    return entry


def _find_yaml_configs(experiments_dir: Path) -> list[Path]:
    if not experiments_dir.is_dir():
        return []
    roots = [experiments_dir, experiments_dir / "v1"]
    return [
        child
        for root in roots
        if root.is_dir()
        for child in sorted(root.iterdir())
        if child.suffix in (".yaml", ".yml")
        and _EXPERIMENT_NAME_RE.fullmatch(child.stem)
        and _safe_file(child, experiments_dir)
    ]


def _find_output_reports(outputs_dir: Path) -> list[Path]:
    if not outputs_dir.is_dir():
        return []
    return [
        child
        for child in sorted(outputs_dir.iterdir())
        if child.suffix == ".json" and child.name.endswith("_report.json")
    ]


def _associated_report_ids(config_id: str) -> set[str]:
    alias = _REPORT_BY_CONFIG.get(config_id)
    return {config_id, alias} if alias else {config_id}


def _config_entry(
    path: Path, reports: dict[str, dict[str, Any]], *, experiments_dir: Path, max_bytes: int
) -> dict[str, Any]:
    experiment_id = path.stem
    entry: dict[str, Any] = {
        "file": str(path.relative_to(experiments_dir)),
        "experiment_id": experiment_id,
        "name": experiment_id,
        "description": "",
        "variant_count": 0,
        "primary_metric": None,
        "has_results": any(
            reports.get(report_id, {}).get("availability") == "available"
            for report_id in _associated_report_ids(experiment_id)
        ),
        "availability": "error",
    }
    raw, problem = _read_bounded(path, experiments_dir, max_bytes)
    if raw is None:
        entry["error"] = problem or "unavailable"
        return entry
    try:
        parsed = load_experiment_file(path, raw_text=raw.decode("utf-8"))
    except Exception:
        logger.warning("Failed to parse experiment config %s", experiment_id)
        entry["error"] = "malformed_config"
        return entry
    metadata = parsed.get("metadata", {})
    evaluation = parsed.get("evaluation", {})
    entry.update(
        name=metadata.get("name", experiment_id),
        description=metadata.get("description", ""),
        variant_count=len(parsed.get("variants", [])),
        primary_metric=evaluation.get("primary_metric"),
        availability="available",
    )
    return entry


def list_reports(*, outputs_dir: Path, max_bytes: int) -> list[dict[str, Any]]:
    """All archived output reports projected for the experiment listing."""
    return [
        report_entry(
            path.name.removesuffix("_report.json"),
            outputs_dir=outputs_dir,
            max_bytes=max_bytes,
        )
        for path in _find_output_reports(outputs_dir)
    ]


def list_configs(
    *,
    experiments_dir: Path,
    max_bytes: int,
    reports: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """All discovered experiment YAML configs projected for the experiment listing."""
    reports_by_id = {entry["report_id"]: entry for entry in reports}
    return [
        _config_entry(
            path,
            reports_by_id,
            experiments_dir=experiments_dir,
            max_bytes=max_bytes,
        )
        for path in _find_yaml_configs(experiments_dir)
    ]


def load_experiment_config(
    experiment_name: str, *, experiments_dir: Path, max_bytes: int
) -> dict[str, Any] | None:
    """Return the first parseable config for ``experiment_name``, or ``None``.

    Missing, outside-root and oversized configs return ``None`` (404 at the
    route). Decode/parse/normalization failures raise
    :class:`ExperimentConfigParseError` so the route can map them to 422.
    """
    for path in [
        experiments_dir / f"{experiment_name}.yaml",
        experiments_dir / f"{experiment_name}.yml",
        experiments_dir / "v1" / f"{experiment_name}.yaml",
        experiments_dir / "v1" / f"{experiment_name}.yml",
    ]:
        raw, _ = _read_bounded(path, experiments_dir, max_bytes)
        if raw is None:
            continue
        return _parse_experiment_config(path, raw)
    return None
