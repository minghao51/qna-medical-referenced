"""DeepEval-compatible judge wrappers for the existing provider routes.

Judge-provider selection is independent of generation when configured, while
``judge_provider=None`` preserves the legacy generation-provider behavior.
"""

from __future__ import annotations

import asyncio
import importlib.util
import math
import os
from typing import TYPE_CHECKING, Any, Literal, cast

import httpx
from openai import DEFAULT_MAX_RETRIES, AsyncOpenAI, OpenAI

from src.config.effective_roles import (
    SUPPORTED_PROVIDERS,
    SUPPORTED_TASKS,
    credential_info,
    credential_secret_value,
    credential_setting_name,
    effective_judge_model,
    resolve_effective_roles,
    resolve_generation_role,
    safe_model_name,
    validate_effective_role_request,
)
from src.config.effective_roles import (
    resolve_judge_provider as _resolve_judge_provider,
)
from src.config.effective_roles import (
    safe_pydantic_ai_endpoint as _resolver_safe_pydantic_ai_endpoint,
)
from src.config.effective_roles import (
    safe_qwen_endpoint as _resolver_safe_qwen_endpoint,
)
from src.config.settings import settings
from src.infra.usage import usage_call

if TYPE_CHECKING:
    from deepeval.models import DeepEvalBaseLLM
else:
    try:
        from deepeval.models import DeepEvalBaseLLM
    except ModuleNotFoundError:

        class DeepEvalBaseLLM:
            """Fallback base class when the optional deepeval extra is absent."""


if "DEEPEVAL_TELEMETRY_OPT_OUT" not in os.environ:
    os.environ["DEEPEVAL_TELEMETRY_OPT_OUT"] = "1"

if TYPE_CHECKING:
    from src.evals.pydantic_ai_judge import PydanticAIJudgeModel

JudgeProvider = Literal["qwen", "gemini", "litellm", "pydantic-ai"]

_SUPPORTED_PROVIDERS = SUPPORTED_PROVIDERS
_SUPPORTED_TASKS = SUPPORTED_TASKS

_GENERATION_TIMEOUT_SECONDS = 30.0
_GENERATION_TEMPERATURE = 0.7
_GENERATION_MAX_TOKENS = 2048
_EMBEDDING_TIMEOUT_SECONDS = 30.0
_EMBEDDING_DIMENSIONS = 768
_MEDICAL_RUBRIC_SOURCE = "src.evals.metrics.medical.METRIC_SPECS"
_MEDICAL_RUBRIC_METRICS = (
    "factual_accuracy",
    "completeness",
    "clinical_relevance",
    "clarity",
    "answer_relevancy",
    "faithfulness",
)


def _judge_parameters() -> tuple[float, int, float]:
    temperature = settings.llm.judge_temperature
    max_tokens = settings.llm.judge_max_tokens
    timeout_seconds = settings.deepeval.deepeval_metric_timeout_seconds
    if (
        isinstance(temperature, bool)
        or not isinstance(temperature, (int, float))
        or not math.isfinite(temperature)
        or not 0 <= temperature <= 2
    ):
        raise ValueError("Judge temperature must be a finite value from 0 through 2.")
    if isinstance(max_tokens, bool) or not isinstance(max_tokens, int) or max_tokens < 1:
        raise ValueError("Judge max tokens must be a positive integer.")
    if (
        isinstance(timeout_seconds, bool)
        or not isinstance(timeout_seconds, (int, float))
        or not math.isfinite(timeout_seconds)
        or timeout_seconds <= 0
    ):
        raise ValueError("Judge timeout must be a finite positive number of seconds.")
    return float(temperature), max_tokens, float(timeout_seconds)


def _safe_model_name(value: str) -> str:
    return safe_model_name(value)


def _safe_qwen_endpoint() -> str:
    """Return only known DashScope routes (legacy + workspace MaaS), never arbitrary URL parts."""
    return _resolver_safe_qwen_endpoint(settings)


