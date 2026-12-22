"""Tests for the shared effective-roles resolver (P4.7 / D13 / BE-M7)."""

from __future__ import annotations

import json
from dataclasses import FrozenInstanceError, asdict
from types import SimpleNamespace

import pytest
from pydantic import SecretStr

from src.config.effective_roles import (
    credential_configured,
    credential_field_name,
    credential_info,
    credential_secret_value,
    credential_setting_name,
    resolve_effective_roles,
    safe_model_name,
)

QWEN_ENDPOINT = "https://dashscope-us.aliyuncs.com/compatible-mode/v1"
PYDANTIC_AI_ENDPOINT = "https://opencode.ai/inference/go/openai/v1"


def _settings(**llm_overrides):
    llm = SimpleNamespace(
        provider="qwen",
        judge_provider=None,
        model_name="qwen3.5-flash",
        gemini_model_name="gemma-4-31b-it",
        litellm_model="",
        openrouter_model="google/gemma-4-31b-it",
        pydantic_ai_model="mimo-v2.6-flash",
        embedding_model="text-embedding-v4",
        dashscope_api_key=SecretStr(""),
        gemini_api_key=SecretStr(""),
        openrouter_api_key=SecretStr(""),
        pydantic_ai_api_key=SecretStr(""),
        qwen_base_url=QWEN_ENDPOINT,
        pydantic_ai_base_url=PYDANTIC_AI_ENDPOINT,
        judge_model_light="qwen-light",
        judge_model_heavy="qwen-heavy",
        judge_model_light_gemini="gemini-light",
        judge_model_heavy_gemini="gemini-heavy",
        judge_model_light_litellm="google/gemma-4-31b-it",
        judge_model_heavy_litellm="google/gemma-4-31b-it",
        judge_model_light_pydantic_ai="pydantic-ai-light",
        judge_model_heavy_pydantic_ai="pydantic-ai-heavy",
    )
    for name, value in llm_overrides.items():
        setattr(llm, name, value)
    return SimpleNamespace(llm=llm)


@pytest.mark.parametrize(
    (
        "provider",
        "overrides",
        "field_name",
        "configured_model",
        "resolved_model",
        "effective_model",
        "endpoint",
        "setting_name",
        "credential_field",
    ),
    [
        (
            "qwen",
            {},
            "model_name",
            "qwen3.5-flash",
            "qwen3.5-flash",
            "qwen3.5-flash",
            QWEN_ENDPOINT,
            "APP__LLM__DASHSCOPE_API_KEY",
            "dashscope_api_key",
        ),
        (
            "gemini",
            {},
            "gemini_model_name",
            "gemma-4-31b-it",
            "gemma-4-31b-it",
            "gemma-4-31b-it",
            "google-genai",
            "APP__LLM__GEMINI_API_KEY",
            "gemini_api_key",
        ),
        (
            "litellm",
            {"litellm_model": ""},
            "litellm_model",
            "google/gemma-4-31b-it",
            "openrouter/google/gemma-4-31b-it",
            "openrouter/google/gemma-4-31b-it",
            "openrouter",
            "APP__LLM__OPENROUTER_API_KEY",
            "openrouter_api_key",
        ),
        (
            "litellm",
            {"litellm_model": "custom/model"},
            "litellm_model",
            "custom/model",
            "custom/model",
            "custom/model",
            "litellm",
            "APP__LLM__OPENROUTER_API_KEY",
            "openrouter_api_key",
        ),
        (
            "litellm",
            {"litellm_model": "openrouter/custom/model"},
            "litellm_model",
            "openrouter/custom/model",
            "openrouter/custom/model",
            "openrouter/custom/model",
            "openrouter",
            "APP__LLM__OPENROUTER_API_KEY",
            "openrouter_api_key",
        ),
        (
            "pydantic-ai",
            {},
            "pydantic_ai_model",
            "mimo-v2.6-flash",
            "mimo-v2.6-flash",
            "mimo-v2.6-flash",
            PYDANTIC_AI_ENDPOINT,
            "APP__LLM__PYDANTIC_AI_API_KEY",
            "pydantic_ai_api_key",
        ),
    ],
)
def test_generation_provider_matrix_reports_configured_and_effective_models(
    provider,
    overrides,
    field_name,
    configured_model,
    resolved_model,
    effective_model,
    endpoint,
    setting_name,
    credential_field,
):
    settings = _settings(provider=provider, **overrides)

    snapshot = resolve_effective_roles(settings, task="generation")

    assert snapshot.generation is not None
    role = snapshot.generation
    assert snapshot.generator is role
    assert role.provider == provider
    assert role.model.field_name == field_name
    assert role.configured_model == configured_model
    assert role.resolved_model == resolved_model
    assert role.effective_model == effective_model
    assert role.model_name == effective_model
    assert role.endpoint == endpoint
    assert role.credential.setting_name == setting_name
    assert role.credential.field_name == credential_field
    assert snapshot.required_credentials == (setting_name,)


