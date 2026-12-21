"""Single query-answer-context evaluation orchestration for the debug endpoint.

DeepEval and the medical metric factories are imported lazily inside the call
so applications without the optional ``evaluation`` dependency group can start
and the route can map a missing dependency to HTTP 503.
"""

from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger(__name__)


class EvaluationDependencyMissingError(ModuleNotFoundError):
    """Optional evaluation dependencies (DeepEval) could not be imported."""


def _load_evaluation_dependencies() -> tuple[Any, Any, Any, Any]:
    """Import DeepEval and the metric factories.

    Only this import step maps a missing module to the 503 dependency error;
    a ModuleNotFoundError raised later while creating metrics is not a missing
    dependency and propagates as before.
    """
    try:
        from deepeval.metrics.indicator import safe_a_measure
        from deepeval.test_case import LLMTestCase

        from src.evals.metrics.medical import METRIC_SPECS, create_medical_metrics
    except ModuleNotFoundError as exc:
        raise EvaluationDependencyMissingError(str(exc)) from exc
    return safe_a_measure, LLMTestCase, METRIC_SPECS, create_medical_metrics


async def evaluate_single(*, query: str, answer: str, context: str) -> dict[str, dict[str, Any]]:
    """Run every medical quality metric on one query-answer-context triple."""
    (
        safe_a_measure,
        LLMTestCase,
        METRIC_SPECS,
        create_medical_metrics,
    ) = _load_evaluation_dependencies()

    test_case = LLMTestCase(
        input=query,
        actual_output=answer,
        retrieval_context=[context],
    )

    results: dict[str, dict[str, Any]] = {}
    for spec, metric in zip(METRIC_SPECS, create_medical_metrics(), strict=True):
        try:
            await safe_a_measure(
                metric,
                test_case,
                ignore_errors=False,
                skip_on_missing_params=False,
            )
            results[spec.key] = {
                "score": metric.score if metric.score is not None else 0.0,
                "reason": metric.reason if hasattr(metric, "reason") else None,
                "error": getattr(metric, "error", None),
            }
        except Exception as e:
            logger.error("Failed to measure metric %s: %s", spec.key, e)
            results[spec.key] = {"score": 0.0, "error": "Metric evaluation failed"}
    return results
