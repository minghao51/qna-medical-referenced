import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from src.app.factory import create_app
from src.app.middleware.auth import APIKeyConfig
from src.app.middleware.rate_limit import RateLimiter
from src.app.security import generate_api_key_record
from src.config import settings
from src.infra.storage.file_chat_history_store import FileChatHistoryStore


def _parse_sse_events(response) -> list[dict]:
    return [json.loads(line[6:]) for line in response.text.split("\n") if line.startswith("data: ")]


class DummyLLMClient:
    def generate(self, prompt: str, context: str) -> str:
        return f"answer:{prompt}:{len(context)}"


def _build_client(
    monkeypatch,
    tmp_path: Path,
    *,
    api_keys: str | None = "secret-key",
    rate_limit: int = 10,
    anonymous_chat_rate_limit: int = 2,
    trust_proxy_headers: bool = False,
    rate_limit_bypass_key_ids: str = "",
    rate_limit_bypass_roles: str = "",
    client_address: tuple[str, int] | None = None,
):
    monkeypatch.setattr("src.app.factory.validate_security_configuration", lambda: None)
    monkeypatch.setattr("src.app.factory.initialize_runtime_index_async", lambda: None)
    monkeypatch.setattr("src.app.middleware.rate_limit.RATE_LIMIT_DB", tmp_path / "rate_limits.db")
    api_config = settings.api.model_dump()
    api_config.update(
        {
            "api_keys": api_keys,
            "api_keys_json": None,
            "session_signing_secret": SecretStr("synthetic-session-signing-secret-for-tests"),
            "anonymous_chat_rate_limit_per_minute": anonymous_chat_rate_limit,
            "chat_session_cookie_name": "chat_session_id",
            "chat_session_cookie_max_age_seconds": 3600,
            "trust_proxy_headers": trust_proxy_headers,
            "rate_limit_bypass_key_ids": rate_limit_bypass_key_ids,
            "rate_limit_bypass_roles": rate_limit_bypass_roles,
        }
    )
    monkeypatch.setattr(settings, "api", SimpleNamespace(**api_config))
    APIKeyConfig.reload()
    app = create_app()
    app.state.llm_client = DummyLLMClient()
    app.state.chat_history_store = FileChatHistoryStore(tmp_path / "chat_history.json")
    monkeypatch.setattr(
        "src.app.middleware.rate_limit.rate_limiter",
        RateLimiter(requests_per_minute=rate_limit),
    )
    # Anonymous limiting is IP-keyed, so callers opt into a fixed client address
    # to keep buckets deterministic between tests that share the SQLite backend.
    if client_address is None:
        return TestClient(app)
    return TestClient(app, client=client_address)


def test_chat_requires_valid_api_key(monkeypatch, tmp_path: Path):
    client = _build_client(monkeypatch, tmp_path)

    missing = client.post("/chat", json={"message": "hello", "session_id": "s1"})
    invalid = client.post(
        "/chat",
        headers={"X-API-Key": "bad-key"},
        json={"message": "hello", "session_id": "s1"},
    )

    assert missing.status_code == 401
    assert invalid.status_code == 403
    assert missing.headers["X-Request-ID"]
    assert missing.json()["error"]["request_id"] == missing.headers["X-Request-ID"]


def test_cors_preflight_on_chat_without_api_key(monkeypatch, tmp_path: Path):
    """CORS is outermost, so preflight succeeds before the API-key middleware."""
    client = _build_client(monkeypatch, tmp_path, api_keys="secret-key")

    response = client.options(
        "/chat",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )

    assert 200 <= response.status_code < 300
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "POST" in response.headers["access-control-allow-methods"]


def test_auth_error_response_carries_cors_headers(monkeypatch, tmp_path: Path):
    """A 401 raised by API-key auth still reaches the browser with CORS headers."""
    client = _build_client(monkeypatch, tmp_path, api_keys="secret-key")

    for method, path in (("POST", "/chat"), ("GET", "/history")):
        response = client.request(
            method,
            path,
            headers={"Origin": "http://localhost:5173"},
            json={"message": "hello"} if method == "POST" else None,
        )

        assert response.status_code == 401, path
        assert response.headers["access-control-allow-origin"] == "http://localhost:5173", path