@pytest.mark.parametrize(
    (
        "judge_provider",
        "overrides",
        "light_configured",
        "heavy_configured",
        "light_effective",
        "heavy_effective",
        "endpoint",
        "setting_name",
        "light_field",
    ),
    [
        (
            "qwen",
            {},
            "qwen-light",
            "qwen-heavy",
            "qwen-light",
            "qwen-heavy",
            QWEN_ENDPOINT,
            "APP__LLM__DASHSCOPE_API_KEY",
            "judge_model_light",
        ),
        (
            "gemini",
            {},
            "gemini-light",
            "gemini-heavy",
            "gemini-light",
            "gemini-heavy",
            "google-genai",
            "APP__LLM__GEMINI_API_KEY",
            "judge_model_light_gemini",
        ),
        (
            "litellm",
            {},
            "google/gemma-4-31b-it",
            "google/gemma-4-31b-it",
            "openrouter/google/gemma-4-31b-it",
            "openrouter/google/gemma-4-31b-it",
            "openrouter",
            "APP__LLM__OPENROUTER_API_KEY",
            "judge_model_light_litellm",
        ),
        (
            "litellm",
            {"judge_model_light_litellm": "openrouter/custom-light"},
            "openrouter/custom-light",
            "google/gemma-4-31b-it",
            "openrouter/custom-light",
            "openrouter/google/gemma-4-31b-it",
            "openrouter",
            "APP__LLM__OPENROUTER_API_KEY",
            "judge_model_light_litellm",
        ),
        (
            "pydantic-ai",
            {},
            "pydantic-ai-light",
            "pydantic-ai-heavy",
            "pydantic-ai-light",
            "pydantic-ai-heavy",
            PYDANTIC_AI_ENDPOINT,
            "APP__LLM__PYDANTIC_AI_API_KEY",
            "judge_model_light_pydantic_ai",
        ),
    ],
)
def test_judge_provider_matrix_reports_configured_and_effective_models(
    judge_provider,
    overrides,
    light_configured,
    heavy_configured,
    light_effective,
    heavy_effective,
    endpoint,
    setting_name,
    light_field,
):
    settings = _settings(provider="gemini", judge_provider=judge_provider, **overrides)

    snapshot = resolve_effective_roles(settings, task="judge")

    assert snapshot.judge is not None
    role = snapshot.judge
    assert role.provider == judge_provider
    assert role.light.field_name == light_field
    assert role.configured_models == {"light": light_configured, "heavy": heavy_configured}
    assert role.effective_models == {"light": light_effective, "heavy": heavy_effective}
    assert role.light_model == light_effective
    assert role.heavy_model == heavy_effective
    assert role.endpoint == endpoint
    assert role.credential.setting_name == setting_name
    assert snapshot.required_credentials == (setting_name,)


