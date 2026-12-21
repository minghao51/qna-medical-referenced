"""Response model for the read-only documents list endpoint."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel


class DocumentsListResponse(BaseModel):
    total: int
    offset: int
    limit: int
    items: list[dict[str, Any]]
    source_type_counts: dict[str, int]
    global_source_type_counts: dict[str, int]
    index_metadata: dict[str, Any]
    index_identity: str | None = None