def _credential(provider: JudgeProvider) -> tuple[str, bool]:
    credential_provider = provider if credential_setting_name(provider) is not None else "litellm"
    credential = credential_info(settings, credential_provider)
    return credential.setting_name, credential.configured


def _judge_model_name(provider: JudgeProvider, tier: str) -> str:
    return effective_judge_model(settings, provider, tier)


def _safe_pydantic_ai_endpoint() -> str:
    """Return the configured OpenCode Go route only when it is a plain HTTPS /v1 URL."""
    return _resolver_safe_pydantic_ai_endpoint(settings)


def _raise_cleanup_errors(label: str, errors: list[BaseException]) -> None:
    if not errors:
        return
    cancellation = next(
        (error for error in errors if isinstance(error, asyncio.CancelledError)), None
    )
    if cancellation is not None:
        for error in errors:
            if error is not cancellation:
                cancellation.add_note(f"Additional {label} cleanup failure: {type(error).__name__}")
        raise cancellation
    if len(errors) == 1:
        raise errors[0]
    raise BaseExceptionGroup(f"{label} cleanup failed", errors)


class QwenModel(DeepEvalBaseLLM):
    """DeepEval judge wrapper using the OpenAI-compatible DashScope route."""

    def __init__(self, model: str):
        self.usage_role = "judge"
        self.model_name = _safe_model_name(model)
        self.name = self.model_name
        self.model = self
        self.temperature, self.max_tokens, self.timeout_seconds = _judge_parameters()
        _safe_qwen_endpoint()
        api_key = credential_secret_value(settings, "qwen")
        self.client = OpenAI(
            api_key=api_key,
            base_url=settings.llm.qwen_base_url,
            timeout=self.timeout_seconds,
            max_retries=0,
        )
        self.async_client = AsyncOpenAI(
            api_key=api_key,
            base_url=settings.llm.qwen_base_url,
            timeout=self.timeout_seconds,
            max_retries=0,
        )

    def load_model(self) -> QwenModel:
        return self

    def generate(self, prompt: str) -> str:
        with usage_call(role=self.usage_role, provider="openai") as usage:
            response = self.client.chat.completions.create(
                model=self.model_name,
                messages=[{"role": "user", "content": prompt}],
                temperature=self.temperature,
                max_tokens=self.max_tokens,
                timeout=self.timeout_seconds,
            )
            if usage is not None:
                usage.record_response(response)
        if response.choices and response.choices[0].message.content:
            return str(response.choices[0].message.content)
        return ""

    async def a_generate(self, prompt: str) -> str:
        async with asyncio.timeout(self.timeout_seconds):
            with usage_call(role=self.usage_role, provider="openai") as usage:
                response = await self.async_client.chat.completions.create(
                    model=self.model_name,
                    messages=[{"role": "user", "content": prompt}],
                    temperature=self.temperature,
                    max_tokens=self.max_tokens,
                    timeout=self.timeout_seconds,
                )
                if usage is not None:
                    usage.record_response(response)
        if response.choices and response.choices[0].message.content:
            return str(response.choices[0].message.content)
        return ""

    def close(self) -> None:
        """Close the sync transport; use ``aclose`` to also close the async one."""
        self.client.close()

    async def aclose(self) -> None:
        """Close the async transport on its owning loop and the sync transport."""
        errors: list[BaseException] = []
        try:
            await self.async_client.close()
        except BaseException as exc:
            errors.append(exc)
        try:
            self.client.close()
        except BaseException as exc:
            errors.append(exc)
        _raise_cleanup_errors("Qwen judge", errors)

    def get_model_name(self) -> str:
        return self.model_name

    def supports_json_mode(self) -> bool:
        return False

    def supports_structured_outputs(self) -> bool:
        return False

    def supports_temperature(self) -> bool:
        return True