def test_chat_success_and_rate_limit_headers(monkeypatch, tmp_path: Path):
    async def mock_stream_chat_message(**kwargs):
        yield (
            "ok",
            {
                "done": True,
                "sources": [
                    {"label": "doc", "source": "example.com", "url": "https://example.com"}
                ],
                "pipeline": None,
            },
        )

    monkeypatch.setattr(
        "src.app.routes.chat.stream_chat_message",
        mock_stream_chat_message,
    )
    client = _build_client(monkeypatch, tmp_path, rate_limit=2)

    first = client.post(
        "/chat",
        headers={"X-API-Key": "secret-key"},
        json={"message": "hello", "session_id": "s1"},
    )
    second = client.post(
        "/chat",
        headers={"X-API-Key": "secret-key"},
        json={"message": "hello again", "session_id": "s1"},
    )
    third = client.post(
        "/chat",
        headers={"X-API-Key": "secret-key"},
        json={"message": "blocked", "session_id": "s1"},
    )

    assert first.status_code == 200
    assert first.headers["X-RateLimit-Limit"] == "2"
    assert second.headers["X-RateLimit-Remaining"] == "0"
    assert third.status_code == 429
    assert third.headers["Retry-After"]


def test_rate_limit_bypass_by_key_id(monkeypatch, tmp_path: Path):
    async def mock_stream_chat_message(**kwargs):
        yield ("ok", {"done": True, "sources": [], "pipeline": None})

    monkeypatch.setattr("src.app.routes.chat.stream_chat_message", mock_stream_chat_message)
    client = _build_client(
        monkeypatch,
        tmp_path,
        api_keys="master-key",
        rate_limit=1,
        rate_limit_bypass_key_ids="key-1",
    )

    first = client.post("/chat", headers={"X-API-Key": "master-key"}, json={"message": "hello"})
    second = client.post("/chat", headers={"X-API-Key": "master-key"}, json={"message": "again"})

    assert first.status_code == 200
    assert second.status_code == 200
    assert "X-RateLimit-Limit" not in second.headers


def test_rate_limit_bypass_by_role(monkeypatch, tmp_path: Path):
    async def mock_stream_chat_message(**kwargs):
        yield ("ok", {"done": True, "sources": [], "pipeline": None})

    monkeypatch.setattr("src.app.routes.chat.stream_chat_message", mock_stream_chat_message)
    client = _build_client(
        monkeypatch,
        tmp_path,
        api_keys=None,
        rate_limit=1,
        rate_limit_bypass_roles="master",
    )
    monkeypatch.setattr(
        settings.api,
        "api_keys_json",
        '[{"id":"ops-master","key":"master-key","role":"master","status":"active"}]',
    )
    APIKeyConfig.reload()

    first = client.post("/chat", headers={"X-API-Key": "master-key"}, json={"message": "hello"})
    second = client.post("/chat", headers={"X-API-Key": "master-key"}, json={"message": "again"})

    assert first.status_code == 200
    assert second.status_code == 200
    assert "X-RateLimit-Limit" not in second.headers


def test_chat_accepts_bcrypt_hashed_api_keys_json(monkeypatch, tmp_path: Path):
    async def mock_stream_chat_message(**kwargs):
        yield ("ok", {"done": True, "sources": [], "pipeline": None})

    monkeypatch.setattr("src.app.routes.chat.stream_chat_message", mock_stream_chat_message)
    client = _build_client(
        monkeypatch,
        tmp_path,
        api_keys=None,
        rate_limit=5,
    )
    monkeypatch.setattr(
        settings.api,
        "api_keys_json",
        json.dumps([generate_api_key_record("ops-admin", "secret-key", role="admin")]),
    )
    APIKeyConfig.reload()

    response = client.post("/chat", headers={"X-API-Key": "secret-key"}, json={"message": "hello"})

    assert response.status_code == 200


def test_request_id_preserved_on_http_errors(monkeypatch, tmp_path: Path):
    client = _build_client(monkeypatch, tmp_path)

    response = client.get("/evaluation/steps/not-a-stage", headers={"X-API-Key": "secret-key"})

    assert response.status_code == 400
    assert response.headers["X-Request-ID"]
    body = response.json()
    assert body["error"]["request_id"] == response.headers["X-Request-ID"]


