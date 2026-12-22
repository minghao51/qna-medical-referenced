"""Malformed experiment config responses return the 422 error envelope."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI, HTTPException
from starlette.requests import Request

from src.app.routes import experiments
from src.usecases.experiment_artifacts import (
    ExperimentConfigParseError,
    list_configs,
    load_experiment_config,
)
from tests.unit.app.contract_scenarios import AUTH_HEADERS, contract_client


def _request() -> Request:
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/experiments/example/config",
        "headers": [],
        "app": FastAPI(),
    }
    request = Request(scope)
    request.state.request_id = "test-request-id"
    request.state.auth = {"role": "admin"}
    return request


@pytest.mark.parametrize(
    "content",
    [
        pytest.param(b"schema_version: [unclosed\n", id="malformed-yaml"),
        pytest.param(b"schema_version: 1\nmetadata:\n  name: \xff\xfe\n", id="invalid-utf8"),
        pytest.param(b"schema_version: 99\nmetadata:\n  name: bad\n", id="unsupported-version"),
    ],
)
def test_load_experiment_config_raises_typed_error_for_unparseable_config(
    tmp_path: Path, content: bytes
):
    exp_dir = tmp_path / "experiments"
    exp_dir.mkdir()
    (exp_dir / "broken_exp.yaml").write_bytes(content)

    with pytest.raises(ExperimentConfigParseError):
        load_experiment_config("broken_exp", experiments_dir=exp_dir, max_bytes=5 * 1024 * 1024)


@pytest.mark.parametrize(
    "content",
    [
        pytest.param(b"schema_version: [unclosed\n", id="malformed-yaml"),
        pytest.param(b"schema_version: 1\nmetadata:\n  name: \xff\xfe\n", id="invalid-utf8"),
    ],
)
def test_config_route_maps_malformed_config_to_422_detail(
    monkeypatch, tmp_path: Path, content: bytes
):
    exp_dir = tmp_path / "experiments"
    exp_dir.mkdir()
    (exp_dir / "broken_exp.yaml").write_bytes(content)
    monkeypatch.setattr(experiments, "EXPERIMENTS_DIR", exp_dir)

    with pytest.raises(HTTPException) as exc_info:
        experiments.get_experiment_config("broken_exp", _request())

    assert exc_info.value.status_code == 422
    assert exc_info.value.detail == "Experiment config unavailable"


@pytest.mark.parametrize(
    "content",
    [
        pytest.param(b"schema_version: [unclosed\n", id="malformed-yaml"),
        pytest.param(b"schema_version: 1\nmetadata:\n  name: \xff\xfe\n", id="invalid-utf8"),
    ],
)
def test_config_route_returns_422_error_envelope(monkeypatch, tmp_path: Path, content: bytes):
    exp_dir = tmp_path / "experiments"
    exp_dir.mkdir()
    (exp_dir / "broken_exp.yaml").write_bytes(content)
    monkeypatch.setattr(experiments, "EXPERIMENTS_DIR", exp_dir)

    with contract_client(monkeypatch, tmp_path) as client:
        response = client.get("/experiments/broken_exp/config", headers=AUTH_HEADERS)

    assert response.status_code == 422
    body = response.json()
    assert body["detail"] == "Experiment config unavailable"
    assert body["error"]["code"] == "http_error"
    assert body["error"]["status_code"] == 422
    assert body["error"]["request_id"]


def test_config_route_preserves_404_for_missing_outside_and_oversized_configs(
    monkeypatch, tmp_path: Path
):
    exp_dir = tmp_path / "experiments"
    exp_dir.mkdir()
    outside = tmp_path / "outside.yaml"
    outside.write_text("schema_version: 1\n", encoding="utf-8")
    (exp_dir / "linked_exp.yaml").symlink_to(outside)
    (exp_dir / "oversized_exp.yaml").write_bytes(b" " * (5 * 1024 * 1024 + 1))
    monkeypatch.setattr(experiments, "EXPERIMENTS_DIR", exp_dir)

    for name in ("missing_exp", "linked_exp", "oversized_exp"):
        with pytest.raises(HTTPException) as exc_info:
            experiments.get_experiment_config(name, _request())
        assert exc_info.value.status_code == 404
        assert exc_info.value.detail == "Experiment config not found"


def test_list_configs_still_reports_malformed_config_entry(monkeypatch, tmp_path: Path):
    exp_dir = tmp_path / "experiments"
    exp_dir.mkdir()
    (exp_dir / "broken_exp.yaml").write_bytes(b"schema_version: 1\nmetadata:\n  name: \xff\n")

    configs = list_configs(experiments_dir=exp_dir, max_bytes=5 * 1024 * 1024, reports=[])

    assert len(configs) == 1
    assert configs[0]["experiment_id"] == "broken_exp"
    assert configs[0]["availability"] == "error"
    assert configs[0]["error"] == "malformed_config"
