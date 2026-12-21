"""HTTP contract capture and canonical comparison helpers.

A captured response is ``{"status": int, "json": <canonical body>}``. Canonical
JSON sorts object keys and keeps list order. Volatile values named by the
fixture (for example ``request_id`` in error envelopes) are replaced by an
explicit sentinel; no other value is normalized before comparison.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

VOLATILE_SENTINEL = "<volatile>"

CapturedResponse = dict[str, Any]


@dataclass(frozen=True)
class Request:
    """One HTTP request to capture under a stable scenario key."""

    key: str
    path: str
    method: str = "GET"
    headers: Mapping[str, str] | None = None
    json: Any = None
    extract: Callable[[Any], Any] | None = None


def capture(
    client: Any,
    requests: Sequence[Request],
    *,
    volatile_fields: Iterable[str] = (),
) -> dict[str, CapturedResponse]:
    """Issue each request and return its status and canonical JSON body."""
    volatile = tuple(volatile_fields)
    captured: dict[str, CapturedResponse] = {}
    for request in requests:
        if request.key in captured:
            raise ValueError(f"duplicate scenario key: {request.key!r}")
        response = client.request(
            request.method,
            request.path,
            headers=dict(request.headers) if request.headers else None,
            json=request.json,
        )
        if request.extract is not None:
            body = request.extract(response)
        else:
            try:
                body = response.json()
            except ValueError as exc:
                raise AssertionError(
                    f"{request.key}: response ({response.status_code}) is not JSON: "
                    f"{response.text[:200]!r}"
                ) from exc
        normalized = _canonicalize(_apply_volatile(body, volatile))
        captured[request.key] = {"status": response.status_code, "json": normalized}
    return captured


def compare(
    current: Mapping[str, Any],
    baseline: Mapping[str, Any],
) -> None:
    """Assert status, key presence and canonical JSON equality for every scenario."""
    baseline_scenarios, volatile_fields = _unpack_fixture(baseline)
    current_scenarios, _ = _unpack_fixture(current)

    missing = sorted(set(baseline_scenarios) - set(current_scenarios))
    unexpected = sorted(set(current_scenarios) - set(baseline_scenarios))
    assert not missing, f"missing scenarios: {missing}"
    assert not unexpected, f"unexpected scenarios: {unexpected}"

    for key in baseline_scenarios:
        expected_response = baseline_scenarios[key]
        actual_response = current_scenarios[key]
        assert isinstance(expected_response, Mapping), f"{key}: baseline response must be an object"
        assert isinstance(actual_response, Mapping), f"{key}: current response must be an object"
        assert "status" in actual_response, f"{key}: current response missing 'status'"
        assert "json" in actual_response, f"{key}: current response missing 'json'"
        assert "status" in expected_response, f"{key}: baseline response missing 'status'"
        assert "json" in expected_response, f"{key}: baseline response missing 'json'"

        assert actual_response["status"] == expected_response["status"], (
            f"{key}: status changed: baseline={expected_response['status']!r} "
            f"current={actual_response['status']!r}"
        )

        expected_body = expected_response["json"]
        actual_body = actual_response["json"]
        _assert_key_presence(actual_body, expected_body, path=key)

        expected_canonical = _canonicalize(_apply_volatile(expected_body, volatile_fields))
        actual_canonical = _canonicalize(_apply_volatile(actual_body, volatile_fields))
        assert _canonical_json(actual_canonical) == _canonical_json(expected_canonical), (
            f"{key}: JSON body changed\n"
            f"baseline: {_canonical_json(expected_canonical)}\n"
            f"current:  {_canonical_json(actual_canonical)}"
        )


def load_fixture(path: Path) -> dict[str, Any]:
    data = json.loads(path.read_text(encoding="utf-8"))
    assert isinstance(data, dict)
    return data


def write_fixture(
    path: Path,
    captured: Mapping[str, CapturedResponse],
    *,
    volatile_fields: Iterable[str],
) -> None:
    payload = {
        "volatile_fields": sorted(set(volatile_fields)),
        "scenarios": captured,
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def _unpack_fixture(
    payload: Mapping[str, Any],
) -> tuple[dict[str, Any], tuple[str, ...]]:
    if (
        isinstance(payload, Mapping)
        and isinstance(payload.get("scenarios"), Mapping)
        and "volatile_fields" in payload
    ):
        volatile = payload.get("volatile_fields") or ()
        return dict(payload["scenarios"]), tuple(str(field) for field in volatile)
    return dict(payload), ()


def _canonicalize(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(key): _canonicalize(value[key]) for key in sorted(value, key=str)}
    if isinstance(value, list):
        return [_canonicalize(item) for item in value]
    return value


def _apply_volatile(
    value: Any,
    volatile_fields: Iterable[str],
    prefix: str = "",
) -> Any:
    fields = set(volatile_fields)
    if not fields:
        return value
    if isinstance(value, dict):
        normalized: dict[str, Any] = {}
        for raw_key in sorted(value, key=str):
            key = str(raw_key)
            path = f"{prefix}.{key}" if prefix else key
            item = value[raw_key]
            if key in fields or path in fields:
                normalized[key] = VOLATILE_SENTINEL
            else:
                normalized[key] = _apply_volatile(item, fields, path)
        return normalized
    if isinstance(value, list):
        list_prefix = f"{prefix}[]" if prefix else "[]"
        return [_apply_volatile(item, fields, list_prefix) for item in value]
    return value


def _assert_key_presence(current: Any, baseline: Any, *, path: str) -> None:
    if isinstance(baseline, dict):
        assert isinstance(current, dict), (
            f"{path}: expected JSON object, got {type(current).__name__}"
        )
        for key in sorted(baseline, key=str):
            assert key in current, (
                f"{path}.{key}: key omitted (baseline value was {baseline[key]!r})"
            )
        for key in sorted(baseline, key=str):
            _assert_key_presence(current[key], baseline[key], path=f"{path}.{key}")
    elif isinstance(baseline, list):
        assert isinstance(current, list), (
            f"{path}: expected JSON list, got {type(current).__name__}"
        )
        assert len(current) == len(baseline), (
            f"{path}: list length changed: baseline={len(baseline)} current={len(current)}"
        )
        for index, (current_item, baseline_item) in enumerate(zip(current, baseline, strict=True)):
            _assert_key_presence(current_item, baseline_item, path=f"{path}[{index}]")


def _canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