def test_evaluation_ablation_returns_consistent_error(monkeypatch, tmp_path: Path):
    client = _build_client(monkeypatch, tmp_path)
    evals_dir = tmp_path / "evals"
    run_dir = evals_dir / "20260308T101010.123456Z_baseline"
    run_dir.mkdir(parents=True)
    (run_dir / "ablation_results.json").write_text("{bad json", encoding="utf-8")
    monkeypatch.setattr("src.app.routes.evaluation.EVALS_DIR", evals_dir)
    monkeypatch.setattr("src.app.routes.evaluation.LATEST_POINTER", evals_dir / "latest_run.txt")

    response = client.get("/evaluation/ablation", headers={"X-API-Key": "secret-key"})

    assert response.status_code == 500
    assert response.json()["detail"] == "Failed to load ablation results"


def test_anonymous_chat_rate_limit_scoped_by_client_ip(monkeypatch, tmp_path: Path):
    async def mock_stream_chat_message(**kwargs):
        yield (
            "ok",
            {
                "done": True,
                "sources": [
                    {"label": "doc", "source": "example.com", "url": "https://example.com"}
                ],
                "pipeline": None,
            },
        )

    monkeypatch.setattr(
        "src.app.routes.chat.stream_chat_message",
        mock_stream_chat_message,
    )
    client = _build_client(
        monkeypatch,
        tmp_path,
        api_keys=None,
        rate_limit=50,
        anonymous_chat_rate_limit=2,
        client_address=("10.10.0.1", 1234),
    )

    first = client.post("/chat", json={"message": "hello", "session_id": "s1"})
    second = client.post("/chat", json={"message": "again", "session_id": "s1"})
    third = client.post("/chat", json={"message": "blocked", "session_id": "s1"})

    assert first.status_code == 200
    assert second.status_code == 200
    assert third.status_code == 429
    # No anonymous browser cookie is issued any more.
    assert "anon_browser_id" not in first.cookies

    other_ip = TestClient(client.app, client=("10.10.0.2", 1234))
    fresh = other_ip.post("/chat", json={"message": "new client ip", "session_id": "s2"})
    assert fresh.status_code == 200


def test_anonymous_chat_limit_not_bypassable_by_rotating_browser_cookie(
    monkeypatch, tmp_path: Path
):
    """Regression: the old anon_browser_id cookie key let callers rotate past the limit."""

    async def mock_stream_chat_message(**kwargs):
        yield ("ok", {"done": True, "sources": [], "pipeline": None})

    monkeypatch.setattr("src.app.routes.chat.stream_chat_message", mock_stream_chat_message)
    client = _build_client(
        monkeypatch,
        tmp_path,
        api_keys=None,
        rate_limit=50,
        anonymous_chat_rate_limit=2,
        client_address=("10.11.0.1", 1234),
    )

    statuses = []
    for index in range(4):
        # Rotate the (now ignored) cookie on every request, as the bypass did.
        client.cookies.set("anon_browser_id", f"rotated-browser-{index}")
        response = client.post(
            "/chat",
            json={"message": "hello", "session_id": "s1"},
        )
        statuses.append(response.status_code)

    assert statuses == [200, 200, 429, 429]


def test_anonymous_chat_limit_applies_without_any_cookie(monkeypatch, tmp_path: Path):
    """Same client IP and no cookies still hits the anonymous chat limit."""

    async def mock_stream_chat_message(**kwargs):
        yield ("ok", {"done": True, "sources": [], "pipeline": None})

    monkeypatch.setattr("src.app.routes.chat.stream_chat_message", mock_stream_chat_message)
    client = _build_client(
        monkeypatch,
        tmp_path,
        api_keys=None,
        rate_limit=50,
        anonymous_chat_rate_limit=2,
        client_address=("10.12.0.1", 1234),
    )

    statuses = [
        client.post("/chat", json={"message": "hello", "session_id": "s1"}).status_code
        for _ in range(3)
    ]

    assert statuses == [200, 200, 429]