def test_embedding_provider_and_model_field_mapping():
    settings = _settings(embedding_model="custom-embedding")

    snapshot = resolve_effective_roles(settings, task="retrieval")

    assert snapshot.generation is None
    assert snapshot.judge is None
    assert snapshot.enrichment is None
    assert snapshot.embedding is not None
    role = snapshot.embedding
    assert snapshot.embedder is role
    assert role.provider == "qwen"
    assert role.model.field_name == "embedding_model"
    assert role.configured_model == "custom-embedding"
    assert role.resolved_model == "custom-embedding"
    assert role.effective_model == "custom-embedding"
    assert role.endpoint == QWEN_ENDPOINT
    assert role.credential.setting_name == "APP__LLM__DASHSCOPE_API_KEY"
    assert snapshot.required_credentials == ("APP__LLM__DASHSCOPE_API_KEY",)


def test_index_build_reports_embedder_and_qwen_enrichment_roles():
    settings = _settings(model_name="qwen-enrichment-model", embedding_model="embed-model")

    snapshot = resolve_effective_roles(settings, task="index_build")

    assert snapshot.generation is None
    assert snapshot.judge is None
    assert snapshot.embedding is not None
    assert snapshot.embedding.effective_model == "embed-model"
    assert snapshot.enrichment is not None
    assert snapshot.index_time_qwen is snapshot.enrichment
    role = snapshot.enrichment
    assert role.provider == "qwen"
    assert role.model.field_name == "model_name"
    assert role.configured_model == "qwen-enrichment-model"
    assert role.effective_model == "qwen-enrichment-model"
    assert role.endpoint == QWEN_ENDPOINT
    assert role.credential.setting_name == "APP__LLM__DASHSCOPE_API_KEY"
    assert snapshot.required_credentials == ("APP__LLM__DASHSCOPE_API_KEY",)


def test_generation_task_does_not_validate_unused_qwen_endpoint():
    settings = _settings(
        provider="gemini",
        qwen_base_url="https://untrusted.invalid/compatible-mode/v1",
    )

    snapshot = resolve_effective_roles(settings, task="generation")

    assert snapshot.generation is not None
    assert snapshot.generation.endpoint == "google-genai"
    assert snapshot.judge is None
    assert snapshot.embedding is None


def test_qwen_endpoint_fails_closed_without_echoing_configured_url():
    canary_url = "https://user:secret@untrusted.invalid/compatible-mode/v1?token=url-canary"
    settings = _settings(qwen_base_url=canary_url)

    with pytest.raises(ValueError, match="not a supported DashScope route") as exc_info:
        resolve_effective_roles(settings, task="retrieval")

    assert "secret" not in str(exc_info.value)
    assert "url-canary" not in str(exc_info.value)


def test_pydantic_ai_endpoint_fails_closed_for_generation_and_judge():
    settings = _settings(
        provider="pydantic-ai",
        pydantic_ai_base_url="http://localhost:8080/v1",
    )
    with pytest.raises(ValueError, match="not a supported HTTPS /v1 route"):
        resolve_effective_roles(settings, task="generation")

    judge_settings = _settings(
        judge_provider="pydantic-ai",
        pydantic_ai_base_url="https://user:pass@opencode.invalid/v1?token=canary",
    )
    with pytest.raises(ValueError, match="not a supported HTTPS /v1 route") as exc_info:
        resolve_effective_roles(judge_settings, task="judge")
    assert "pass" not in str(exc_info.value)
    assert "canary" not in str(exc_info.value)


def test_safe_model_name_rejects_unsafe_identifiers():
    for unsafe in (
        "https://untrusted.invalid/v1",
        "model@example.invalid",
        "",
        "   ",
        "model name",
        "m" * 201,
        None,
    ):
        with pytest.raises(ValueError, match="safe supported model name"):
            safe_model_name(unsafe)


