"""Response models for the read-only experiment inspection endpoints."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel


class ExperimentConfigEntry(BaseModel):
    file: str
    experiment_id: str
    name: str
    description: str | None = None
    variant_count: int
    primary_metric: str | None = None
    has_results: bool
    availability: str
    error: str | None = None


class ExperimentReportEntry(BaseModel):
    file: str
    report_id: str
    schema_kind: str
    report_sha256: str | None = None
    config_ref: str | None = None
    availability: str
    error: str | None = None
    experiment_name: str | None = None
    timestamp: str | None = None
    winner: Any = None
    any_target_met: bool | None = None


class ExperimentsListResponse(BaseModel):
    configs: list[ExperimentConfigEntry]
    reports: list[ExperimentReportEntry]