class LiteLLMJudgeModel(DeepEvalBaseLLM):
    """DeepEval judge wrapper using the configured LiteLLM route."""

    def __init__(self, model: str):
        self.usage_role = "judge"
        self.model_name = _safe_model_name(model)
        self.name = self.model_name
        self.model = self
        self._api_key = credential_secret_value(settings, "litellm")
        self.temperature, self.max_tokens, self.timeout_seconds = _judge_parameters()

    def load_model(self) -> LiteLLMJudgeModel:
        return self

    @staticmethod
    def _require_bounded_policy(litellm: Any) -> None:
        if litellm.model_fallbacks is not None or litellm.num_retries:
            raise RuntimeError("Global LiteLLM retries/fallbacks are unsupported for judge calls")

    def generate(self, prompt: str) -> str:
        import litellm

        self._require_bounded_policy(litellm)
        with usage_call(role=self.usage_role, provider="litellm") as usage:
            response: Any = litellm.completion(
                model=self.model_name,
                messages=[{"role": "user", "content": prompt}],
                temperature=self.temperature,
                max_tokens=self.max_tokens,
                timeout=self.timeout_seconds,
                max_retries=0,
                num_retries=0,
                api_key=self._api_key,
            )
            if usage is not None:
                usage.record_response(response)
        if response.choices and response.choices[0].message.content:
            return str(response.choices[0].message.content)
        return ""

    async def a_generate(self, prompt: str) -> str:
        import litellm

        self._require_bounded_policy(litellm)
        async with asyncio.timeout(self.timeout_seconds):
            with usage_call(role=self.usage_role, provider="litellm") as usage:
                response: Any = await litellm.acompletion(
                    model=self.model_name,
                    messages=[{"role": "user", "content": prompt}],
                    temperature=self.temperature,
                    max_tokens=self.max_tokens,
                    timeout=self.timeout_seconds,
                    max_retries=0,
                    num_retries=0,
                    api_key=self._api_key,
                )
                if usage is not None:
                    usage.record_response(response)
        if response.choices and response.choices[0].message.content:
            return str(response.choices[0].message.content)
        return ""

    def close(self) -> None:
        """LiteLLM sessions are library-global and are not owned by this wrapper."""

    async def aclose(self) -> None:
        """Do not close LiteLLM's shared process-global session."""

    def get_model_name(self) -> str:
        return self.model_name

    def supports_json_mode(self) -> bool:
        return False

    def supports_structured_outputs(self) -> bool:
        return False

    def supports_temperature(self) -> bool:
        return True


class GeminiJudgeModel(DeepEvalBaseLLM):
    """DeepEval judge wrapper using Gemini's public async HTTPX transport."""

    def __init__(self, model: str):
        from google import genai
        from google.genai import types

        self.usage_role = "judge"
        self.model_name = _safe_model_name(model)
        self.name = self.model_name
        self.model = self
        self.temperature, self.max_tokens, self.timeout_seconds = _judge_parameters()
        self._owned_async_http_client = httpx.AsyncClient(follow_redirects=True)
        self.client = genai.Client(
            api_key=credential_secret_value(settings, "gemini"),
            http_options=types.HttpOptions(
                httpx_async_client=self._owned_async_http_client,
                timeout=int(self.timeout_seconds * 1000),
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )

    def load_model(self) -> GeminiJudgeModel:
        return self

    def generate(self, prompt: str) -> str:
        from google.genai import types

        with usage_call(role=self.usage_role, provider="gemini") as usage:
            response = self.client.models.generate_content(
                model=self.model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    temperature=self.temperature,
                    max_output_tokens=self.max_tokens,
                    http_options=types.HttpOptions(
                        timeout=int(self.timeout_seconds * 1000),
                        retry_options=types.HttpRetryOptions(attempts=1),
                    ),
                ),
            )
            if usage is not None:
                usage.record_response(response)
        if response.text:
            return str(response.text)
        return ""

    async def a_generate(self, prompt: str) -> str:
        from google.genai import types

        async with asyncio.timeout(self.timeout_seconds):
            with usage_call(role=self.usage_role, provider="gemini") as usage:
                response = await self.client.aio.models.generate_content(
                    model=self.model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        temperature=self.temperature,
                        max_output_tokens=self.max_tokens,
                        http_options=types.HttpOptions(
                            timeout=int(self.timeout_seconds * 1000),
                            retry_options=types.HttpRetryOptions(attempts=1),
                        ),
                    ),
                )
                if usage is not None:
                    usage.record_response(response)
        if response.text:
            return str(response.text)
        return ""

    def close(self) -> None:
        """Close the sync SDK transport; use ``aclose`` for the owned async pool."""
        self.client.close()

    async def aclose(self) -> None:
        """Close SDK and owned HTTPX transports without creating a worker event loop."""
        errors: list[BaseException] = []
        try:
            await self.client.aio.aclose()
        except BaseException as exc:
            errors.append(exc)
        try:
            await self._owned_async_http_client.aclose()
        except BaseException as exc:
            errors.append(exc)
        try:
            self.client.close()
        except BaseException as exc:
            errors.append(exc)
        _raise_cleanup_errors("Gemini judge", errors)

    def get_model_name(self) -> str:
        return self.model_name

    def supports_json_mode(self) -> bool:
        return True

    def supports_structured_outputs(self) -> bool:
        return True

    def supports_temperature(self) -> bool:
        return True