def test_unsupported_provider_messages_are_preserved():
    generation_settings = _settings(provider="unsupported")
    with pytest.raises(ValueError) as exc_info:
        resolve_effective_roles(generation_settings, task="generation")
    assert str(exc_info.value) == (
        "Unsupported generation provider; supported providers are qwen, gemini, litellm, "
        "and pydantic-ai."
    )

    judge_settings = _settings(provider="qwen", judge_provider="unsupported")
    with pytest.raises(ValueError) as exc_info:
        resolve_effective_roles(judge_settings, task="judge")
    assert str(exc_info.value) == (
        "Unsupported judge provider; supported providers are qwen, gemini, litellm, and "
        "pydantic-ai."
    )


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        (
            {"task": "generation", "implementation": "pydantic_ai"},
            "Unsupported generation implementation; only 'existing' is available.",
        ),
        (
            {"task": "generation", "harness": "agentic"},
            "Unsupported chat harness; only 'deterministic_rag' is available.",
        ),
        (
            {"task": "unsupported"},
            "Unsupported role task; supported tasks are generation, judge, retrieval, "
            "answer_eval, index_build.",
        ),
        (
            {"task": "answer_eval", "generator_provider": "gemini"},
            "Unsupported generator override; explicit overrides are only valid for generation.",
        ),
        (
            {"task": "answer_eval", "generator_model": "gemini-model"},
            "Unsupported generator override; explicit overrides are only valid for generation.",
        ),
    ],
)
def test_task_validation_errors_are_preserved(kwargs, message):
    settings = _settings()

    with pytest.raises(ValueError) as exc_info:
        resolve_effective_roles(settings, **kwargs)

    assert str(exc_info.value) == message


def test_generation_override_selects_explicit_provider_and_model():
    settings = _settings(provider="qwen", gemini_api_key=SecretStr("synthetic-gemini-key"))

    snapshot = resolve_effective_roles(
        settings,
        task="generation",
        generator_provider="gemini",
        generator_model="models/gemini-explicit",
    )

    assert snapshot.generation is not None
    assert snapshot.generation.provider == "gemini"
    assert snapshot.generation.configured_model == "models/gemini-explicit"
    assert snapshot.generation.effective_model == "models/gemini-explicit"
    assert snapshot.generation.endpoint == "google-genai"
    assert snapshot.generation.credential.configured is True
    assert snapshot.generation.credential.setting_name == "APP__LLM__GEMINI_API_KEY"


@pytest.mark.parametrize(
    ("provider", "field_name", "setting_name"),
    [
        ("qwen", "dashscope_api_key", "APP__LLM__DASHSCOPE_API_KEY"),
        ("gemini", "gemini_api_key", "APP__LLM__GEMINI_API_KEY"),
        ("litellm", "openrouter_api_key", "APP__LLM__OPENROUTER_API_KEY"),
        ("pydantic-ai", "pydantic_ai_api_key", "APP__LLM__PYDANTIC_AI_API_KEY"),
    ],
)
def test_credential_setting_and_field_names_and_duck_typed_readiness(
    provider, field_name, setting_name
):
    assert credential_field_name(provider) == field_name
    assert credential_setting_name(provider) == setting_name

    settings = _settings(**{field_name: SecretStr("   ")})
    assert credential_configured(settings, provider) is False
    info = credential_info(settings, provider)
    assert (info.provider, info.field_name, info.setting_name) == (
        provider,
        field_name,
        setting_name,
    )
    assert info.configured is False

    # Duck-typed preflight configs may carry plain strings.
    setattr(settings.llm, field_name, "synthetic-plain-text-key")
    assert credential_configured(settings, provider) is True
    assert credential_secret_value(settings, provider) == "synthetic-plain-text-key"
    assert credential_info(settings, provider).configured is True

    setattr(settings.llm, field_name, None)
    assert credential_configured(settings, provider) is False

    assert credential_setting_name("unknown") is None
    assert credential_field_name("unknown") is None
    assert credential_configured(settings, "unknown") is False


