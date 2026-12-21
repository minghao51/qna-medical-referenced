"""Document usecases behind ``src.app.routes.documents``.

The route keeps only HTTP mapping; the detail projection and URL sanitization
come from the single metadata projection shared with the listing path.
"""

from __future__ import annotations

from typing import Any

from src.ingestion.indexing.listing import project_document_metadata

__all__ = ["project_document_detail"]


def project_document_detail(result: dict[str, Any]) -> dict[str, Any]:
    """Project one document lookup result for the detail response."""
    metadata = result.get("metadata") or {}
    metadata = metadata if isinstance(metadata, dict) else {}
    projected = project_document_metadata(metadata)
    return {
        **result,
        "canonical_label": projected["canonical_label"],
        "display_label": projected["display_label"],
        "logical_name": projected["logical_name"],
        "source_url": projected["source_url"],
        "domain": projected["domain"],
        "source_type": projected["source_type"] or None,
        "source_class": projected["source_class"] or None,
        "page": projected["page"],
    }