def resolve_judge_provider() -> JudgeProvider:
    """Resolve the selected judge provider, inheriting the generator for legacy config."""
    return _resolve_judge_provider(settings)


def _require_judge_credential(provider: JudgeProvider) -> None:
    setting_name, configured = _credential(provider)
    if not configured:
        raise ValueError(f"Missing credential for judge provider '{provider}'; set {setting_name}.")


def _build_judge_model(
    *, tier: str, usage_role: str
) -> QwenModel | LiteLLMJudgeModel | GeminiJudgeModel | PydanticAIJudgeModel:
    """Shared parameterized constructor for light and heavy judge wrappers."""
    provider = resolve_judge_provider()
    _require_judge_credential(provider)
    model_name = _judge_model_name(provider, tier)
    model: QwenModel | LiteLLMJudgeModel | GeminiJudgeModel | PydanticAIJudgeModel
    if provider == "litellm":
        model = LiteLLMJudgeModel(model_name)
    elif provider == "gemini":
        model = GeminiJudgeModel(model_name)
    elif provider == "pydantic-ai":
        from src.evals.pydantic_ai_judge import PydanticAIJudgeModel

        model = PydanticAIJudgeModel(model_name)
    else:
        model = QwenModel(model_name)
    model.usage_role = usage_role
    return model


def get_light_model() -> QwenModel | LiteLLMJudgeModel | GeminiJudgeModel | PydanticAIJudgeModel:
    return _build_judge_model(tier="light", usage_role="judge_light")


def get_heavy_model() -> QwenModel | LiteLLMJudgeModel | GeminiJudgeModel | PydanticAIJudgeModel:
    return _build_judge_model(tier="heavy", usage_role="judge_heavy")


def _generation_details(
    provider_override: str | None = None, model_override: str | None = None
) -> tuple[Literal["qwen", "gemini", "litellm", "pydantic-ai"], str, str]:
    role = resolve_generation_role(
        settings, provider_override=provider_override, model_override=model_override
    )
    return (
        cast(Literal["qwen", "gemini", "litellm", "pydantic-ai"], role.provider),
        cast(str, role.effective_model),
        role.endpoint,
    )


def _effective_embedder_config() -> tuple[str, int]:
    from src.ingestion.indexing.factory import get_vector_store_runtime_config

    config = get_vector_store_runtime_config()
    model = config.get("embedding_model", settings.llm.embedding_model)
    batch_size = config.get("embedding_batch_size", settings.llm.embedding_batch_size)
    return safe_model_name(model), int(batch_size)


