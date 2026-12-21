"""HTTP translation for evaluation artifact errors.

Clause precedence is part of the HTTP contract: ``InvalidRunDirectoryError`` is a
``ValueError`` subclass, so it must be translated before any ``ValueError``
handler maps a 400 to a 500.
"""

from __future__ import annotations

from fastapi import HTTPException

from src.evals.artifact_service import InvalidRunDirectoryError

INVALID_RUN_DIRECTORY_DETAIL = "Invalid run directory identifier"

__all__ = ["InvalidRunDirectoryError", "translate_artifact_error"]


def translate_artifact_error(exc: BaseException) -> HTTPException:
    """Map an artifact-layer error to the HTTP error its call sites returned.

    ``InvalidRunDirectoryError`` becomes 400 and ``FileNotFoundError`` becomes
    404 with the exception message as detail. Every current site uses the same
    detail literals, so no per-site text parameter is required.
    """
    if isinstance(exc, InvalidRunDirectoryError):
        return HTTPException(status_code=400, detail=INVALID_RUN_DIRECTORY_DETAIL)
    if isinstance(exc, FileNotFoundError):
        return HTTPException(status_code=404, detail=str(exc))
    raise TypeError(f"Unsupported artifact error: {type(exc).__name__}")
