"""Read-only experiment config and archived-report inspection endpoints."""

from typing import Any, cast

from fastapi import APIRouter, HTTPException, Request

from src.app.dependencies import require_authenticated_request
from src.app.schemas.experiments import ExperimentsListResponse
from src.usecases.experiment_artifacts import (
    _EXPERIMENT_NAME_RE,
    _KNOWN_CONFIG_REFS,
    _MAX_FILE_BYTES,
    EXPERIMENTS_DIR,
    OUTPUTS_DIR,
    ExperimentConfigParseError,
    list_configs,
    list_reports,
    load_experiment_config,
    read_report,
)

router = APIRouter()


def _validate_experiment_name(name: str) -> None:
    if not name or name in {".", ".."} or not _EXPERIMENT_NAME_RE.fullmatch(name):
        raise HTTPException(
            status_code=400,
            detail="Invalid experiment name. Only alphanumeric characters, dots, underscores, and hyphens are allowed.",
        )


@router.get(
    "/experiments",
    response_model=ExperimentsListResponse,
    response_model_exclude_unset=True,
    summary="List experiment configs and output reports",
)
def list_experiments(request: Request) -> dict[str, Any]:
    require_authenticated_request(request)
    reports = list_reports(outputs_dir=OUTPUTS_DIR, max_bytes=_MAX_FILE_BYTES)
    configs = list_configs(
        experiments_dir=EXPERIMENTS_DIR,
        max_bytes=_MAX_FILE_BYTES,
        reports=reports,
    )
    return {"configs": configs, "reports": reports}


@router.get("/experiments/{experiment_name}/results", summary="Get experiment results")
def get_experiment_results(experiment_name: str, request: Request) -> dict[str, Any]:
    require_authenticated_request(request)
    _validate_experiment_name(experiment_name)
    report = read_report(
        experiment_name,
        outputs_dir=OUTPUTS_DIR,
        max_bytes=_MAX_FILE_BYTES,
    )
    if report.raw is None:
        if report.problem in {"missing", "unavailable"}:
            raise HTTPException(status_code=404, detail="Report not found")
        if report.problem:
            raise HTTPException(status_code=422, detail="Report unavailable")
        raise HTTPException(status_code=404, detail="Report not found")
    if not report.parsed:
        raise HTTPException(status_code=422, detail="Report unavailable")
    if report.schema_kind is None:
        raise HTTPException(status_code=422, detail="Report schema unsupported")
    data = cast(dict[str, Any], report.payload)
    data["_artifact"] = {
        "report_id": experiment_name,
        "report_sha256": report.report_sha256,
        "schema_kind": report.schema_kind,
        "availability": "available",
        "config_ref": _KNOWN_CONFIG_REFS.get(experiment_name),
        "config_binding": (
            "explicit_archive_association" if experiment_name in _KNOWN_CONFIG_REFS else None
        ),
        "case_records_availability": "not_exposed_by_report_api",
        "comparable": False,
    }
    return data


@router.get("/experiments/{experiment_name}/config", summary="Get parsed experiment config")
def get_experiment_config(experiment_name: str, request: Request) -> dict[str, Any]:
    require_authenticated_request(request)
    _validate_experiment_name(experiment_name)
    try:
        parsed = load_experiment_config(
            experiment_name,
            experiments_dir=EXPERIMENTS_DIR,
            max_bytes=_MAX_FILE_BYTES,
        )
    except ExperimentConfigParseError:
        raise HTTPException(status_code=422, detail="Experiment config unavailable") from None
    if parsed is None:
        raise HTTPException(status_code=404, detail="Experiment config not found")
    return parsed