def _effective_enrichment_config() -> dict[str, Any]:
    from src.config.context import get_runtime_state

    features = dict(get_runtime_state().indexing_features)
    return {
        "hype_enabled": bool(features.get("enable_hype", settings.hype.enabled)),
        "hype_sample_rate": float(features.get("hype_sample_rate", settings.hype.sample_rate)),
        "hype_max_chunks": int(features.get("hype_max_chunks", settings.hype.max_chunks)),
        "hype_questions_per_chunk": int(
            features.get("hype_questions_per_chunk", settings.hype.questions_per_chunk)
        ),
        "keyword_extraction_enabled": bool(
            features.get("enable_keyword_extraction", settings.enrichment.enable_keyword_extraction)
        ),
        "chunk_summaries_enabled": bool(
            features.get("enable_chunk_summaries", settings.enrichment.enable_chunk_summaries)
        ),
        "keyword_extraction_sample_rate": float(
            features.get(
                "keyword_extraction_sample_rate",
                settings.enrichment.keyword_extraction_sample_rate,
            )
        ),
        "keyword_extraction_max_chunks": int(
            features.get(
                "keyword_extraction_max_chunks", settings.enrichment.keyword_extraction_max_chunks
            )
        ),
    }


def effective_roles(
    *,
    task: str = "answer_eval",
    implementation: str = "existing",
    harness: str = "deterministic_rag",
    generator_provider: str | None = None,
    generator_model: str | None = None,
) -> dict[str, Any]:
    """Return an allowlisted task snapshot without credential values.

    Supported task names describe existing execution paths only. Unimplemented
    adapters and harnesses fail instead of being recorded as effective.
    """
    validate_effective_role_request(
        task=task,
        implementation=implementation,
        harness=harness,
        generator_provider=generator_provider,
        generator_model=generator_model,
    )

    enrichment_config = _effective_enrichment_config() if task == "index_build" else {}
    enrichment_enabled = any(
        enrichment_config.get(key, False)
        for key in (
            "hype_enabled",
            "keyword_extraction_enabled",
            "chunk_summaries_enabled",
        )
    )
    generation_attempts = max(1, int(settings.retry.max_retries))
    embedder_config: tuple[str, int] | None = None

    def _load_embedding_model() -> str:
        nonlocal embedder_config
        embedder_config = _effective_embedder_config()
        return embedder_config[0]

    embedding_loader = (
        _load_embedding_model if task in {"retrieval", "answer_eval", "index_build"} else None
    )
    snapshot = resolve_effective_roles(
        settings,
        task=task,
        implementation=implementation,
        harness=harness,
        generator_provider=generator_provider,
        generator_model=generator_model,
        embedding_model_loader=embedding_loader,
        enrichment_enabled=enrichment_enabled,
    )

    roles: dict[str, Any] = {
        "generator": {"status": "not_required"},
        "judge": {"status": "not_required"},
        "embedder": {"status": "not_required"},
        "enrichment": {"status": "not_required"},
    }

    if snapshot.generation is not None:
        generation_role = snapshot.generation
        generation_credential = generation_role.credential
        roles["generator"] = {
            "provider": generation_role.provider,
            "model": generation_role.effective_model,
            "endpoint": generation_role.endpoint,
            "temperature": _GENERATION_TEMPERATURE,
            "max_tokens": _GENERATION_MAX_TOKENS,
            "timeout_seconds": _GENERATION_TIMEOUT_SECONDS,
            "retry_attempts": generation_attempts,
            "sdk_retries": 0,
            "retry_delay_seconds": max(0.0, settings.retry.retry_delay),
            "credential": {
                "setting": generation_credential.setting_name,
                "configured": generation_credential.configured,
                "required": True,
            },
        }

    if snapshot.judge is not None:
        judge_role = snapshot.judge
        judge_credential = judge_role.credential
        temperature, max_tokens, timeout_seconds = _judge_parameters()
        roles["judge"] = {
            "provider": judge_role.provider,
            "light_model": judge_role.light_model,
            "heavy_model": judge_role.heavy_model,
            "endpoint": judge_role.endpoint,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "max_tokens_parameter": (
                "max_completion_tokens"
                if judge_role.provider == "pydantic-ai"
                else ("max_output_tokens" if judge_role.provider == "gemini" else "max_tokens")
            ),
            "timeout_seconds": timeout_seconds,
            # The adapter owns its own settings.retry-bounded loop, so one direct
            # call can reach the wire more than once; other wrappers call once.
            "request_attempts": generation_attempts if judge_role.provider == "pydantic-ai" else 1,
            "sdk_retries": 0,
            "outer_metric_max_attempts": 2,
            "retry_scope": (
                "adapter settings.retry loop per direct model call; "
                "outer metric retries are separate"
                if judge_role.provider == "pydantic-ai"
                else "one direct model call; outer metric retries are separate"
            ),
            "rubric": {
                "source": _MEDICAL_RUBRIC_SOURCE,
                "metric_keys": list(_MEDICAL_RUBRIC_METRICS),
            },
            "credential": {
                "setting": judge_credential.setting_name,
                "configured": judge_credential.configured,
                "required": True,
            },
        }

    if task == "index_build" and not enrichment_enabled:
        disabled_enrichment = snapshot.enrichment
        assert disabled_enrichment is not None
        disabled_credential = disabled_enrichment.credential
        roles["enrichment"] = {
            "provider": disabled_enrichment.provider,
            "model": disabled_enrichment.effective_model,
            "endpoint": disabled_enrichment.endpoint,
            "enabled": False,
            **enrichment_config,
            "credential": {
                "setting": disabled_credential.setting_name,
                "configured": disabled_credential.configured,
                "required": False,
            },
        }

    if snapshot.embedding is not None:
        embedding_role = snapshot.embedding
        embedding_credential = embedding_role.credential
        assert embedder_config is not None
        roles["embedder"] = {
            "provider": embedding_role.provider,
            "model": embedding_role.effective_model,
            "endpoint": embedding_role.endpoint,
            "dimensions": _EMBEDDING_DIMENSIONS,
            "batch_size": embedder_config[1],
            "timeout_seconds": _EMBEDDING_TIMEOUT_SECONDS,
            "retry_attempts": generation_attempts,
            "retry_delay_seconds": max(0.0, settings.retry.retry_delay),
            "sdk_retries_per_attempt": DEFAULT_MAX_RETRIES,
            "maximum_wire_attempts": generation_attempts * (DEFAULT_MAX_RETRIES + 1),
            "credential": {
                "setting": embedding_credential.setting_name,
                "configured": embedding_credential.configured,
                "required": True,
            },
        }

    if task == "index_build" and enrichment_enabled:
        enabled_enrichment = snapshot.enrichment
        assert enabled_enrichment is not None
        enabled_credential = enabled_enrichment.credential
        roles["enrichment"] = {
            "provider": enabled_enrichment.provider,
            "model": enabled_enrichment.effective_model,
            "endpoint": enabled_enrichment.endpoint,
            "enabled": True,
            **enrichment_config,
            "temperature": _GENERATION_TEMPERATURE,
            "max_tokens": _GENERATION_MAX_TOKENS,
            "timeout_seconds": _GENERATION_TIMEOUT_SECONDS,
            "retry_attempts": generation_attempts,
            "sdk_retries": 0,
            "retry_delay_seconds": max(0.0, settings.retry.retry_delay),
            "credential": {
                "setting": enabled_credential.setting_name,
                "configured": enabled_credential.configured,
                "required": True,
            },
        }

    required_credentials = list(snapshot.required_credentials)
    needs_deepeval = task in {"judge", "answer_eval"}
    try:
        deepeval_available = importlib.util.find_spec("deepeval") is not None
    except (ImportError, ValueError):
        deepeval_available = False
    required_dependencies = ["deepeval"] if needs_deepeval else []
    missing_dependencies = ["deepeval"] if needs_deepeval and not deepeval_available else []
    return {
        "task": task,
        "implementation": implementation,
        "harness": harness,
        **roles,
        "required_credentials": required_credentials,
        "required_dependencies": required_dependencies,
        "missing_dependencies": missing_dependencies,
    }