def test_anonymous_chat_uses_forwarded_ip_when_proxy_headers_enabled(monkeypatch, tmp_path: Path):
    async def mock_stream_chat_message(**kwargs):
        yield (
            "ok",
            {
                "done": True,
                "sources": [
                    {"label": "doc", "source": "example.com", "url": "https://example.com"}
                ],
                "pipeline": None,
            },
        )

    monkeypatch.setattr(
        "src.app.routes.chat.stream_chat_message",
        mock_stream_chat_message,
    )
    client = _build_client(
        monkeypatch,
        tmp_path,
        api_keys=None,
        rate_limit=50,
        anonymous_chat_rate_limit=1,
        trust_proxy_headers=True,
        client_address=("10.13.0.1", 1234),
    )

    first = client.post(
        "/chat",
        headers={"X-Forwarded-For": "198.51.100.10, 10.0.0.1"},
        json={"message": "hello", "session_id": "s1"},
    )
    second = client.post(
        "/chat",
        headers={"X-Forwarded-For": "198.51.100.10, 10.0.0.1"},
        json={"message": "blocked", "session_id": "s1"},
    )
    third = client.post(
        "/chat",
        headers={"X-Forwarded-For": "203.0.113.7, 10.0.0.1"},
        json={"message": "allowed", "session_id": "s1"},
    )

    assert first.status_code == 200
    assert second.status_code == 429
    assert third.status_code == 200


def test_anonymous_chat_limit_still_applies_when_global_limit_disabled(monkeypatch, tmp_path: Path):
    async def mock_stream_chat_message(**kwargs):
        yield (
            "ok",
            {
                "done": True,
                "sources": [
                    {"label": "doc", "source": "example.com", "url": "https://example.com"}
                ],
                "pipeline": None,
            },
        )

    monkeypatch.setattr(
        "src.app.routes.chat.stream_chat_message",
        mock_stream_chat_message,
    )
    client = _build_client(
        monkeypatch,
        tmp_path,
        api_keys=None,
        rate_limit=0,
        anonymous_chat_rate_limit=1,
        client_address=("10.14.0.1", 1234),
    )

    first = client.post("/chat", json={"message": "hello", "session_id": "s1"})
    second = client.post("/chat", json={"message": "blocked", "session_id": "s1"})

    assert first.status_code == 200
    assert second.status_code == 429


def test_chat_history_isolated_by_server_session_cookie(monkeypatch, tmp_path: Path):
    async def mock_stream_chat_message(**kwargs):
        yield (
            f"ok:{kwargs['session_id']}",
            {
                "done": True,
                "sources": [],
                "pipeline": None,
            },
        )

    monkeypatch.setattr(
        "src.app.routes.chat.stream_chat_message",
        mock_stream_chat_message,
    )
    client_a = _build_client(
        monkeypatch, tmp_path, api_keys=None, rate_limit=50, client_address=("10.15.0.1", 1234)
    )
    client_b = TestClient(client_a.app, client=("10.15.0.2", 1234))

    first = client_a.post("/chat", json={"message": "hello", "session_id": "shared-client-value"})
    second = client_b.post("/chat", json={"message": "hello", "session_id": "shared-client-value"})

    assert first.status_code == 200
    assert second.status_code == 200
    assert first.cookies.get("chat_session_id")
    assert second.cookies.get("chat_session_id")
    assert first.cookies.get("chat_session_id") != second.cookies.get("chat_session_id")
    first_events = _parse_sse_events(first)
    second_events = _parse_sse_events(second)
    assert first_events[0]["content"] != second_events[0]["content"]


def test_clear_history_rotates_chat_session_cookie(monkeypatch, tmp_path: Path):
    client = _build_client(monkeypatch, tmp_path, api_keys=None, rate_limit=50)

    initial = client.get("/history")
    original_cookie = initial.cookies.get("chat_session_id")

    cleared = client.delete("/history")
    rotated_cookie = cleared.cookies.get("chat_session_id")

    assert initial.status_code == 200
    assert cleared.status_code == 200
    assert original_cookie
    assert rotated_cookie
    assert rotated_cookie != original_cookie


def test_evaluate_single_requires_authenticated_request(monkeypatch, tmp_path: Path):
    client = _build_client(monkeypatch, tmp_path, api_keys=None, rate_limit=50)

    response = client.post(
        "/evaluation/evaluate-single",
        json={"query": "q", "answer": "a", "context": "c"},
    )

    assert response.status_code == 401
    assert response.json()["detail"] == "Missing X-API-Key header"


def test_research_catalog_requires_authenticated_state(monkeypatch, tmp_path: Path):
    client = _build_client(monkeypatch, tmp_path, api_keys=None, rate_limit=50)

    listing = client.get("/research-data/datasets")
    detail = client.get("/research-data/datasets/golden-all")

    assert listing.status_code == 401
    assert detail.status_code == 401
    assert listing.json()["detail"] == "Missing X-API-Key header"