def test_required_credentials_preserve_role_order_and_enrichment_deduplication():
    settings = _settings(
        provider="gemini",
        judge_provider="qwen",
        gemini_api_key=SecretStr(""),
        dashscope_api_key=SecretStr(""),
    )

    snapshot = resolve_effective_roles(settings, task="answer_eval")

    assert snapshot.required_credentials == (
        "APP__LLM__GEMINI_API_KEY",
        "APP__LLM__DASHSCOPE_API_KEY",
        "APP__LLM__DASHSCOPE_API_KEY",
    )

    index_settings = _settings(dashscope_api_key=SecretStr(""))
    index_snapshot = resolve_effective_roles(index_settings, task="index_build")
    assert index_snapshot.required_credentials == ("APP__LLM__DASHSCOPE_API_KEY",)


def test_snapshot_is_immutable_and_never_embeds_secret_values():
    canaries = {
        "dashscope-canary",
        "gemini-canary",
        "openrouter-canary",
        "pydantic-ai-canary",
    }
    settings = _settings(
        provider="gemini",
        judge_provider="pydantic-ai",
        dashscope_api_key=SecretStr("dashscope-canary"),
        gemini_api_key=SecretStr("gemini-canary"),
        openrouter_api_key=SecretStr("openrouter-canary"),
        pydantic_ai_api_key=SecretStr("pydantic-ai-canary"),
    )

    snapshot = resolve_effective_roles(settings, task="answer_eval")
    rendered = repr(snapshot) + json.dumps(asdict(snapshot), sort_keys=True)

    for canary in canaries:
        assert canary not in rendered
    assert snapshot.generation is not None
    assert snapshot.generation.credential.configured is True
    assert snapshot.judge is not None
    assert snapshot.judge.credential.configured is True
    assert snapshot.embedding is not None
    assert snapshot.embedding.credential.configured is True

    with pytest.raises(FrozenInstanceError):
        snapshot.__setattr__("task", "generation")
    with pytest.raises(FrozenInstanceError):
        snapshot.generation.__setattr__("provider", "qwen")
    with pytest.raises(FrozenInstanceError):
        snapshot.generation.credential.__setattr__("configured", False)


def test_deepeval_effective_roles_preserves_runtime_embedder_overlay(monkeypatch):
    from src.config import settings
    from src.evals.deepeval_models import effective_roles
    from src.ingestion.indexing import factory

    monkeypatch.setattr(settings.llm, "provider", "gemini")
    monkeypatch.setattr(settings.llm, "qwen_base_url", QWEN_ENDPOINT)
    # The static model is intentionally unsafe; the runtime vector-store overlay
    # must win without being rejected by the static settings value.
    monkeypatch.setattr(settings.llm, "embedding_model", "static model with spaces")
    monkeypatch.setattr(
        factory,
        "get_vector_store_runtime_config",
        lambda: {"embedding_model": "runtime-embed", "embedding_batch_size": 7},
    )

    roles = effective_roles(task="retrieval")

    assert roles["embedder"]["model"] == "runtime-embed"
    assert roles["embedder"]["batch_size"] == 7
    assert roles["embedder"]["endpoint"] == QWEN_ENDPOINT
    assert roles["embedder"]["credential"]["setting"] == "APP__LLM__DASHSCOPE_API_KEY"


def test_deepeval_public_helpers_still_read_live_settings(monkeypatch):
    from src.config import settings
    from src.evals import deepeval_models

    monkeypatch.setattr(settings.llm, "provider", "qwen")
    monkeypatch.setattr(settings.llm, "judge_provider", "litellm")
    monkeypatch.setattr(settings.llm, "judge_model_light_litellm", "google/gemma-4-31b-it")
    monkeypatch.setattr(settings.llm, "openrouter_api_key", SecretStr(""))
    monkeypatch.setattr(settings.llm, "qwen_base_url", QWEN_ENDPOINT)

    assert deepeval_models.resolve_judge_provider() == "litellm"
    assert (
        deepeval_models._judge_model_name("litellm", "light") == "openrouter/google/gemma-4-31b-it"
    )
    assert deepeval_models._credential("litellm") == (
        "APP__LLM__OPENROUTER_API_KEY",
        False,
    )
    assert deepeval_models._safe_qwen_endpoint() == QWEN_ENDPOINT
