"""HTTP translation for typed artifact errors keeps current status/detail mapping."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from src.app.routes._errors import translate_artifact_error
from src.core.exceptions import (
    ArtifactNotFoundError,
    InvalidArtifactSelectionError,
    MalformedArtifactError,
)
from src.evals.artifact_service import InvalidRunDirectoryError


def test_invalid_selection_maps_to_400_with_existing_detail():
    for error in (
        InvalidRunDirectoryError("Invalid run directory identifier"),
        InvalidArtifactSelectionError("other selection"),
    ):
        with pytest.raises(HTTPException) as exc_info:
            raise translate_artifact_error(error)
        assert exc_info.value.status_code == 400
        assert exc_info.value.detail == "Invalid run directory identifier"


def test_not_found_maps_to_404_with_exception_message():
    for error in (
        ArtifactNotFoundError("Run directory not found: x"),
        FileNotFoundError("Step metrics not found"),
    ):
        with pytest.raises(HTTPException) as exc_info:
            raise translate_artifact_error(error)
        assert exc_info.value.status_code == 404
        assert exc_info.value.detail == str(error)


def test_malformed_maps_to_500_with_exception_message():
    error = MalformedArtifactError("Stage metrics are malformed")
    with pytest.raises(HTTPException) as exc_info:
        raise translate_artifact_error(error)
    assert exc_info.value.status_code == 500
    assert exc_info.value.detail == "Stage metrics are malformed"
