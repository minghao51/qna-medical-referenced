"""Layer-agnostic domain exceptions.

These carry HTTP-ish semantics (status codes) but depend on no web framework,
so any layer (infra, usecases, rag, ...) can raise them. The FastAPI-specific
handlers live in src/app/exceptions.py, which re-exports these for
backward compatibility.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass
class AppError(Exception):
    """Base application exception with HTTP semantics."""

    message: str
    status_code: int = 500
    code: str = "application_error"
    extra: dict[str, Any] | None = None


class UpstreamServiceError(AppError):
    def __init__(self, message: str = "Upstream service failure"):
        super().__init__(message=message, status_code=502, code="upstream_service_error")


class StorageError(AppError):
    def __init__(self, message: str = "Storage operation failed"):
        super().__init__(message=message, status_code=500, code="storage_error")


class ArtifactNotFoundError(AppError, FileNotFoundError):
    """A requested evaluation artifact or run directory is missing."""

    def __init__(self, message: str = "Artifact not found") -> None:
        AppError.__init__(self, message=message, status_code=404, code="artifact_not_found")
        Exception.__init__(self, message)


class InvalidArtifactSelectionError(AppError, ValueError):
    """An explicit artifact or run selection was not confined/valid."""

    def __init__(self, message: str = "Invalid artifact selection") -> None:
        AppError.__init__(self, message=message, status_code=400, code="invalid_artifact_selection")
        Exception.__init__(self, message)


class MalformedArtifactError(AppError, ValueError):
    """An artifact exists but its contents cannot be projected safely."""

    def __init__(self, message: str = "Malformed artifact") -> None:
        AppError.__init__(self, message=message, status_code=500, code="malformed_artifact")
        Exception.__init__(self, message)