def test_research_catalog_lists_allowlisted_entries_with_key(monkeypatch, tmp_path: Path):
    client = _build_client(monkeypatch, tmp_path, api_keys="secret-key", rate_limit=50)

    response = client.get("/research-data/datasets", headers={"X-API-Key": "secret-key"})

    assert response.status_code == 200
    payload = response.json()
    assert len(payload["datasets"]) == 9
    assert payload["datasets"][0]["catalog_id"] == "golden-original"


def test_evaluate_single_validates_payload_shape(monkeypatch, tmp_path: Path):
    client = _build_client(monkeypatch, tmp_path, api_keys="secret-key", rate_limit=50)

    response = client.post(
        "/evaluation/evaluate-single",
        headers={"X-API-Key": "secret-key"},
        json={"query": "", "answer": "a", "context": "c"},
    )

    assert response.status_code == 422


def test_evaluate_single_accepts_json_payload_with_api_key(monkeypatch, tmp_path: Path):
    pytest.importorskip("deepeval")

    async def _fake_measure(metric, test_case, ignore_errors=False, skip_on_missing_params=False):
        del test_case, ignore_errors, skip_on_missing_params
        metric.score = 0.9
        metric.reason = "ok"

    class _FakeMetric:
        def __init__(self):
            self.score = None
            self.reason = None

    monkeypatch.setattr(
        "deepeval.metrics.indicator.safe_a_measure",
        _fake_measure,
    )
    monkeypatch.setattr(
        "src.evals.metrics.medical.METRIC_SPECS",
        [SimpleNamespace(key="factual_accuracy")],
    )
    monkeypatch.setattr(
        "src.evals.metrics.medical.create_medical_metrics",
        lambda: [_FakeMetric()],
    )
    client = _build_client(monkeypatch, tmp_path, api_keys="secret-key", rate_limit=50)

    response = client.post(
        "/evaluation/evaluate-single",
        headers={"X-API-Key": "secret-key"},
        json={
            "query": "What is LDL?",
            "answer": "LDL is cholesterol.",
            "context": "Guideline text",
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["query"] == "What is LDL?"
    assert payload["answer"] == "LDL is cholesterol."
    assert payload["metrics"]["factual_accuracy"]["score"] == 0.9


def test_evaluate_single_metric_runtime_missing_module_is_not_a_dependency_503(
    monkeypatch, tmp_path: Path
):
    pytest.importorskip("deepeval")

    def _missing_runtime_dependency():
        raise ModuleNotFoundError("missing runtime_metric_helper")

    monkeypatch.setattr(
        "src.evals.metrics.medical.create_medical_metrics",
        _missing_runtime_dependency,
    )
    client = _build_client(monkeypatch, tmp_path, api_keys="secret-key", rate_limit=50)

    with pytest.raises(ModuleNotFoundError, match="runtime_metric_helper"):
        client.post(
            "/evaluation/evaluate-single",
            headers={"X-API-Key": "secret-key"},
            json={
                "query": "What is LDL?",
                "answer": "LDL is cholesterol.",
                "context": "Guideline text",
            },
        )


def test_documents_endpoint_uses_paginated_store_contract(monkeypatch, tmp_path: Path):
    class _FakeStore:
        def list_documents_paginated(self, *, limit, offset, source_type=None):
            assert limit == 10
            assert offset == 0
            assert source_type == "pdf"
            return {
                "total": 3,
                "items": [
                    {
                        "id": "doc-1",
                        "source": "ref.pdf",
                        "page": 1,
                        "source_type": "pdf",
                        "source_class": "guideline_pdf",
                        "content_type": "paragraph",
                        "content_preview": "preview",
                        "content_length": 7,
                    }
                ],
                "source_type_counts": {"pdf": 3},
                "index_metadata": {"index": "v1"},
            }

        def get_document_by_id(self, doc_id):
            del doc_id
            return None

    client = _build_client(monkeypatch, tmp_path, api_keys="secret-key", rate_limit=50)
    from src.config.context import get_runtime_state

    get_runtime_state().vector_store_initialized = True
    monkeypatch.setattr("src.app.routes.documents.get_vector_store", lambda request: _FakeStore())

    response = client.get(
        "/documents?limit=10&offset=0&source_type=pdf", headers={"X-API-Key": "secret-key"}
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["total"] == 3
    assert payload["offset"] == 0
    assert payload["limit"] == 10
    assert payload["items"][0]["id"] == "doc-1"
    assert payload["source_type_counts"] == {"pdf": 3}
