"""Evaluation usecases behind ``src.app.routes.evaluation``.

The route passes its module configuration (patched by tests) explicitly; the
service is still constructed per call so run artifacts are re-read per request.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from src.evals.artifact_service import EvaluationService
from src.evals.assessment.single_evaluation import (
    EvaluationDependencyMissingError,
)
from src.evals.assessment.single_evaluation import evaluate_single as _evaluate_single

_DEFAULT_COMPREHENSIVE_ABLATION_DIR = Path("data/evals_comprehensive_ablation")

__all__ = [
    "EvaluationDependencyMissingError",
    "EvaluationService",
    "build_evaluation_service",
    "evaluate_single",
]


def build_evaluation_service(
    *,
    evals_dir: Path,
    latest_pointer: Path,
    comprehensive_ablation_dir: Path | None = None,
) -> EvaluationService:
    """Construct the evaluation artifact service for one request."""
    return EvaluationService(
        evals_dir=evals_dir,
        latest_pointer=latest_pointer,
        comprehensive_ablation_dir=(
            comprehensive_ablation_dir or _DEFAULT_COMPREHENSIVE_ABLATION_DIR
        ),
    )


async def evaluate_single(*, query: str, answer: str, context: str) -> dict[str, dict[str, Any]]:
    """Evaluate one query-answer-context triple via the assessment layer."""
    return await _evaluate_single(query=query, answer=answer, context=context)
