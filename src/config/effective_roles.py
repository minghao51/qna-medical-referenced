"""Single owner of effective role provider, model, endpoint and credential names.

This module is intentionally pure standard library: it has no application,
web, evaluation or infrastructure imports, performs no I/O and never embeds or
serializes credential values. :func:`resolve_effective_roles` returns an
immutable :class:`EffectiveRoleSnapshot` for the requested task; per-role
helpers keep consumer-specific readiness, retry and transport details outside
this module.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any, Literal, cast
from urllib.parse import urlsplit

Provider = Literal["qwen", "gemini", "litellm", "pydantic-ai"]

SUPPORTED_PROVIDERS: tuple[Provider, ...] = ("qwen", "gemini", "litellm", "pydantic-ai")
SUPPORTED_TASKS: tuple[str, ...] = (
    "generation",
    "judge",
    "retrieval",
    "answer_eval",
    "index_build",
)
GENERATION_PROVIDER_ERROR = (
    "Unsupported generation provider; supported providers are qwen, gemini, litellm, "
    "and pydantic-ai."
)
JUDGE_PROVIDER_ERROR = (
    "Unsupported judge provider; supported providers are qwen, gemini, litellm, and pydantic-ai."
)
QWEN_ENDPOINT_ERROR = "Configured Qwen endpoint is not a supported DashScope route."
PYDANTIC_AI_ENDPOINT_ERROR = "Configured Pydantic AI endpoint is not a supported HTTPS /v1 route."
IMPLEMENTATION_ERROR = "Unsupported generation implementation; only 'existing' is available."
HARNESS_ERROR = "Unsupported chat harness; only 'deterministic_rag' is available."
GENERATOR_OVERRIDE_ERROR = (
    "Unsupported generator override; explicit overrides are only valid for generation."
)
_UNSUPPORTED_MODEL_ERROR = "Configured model identifier is not a safe supported model name."

_MODEL_ID_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/+-]{0,199}\Z")

GENERATION_MODEL_FIELDS: Mapping[str, str] = MappingProxyType(
    {
        "qwen": "model_name",
        "gemini": "gemini_model_name",
        "litellm": "litellm_model",
        "pydantic-ai": "pydantic_ai_model",
    }
)
JUDGE_MODEL_SUFFIXES: Mapping[str, str] = MappingProxyType(
    {
        "qwen": "",
        "gemini": "_gemini",
        "litellm": "_litellm",
        "pydantic-ai": "_pydantic_ai",
    }
)
CREDENTIAL_FIELDS: Mapping[str, str] = MappingProxyType(
    {
        "qwen": "dashscope_api_key",
        "gemini": "gemini_api_key",
        "litellm": "openrouter_api_key",
        "pydantic-ai": "pydantic_ai_api_key",
    }
)
CREDENTIAL_SETTINGS: Mapping[str, str] = MappingProxyType(
    {
        "qwen": "APP__LLM__DASHSCOPE_API_KEY",
        "gemini": "APP__LLM__GEMINI_API_KEY",
        "litellm": "APP__LLM__OPENROUTER_API_KEY",
        "pydantic-ai": "APP__LLM__PYDANTIC_AI_API_KEY",
    }
)

EMBEDDING_PROVIDER = "qwen"
ENRICHMENT_PROVIDER = "qwen"
EMBEDDING_MODEL_FIELD = "embedding_model"
ENRICHMENT_MODEL_FIELD = "model_name"
PYDANTIC_AI_MODEL_FIELD = "pydantic_ai_model"
PYDANTIC_AI_BASE_URL_FIELD = "pydantic_ai_base_url"


@dataclass(frozen=True)
class Credential:
    """Credential field/setting names and readiness only (never a secret value)."""

    provider: str
    field_name: str
    setting_name: str
    configured: bool

    @property
    def field(self) -> str:
        return self.field_name

    @property
    def setting(self) -> str:
        return self.setting_name


@dataclass(frozen=True)
class ModelSelection:
    """Configured/reported and effective/wire model identifiers for one role."""

    field_name: str | None
    configured_model: str | None
    resolved_model: str | None
    effective_model: str | None

    @property
    def configured(self) -> str | None:
        return self.configured_model

    @property
    def resolved(self) -> str | None:
        return self.resolved_model

    @property
    def effective(self) -> str | None:
        return self.effective_model

    @property
    def model(self) -> str | None:
        return self.effective_model


@dataclass(frozen=True)
class RoleSelection:
    provider: str
    model: ModelSelection
    endpoint: str
    credential: Credential

    @property
    def model_field(self) -> str | None:
        return self.model.field_name

    @property
    def configured_model(self) -> str | None:
        return self.model.configured_model

    @property
    def resolved_model(self) -> str | None:
        return self.model.resolved_model

    @property
    def effective_model(self) -> str | None:
        return self.model.effective_model

    @property
    def model_name(self) -> str | None:
        return self.model.effective_model


GenerationRole = RoleSelection
EmbeddingRole = RoleSelection
EnrichmentRole = RoleSelection


@dataclass(frozen=True)
class JudgeRole:
    provider: str
    light: ModelSelection
    heavy: ModelSelection
    endpoint: str
    credential: Credential

    @property
    def light_configured_model(self) -> str | None:
        return self.light.configured_model

    @property
    def heavy_configured_model(self) -> str | None:
        return self.heavy.configured_model

    @property
    def light_model(self) -> str | None:
        return self.light.effective_model

    @property
    def heavy_model(self) -> str | None:
        return self.heavy.effective_model

    @property
    def configured_models(self) -> dict[str, str | None]:
        return {
            "light": self.light.configured_model,
            "heavy": self.heavy.configured_model,
        }

    @property
    def resolved_models(self) -> dict[str, str | None]:
        return {
            "light": self.light.resolved_model,
            "heavy": self.heavy.resolved_model,
        }

    @property
    def effective_models(self) -> dict[str, str | None]:
        return {
            "light": self.light.effective_model,
            "heavy": self.heavy.effective_model,
        }


@dataclass(frozen=True)
class EffectiveRoleSnapshot:
    """Immutable non-secret role snapshot for a requested task."""

    task: str
    implementation: str = "existing"
    harness: str = "deterministic_rag"
    generation: GenerationRole | None = None
    judge: JudgeRole | None = None
    embedding: EmbeddingRole | None = None
    enrichment: EnrichmentRole | None = None
    required_credentials: tuple[str, ...] = ()

    @property
    def generator(self) -> GenerationRole | None:
        return self.generation

    @property
    def embedder(self) -> EmbeddingRole | None:
        return self.embedding

    @property
    def index_time_qwen(self) -> EnrichmentRole | None:
        return self.enrichment


def _optional_str(value: Any) -> str | None:
    return value if isinstance(value, str) else None


def credential_field_name(provider: str) -> str | None:
    return CREDENTIAL_FIELDS.get(provider)


def credential_setting_name(provider: str) -> str | None:
    return CREDENTIAL_SETTINGS.get(provider)


def provider_for_credential_setting(setting_name: str) -> str | None:
    for provider, setting in CREDENTIAL_SETTINGS.items():
        if setting == setting_name:
            return provider
    return None


def _credential_text(settings: Any, provider: str) -> str:
    field_name = credential_field_name(provider)
    if field_name is None:
        return ""
    value = getattr(settings.llm, field_name, None)
    getter = getattr(value, "get_secret_value", None)
    if callable(getter):
        value = getter()
    if value is None:
        return ""
    return str(value)


def credential_configured(settings: Any, provider: str) -> bool:
    """Return whether the provider credential has non-whitespace text configured.

    Supports Pydantic ``SecretStr`` objects and plain strings in duck-typed
    preflight configurations without reading or exposing the value.
    """
    return bool(_credential_text(settings, provider).strip())


def credential_secret_value(settings: Any, provider: str) -> str:
    """Fetch the raw secret value for client construction (never put in snapshots)."""
    return _credential_text(settings, provider)


def credential_info(settings: Any, provider: str) -> Credential:
    field_name = credential_field_name(provider)
    setting_name = credential_setting_name(provider)
    if field_name is None or setting_name is None:
        raise ValueError(f"Unsupported credential provider: {provider!r}")
    return Credential(
        provider=provider,
        field_name=field_name,
        setting_name=setting_name,
        configured=credential_configured(settings, provider),
    )


def select_generation_provider(settings: Any) -> Any:
    return settings.llm.provider


def resolve_generation_provider(settings: Any, provider_override: str | None = None) -> Provider:
    provider = (
        select_generation_provider(settings) if provider_override is None else provider_override
    )
    if provider not in SUPPORTED_PROVIDERS:
        raise ValueError(GENERATION_PROVIDER_ERROR)
    return cast("Provider", provider)


def select_judge_provider(settings: Any, *, falsy_inherits: bool = False) -> Any:
    generation = settings.llm.provider
    judge = settings.llm.judge_provider
    if judge is None or (falsy_inherits and not judge):
        return generation
    return judge


def resolve_judge_provider(settings: Any, *, falsy_inherits: bool = False) -> Provider:
    provider = select_judge_provider(settings, falsy_inherits=falsy_inherits)
    if provider not in SUPPORTED_PROVIDERS:
        raise ValueError(JUDGE_PROVIDER_ERROR)
    return cast("Provider", provider)


def generation_model_field(provider: str) -> str | None:
    return GENERATION_MODEL_FIELDS.get(provider)


def judge_model_field(provider: str, tier: str) -> str | None:
    suffix = JUDGE_MODEL_SUFFIXES.get(provider)
    if suffix is None:
        return None
    return f"judge_model_{tier}{suffix}"


def configured_generation_model(settings: Any, provider: str) -> Any:
    """Return the raw configured/reported generation model for a provider."""
    if provider == "litellm":
        return settings.llm.litellm_model or settings.llm.openrouter_model
    field_name = generation_model_field(provider)
    if field_name is None:
        return None
    return getattr(settings.llm, field_name)


def configured_judge_model(settings: Any, provider: str, tier: str) -> Any:
    field_name = judge_model_field(provider, tier)
    if field_name is None:
        return None
    return getattr(settings.llm, field_name)


def configured_judge_models(settings: Any, provider: str) -> dict[str, Any] | None:
    if judge_model_field(provider, "light") is None:
        return None
    return {
        "light": configured_judge_model(settings, provider, "light"),
        "heavy": configured_judge_model(settings, provider, "heavy"),
    }


def configured_embedding_model(settings: Any) -> Any:
    return getattr(settings.llm, EMBEDDING_MODEL_FIELD)


def configured_enrichment_model(settings: Any) -> Any:
    return getattr(settings.llm, ENRICHMENT_MODEL_FIELD)


def configured_pydantic_ai_model(settings: Any) -> Any:
    return getattr(settings.llm, PYDANTIC_AI_MODEL_FIELD)


def configured_pydantic_ai_base_url(settings: Any) -> Any:
    return getattr(settings.llm, PYDANTIC_AI_BASE_URL_FIELD)


def safe_model_name(value: Any) -> str:
    if (
        not isinstance(value, str)
        or "://" in value
        or "@" in value
        or not _MODEL_ID_PATTERN.fullmatch(value)
    ):
        raise ValueError(_UNSUPPORTED_MODEL_ERROR)
    return value


def safe_qwen_endpoint(settings: Any) -> str:
    """Return only known DashScope routes (legacy + workspace MaaS), never arbitrary URL parts."""
    base_url = settings.llm.qwen_base_url
    try:
        parsed = urlsplit(base_url)
        host = (parsed.hostname or "").lower()
        path = parsed.path
        # Workspace-scoped Alibaba MaaS hosts keep the <workspace-id>.<region> shape:
        # a non-empty prefix is required, so the bare suffix host is rejected.
        host_allowed = host in {
            "dashscope-us.aliyuncs.com",
            "dashscope-intl.aliyuncs.com",
        } or (host.endswith(".maas.aliyuncs.com") and bool(host[: -len(".maas.aliyuncs.com")]))
        if (
            parsed.scheme == "https"
            and parsed.username is None
            and parsed.password is None
            and parsed.port is None
            and "?" not in base_url
            and "#" not in base_url
            and path in {"/compatible-mode/v1", "/compatible-mode/v1/"}
            and host_allowed
        ):
            return f"https://{host}/compatible-mode/v1"
    except ValueError:
        pass
    raise ValueError(QWEN_ENDPOINT_ERROR)


def safe_pydantic_ai_endpoint(settings: Any) -> str:
    """Return the configured OpenCode Go route only when it is a plain HTTPS /v1 URL."""
    base_url = settings.llm.pydantic_ai_base_url
    try:
        parsed = urlsplit(base_url)
        host = (parsed.hostname or "").lower()
        path = parsed.path.rstrip("/")
        if (
            parsed.scheme == "https"
            and host
            and parsed.username is None
            and parsed.password is None
            and parsed.port is None
            and not parsed.query
            and not parsed.fragment
            and path.endswith("/v1")
        ):
            return f"https://{host}{path}"
    except ValueError:
        pass
    raise ValueError(PYDANTIC_AI_ENDPOINT_ERROR)


def resolved_generation_model(
    settings: Any,
    provider: str,
    *,
    model_override: str | None = None,
    fallback_field: str | None = None,
) -> Any:
    if model_override is not None:
        return model_override
    if provider == "litellm":
        return settings.llm.litellm_model or f"openrouter/{settings.llm.openrouter_model}"
    field_name = generation_model_field(provider)
    if field_name is None:
        if fallback_field is not None:
            return getattr(settings.llm, fallback_field)
        raise ValueError(GENERATION_PROVIDER_ERROR)
    return getattr(settings.llm, field_name)


def _generation_model_values(
    settings: Any, provider: str, model_override: str | None
) -> tuple[str | None, Any, Any]:
    if model_override is not None:
        return generation_model_field(provider), model_override, model_override
    if provider == "litellm":
        litellm_model = settings.llm.litellm_model
        if litellm_model:
            return "litellm_model", litellm_model, litellm_model
        openrouter_model = settings.llm.openrouter_model
        return "litellm_model", openrouter_model, f"openrouter/{openrouter_model}"
    field_name = generation_model_field(provider)
    if field_name is None:
        raise ValueError(GENERATION_PROVIDER_ERROR)
    value = getattr(settings.llm, field_name)
    return field_name, value, value


def resolve_generation_endpoint(settings: Any, provider: str, effective_model: str) -> str:
    if provider == "qwen":
        return safe_qwen_endpoint(settings)
    if provider == "gemini":
        return "google-genai"
    if provider == "litellm":
        return "openrouter" if effective_model.startswith("openrouter/") else "litellm"
    if provider == "pydantic-ai":
        return safe_pydantic_ai_endpoint(settings)
    raise ValueError(GENERATION_PROVIDER_ERROR)


def resolve_generation_role(
    settings: Any,
    *,
    provider_override: str | None = None,
    model_override: str | None = None,
) -> GenerationRole:
    provider = resolve_generation_provider(settings, provider_override)
    field_name, configured, resolved = _generation_model_values(settings, provider, model_override)
    effective = safe_model_name(resolved)
    endpoint = resolve_generation_endpoint(settings, provider, effective)
    credential = credential_info(settings, provider)
    return GenerationRole(
        provider=provider,
        model=ModelSelection(
            field_name=field_name,
            configured_model=_optional_str(configured),
            resolved_model=_optional_str(resolved),
            effective_model=effective,
        ),
        endpoint=endpoint,
        credential=credential,
    )


def _judge_model_values(settings: Any, provider: str, tier: str) -> tuple[str, Any, Any]:
    field_name = judge_model_field(provider, tier)
    if field_name is None:
        raise ValueError(JUDGE_PROVIDER_ERROR)
    configured = getattr(settings.llm, field_name)
    resolved = configured
    if provider == "litellm" and not configured.startswith("openrouter/"):
        resolved = f"openrouter/{configured}"
    return field_name, configured, resolved


def resolved_judge_model(settings: Any, provider: str, tier: str) -> Any:
    return _judge_model_values(settings, provider, tier)[2]


def effective_judge_model(settings: Any, provider: str, tier: str) -> str:
    return safe_model_name(resolved_judge_model(settings, provider, tier))


def _judge_model_selection(settings: Any, provider: str, tier: str) -> ModelSelection:
    field_name, configured, resolved = _judge_model_values(settings, provider, tier)
    effective = safe_model_name(resolved)
    return ModelSelection(
        field_name=field_name,
        configured_model=_optional_str(configured),
        resolved_model=_optional_str(resolved),
        effective_model=effective,
    )


def resolve_judge_role(settings: Any) -> JudgeRole:
    provider = resolve_judge_provider(settings)
    credential = credential_info(settings, provider)
    # Effective-role reporting validates both endpoint allowlists eagerly before
    # the judge model identifiers; preserve that existing fail-closed behavior.
    qwen_endpoint = safe_qwen_endpoint(settings)
    pydantic_ai_endpoint = safe_pydantic_ai_endpoint(settings)
    light = _judge_model_selection(settings, provider, "light")
    heavy = _judge_model_selection(settings, provider, "heavy")
    endpoint = {
        "qwen": qwen_endpoint,
        "gemini": "google-genai",
        "litellm": "openrouter",
        "pydantic-ai": pydantic_ai_endpoint,
    }[provider]
    return JudgeRole(
        provider=provider,
        light=light,
        heavy=heavy,
        endpoint=endpoint,
        credential=credential,
    )


def resolve_embedding_role(
    settings: Any,
    *,
    model_override: str | None = None,
    endpoint: str | None = None,
) -> EmbeddingRole:
    resolved_endpoint = safe_qwen_endpoint(settings) if endpoint is None else endpoint
    field_name = EMBEDDING_MODEL_FIELD
    value = configured_embedding_model(settings) if model_override is None else model_override
    effective = safe_model_name(value)
    credential = credential_info(settings, EMBEDDING_PROVIDER)
    return EmbeddingRole(
        provider=EMBEDDING_PROVIDER,
        model=ModelSelection(
            field_name=field_name,
            configured_model=_optional_str(value),
            resolved_model=_optional_str(value),
            effective_model=effective,
        ),
        endpoint=resolved_endpoint,
        credential=credential,
    )


def resolve_enrichment_role(
    settings: Any,
    *,
    endpoint: str | None = None,
) -> EnrichmentRole:
    resolved_endpoint = safe_qwen_endpoint(settings) if endpoint is None else endpoint
    field_name = ENRICHMENT_MODEL_FIELD
    value = configured_enrichment_model(settings)
    effective = safe_model_name(value)
    credential = credential_info(settings, ENRICHMENT_PROVIDER)
    return EnrichmentRole(
        provider=ENRICHMENT_PROVIDER,
        model=ModelSelection(
            field_name=field_name,
            configured_model=_optional_str(value),
            resolved_model=_optional_str(value),
            effective_model=effective,
        ),
        endpoint=resolved_endpoint,
        credential=credential,
    )


def validate_effective_role_request(
    *,
    task: str,
    implementation: str = "existing",
    harness: str = "deterministic_rag",
    generator_provider: str | None = None,
    generator_model: str | None = None,
) -> None:
    if implementation != "existing":
        raise ValueError(IMPLEMENTATION_ERROR)
    if harness != "deterministic_rag":
        raise ValueError(HARNESS_ERROR)
    if task not in SUPPORTED_TASKS:
        raise ValueError(
            f"Unsupported role task; supported tasks are {', '.join(SUPPORTED_TASKS)}."
        )
    if task != "generation" and (generator_provider is not None or generator_model is not None):
        raise ValueError(GENERATOR_OVERRIDE_ERROR)


def task_role_names(task: str) -> frozenset[str]:
    return {
        "generation": frozenset({"generator"}),
        "judge": frozenset({"judge"}),
        "retrieval": frozenset({"embedder"}),
        "answer_eval": frozenset({"generator", "judge", "embedder"}),
        "index_build": frozenset({"embedder", "enrichment"}),
    }[task]


def resolve_effective_roles(
    settings: Any,
    *,
    task: str,
    implementation: str = "existing",
    harness: str = "deterministic_rag",
    generator_provider: str | None = None,
    generator_model: str | None = None,
    embedding_model: str | None = None,
    embedding_model_loader: Callable[[], str] | None = None,
    enrichment_enabled: bool | None = None,
) -> EffectiveRoleSnapshot:
    """Resolve all provider/model/endpoint/credential names for a task.

    The snapshot never contains credential values. Callers who need a runtime
    embedding-model overlay can pass a loader invoked at the embedder
    resolution point (after generator/judge/qwen endpoint validation).
    """
    validate_effective_role_request(
        task=task,
        implementation=implementation,
        harness=harness,
        generator_provider=generator_provider,
        generator_model=generator_model,
    )
    role_names = task_role_names(task)
    generation: GenerationRole | None = None
    judge: JudgeRole | None = None
    embedding: EmbeddingRole | None = None
    enrichment: EnrichmentRole | None = None

    if "generator" in role_names:
        generation = resolve_generation_role(
            settings,
            provider_override=generator_provider,
            model_override=generator_model,
        )
    if "judge" in role_names:
        judge = resolve_judge_role(settings)

    qwen_endpoint: str | None = None
    if role_names & {"embedder", "enrichment"}:
        qwen_endpoint = safe_qwen_endpoint(settings)

    embedder_override = embedding_model
    if embedding_model_loader is not None:
        embedder_override = embedding_model_loader()

    if "embedder" in role_names and "enrichment" in role_names and enrichment_enabled is not True:
        # Preserve the disabled index-build validation order: enrichment model
        # before the runtime embedder model, with both after the qwen endpoint.
        enrichment = resolve_enrichment_role(settings, endpoint=qwen_endpoint)
        embedding = resolve_embedding_role(
            settings, model_override=embedder_override, endpoint=qwen_endpoint
        )
    else:
        if "embedder" in role_names:
            embedding = resolve_embedding_role(
                settings, model_override=embedder_override, endpoint=qwen_endpoint
            )
        if "enrichment" in role_names:
            enrichment = resolve_enrichment_role(settings, endpoint=qwen_endpoint)

    required_credentials: list[str] = []
    if generation is not None and not generation.credential.configured:
        required_credentials.append(generation.credential.setting_name)
    if judge is not None and not judge.credential.configured:
        required_credentials.append(judge.credential.setting_name)
    if embedding is not None and not embedding.credential.configured:
        required_credentials.append(embedding.credential.setting_name)
    if enrichment is not None and not enrichment.credential.configured:
        if enrichment.credential.setting_name not in required_credentials:
            required_credentials.append(enrichment.credential.setting_name)

    return EffectiveRoleSnapshot(
        task=task,
        implementation=implementation,
        harness=harness,
        generation=generation,
        judge=judge,
        embedding=embedding,
        enrichment=enrichment,
        required_credentials=tuple(required_credentials),
    )
