"""Focused tests for the contract capture/compare support helpers."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from tests.unit.app.contract_capture import (
    VOLATILE_SENTINEL,
    Request,
    capture,
    compare,
)


class _FakeResponse:
    def __init__(self, status_code: int, body: dict):
        self.status_code = status_code
        self._body = body
        self.text = ""

    def json(self) -> dict:
        return self._body


class _FakeClient:
    def __init__(self, response: _FakeResponse):
        self._response = response
        self.calls: list[tuple[str, str, dict | None, object]] = []

    def request(self, method: str, path: str, *, headers=None, json=None):
        self.calls.append((method, path, headers, json))
        return self._response


def test_capture_returns_canonical_status_and_body():
    client = _FakeClient(_FakeResponse(200, {"b": 1, "a": {"d": 2, "c": 3}}))

    result = capture(
        client,
        [Request(key="scenario", path="/thing", headers={"X-API-Key": "k"})],
    )

    assert result == {"scenario": {"status": 200, "json": {"a": {"c": 3, "d": 2}, "b": 1}}}
    assert list(result["scenario"]["json"]) == ["a", "b"]
    assert client.calls == [("GET", "/thing", {"X-API-Key": "k"}, None)]


def test_compare_catches_omitted_key_when_baseline_value_is_null():
    baseline = {
        "scenarios": {
            "s": {"status": 200, "json": {"outer": {"present": None}}},
        },
        "volatile_fields": [],
    }
    current = {"s": {"status": 200, "json": {"outer": {}}}}

    with pytest.raises(AssertionError, match=r"s\.outer\.present: key omitted"):
        compare(current, baseline)


def test_compare_catches_status_change():
    baseline = {"scenarios": {"s": {"status": 200, "json": {}}}, "volatile_fields": []}
    current = {"s": {"status": 404, "json": {}}}

    with pytest.raises(AssertionError, match="status changed"):
        compare(current, baseline)


def test_compare_excludes_only_named_volatile_fields():
    baseline = {
        "volatile_fields": ["request_id"],
        "scenarios": {
            "error": {
                "status": 404,
                "json": {
                    "detail": "missing",
                    "error": {"request_id": VOLATILE_SENTINEL, "code": "http_error"},
                },
            }
        },
    }
    current = {
        "error": {
            "status": 404,
            "json": {
                "detail": "missing",
                "error": {"request_id": "different-uuid", "code": "http_error"},
            },
        }
    }
    compare(current, baseline)

    current["error"]["json"]["detail"] = "changed"
    with pytest.raises(AssertionError, match="JSON body changed"):
        compare(current, baseline)

    del current["error"]["json"]["detail"]
    with pytest.raises(AssertionError, match=r"error\.detail: key omitted"):
        compare(current, baseline)


def test_compare_keeps_list_order():
    baseline = {
        "volatile_fields": [],
        "scenarios": {"s": {"status": 200, "json": {"items": [{"id": 1}, {"id": 2}]}}},
    }
    current = {"s": {"status": 200, "json": {"items": [{"id": 2}, {"id": 1}]}}}

    with pytest.raises(AssertionError, match="JSON body changed"):
        compare(current, baseline)


def test_capture_extract_and_duplicate_key(monkeypatch):
    response = SimpleNamespace(status_code=200, text='data: {"done": true}\n')
    client = SimpleNamespace(request=lambda *args, **kwargs: response)

    def extract(resp):
        return {"done": True, "request_id": "abc"}

    result = capture(
        client,
        [Request(key="sse", path="/chat", method="POST", extract=extract)],
        volatile_fields=["request_id"],
    )
    assert result == {
        "sse": {"status": 200, "json": {"done": True, "request_id": VOLATILE_SENTINEL}}
    }

    with pytest.raises(ValueError, match="duplicate scenario key"):
        capture(
            client,
            [
                Request(key="dup", path="/one", extract=extract),
                Request(key="dup", path="/two", extract=extract),
            ],
        )
