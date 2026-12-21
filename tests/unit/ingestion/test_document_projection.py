"""Single document metadata projection shared by list items and detail."""

from __future__ import annotations

from typing import Any, cast

from src.ingestion.indexing.listing import (
    DocumentListingMixin,
    project_document_metadata,
)
from src.usecases.documents import project_document_detail


class _FakeCollection:
    def __init__(self, records: list[dict[str, Any]]) -> None:
        self.records = records

    def get(self, *, where=None, limit: int, offset: int, include: list[str]) -> dict[str, Any]:
        del include
        records = self.records
        page = records[offset : offset + limit]
        return {
            "ids": [record["id"] for record in page],
            "documents": [record["content"] for record in page],
            "metadatas": [record["metadata"] for record in page],
        }


class _Listing(DocumentListingMixin):
    def __init__(self, records: list[dict[str, Any]]) -> None:
        self._collection = cast(Any, _FakeCollection(records))
        self._doc_metadatas = [record["metadata"] for record in records]
        self._index_metadata = {}

    def _rebuild_index_if_needed(self) -> None:
        return None


def test_project_document_metadata_defaults_and_url_sanitization():
    metadata = {
        "source": "a.pdf",
        "page": 4,
        "source_type": "pdf",
        "source_class": "guideline_pdf",
        "content_type": "paragraph",
        "canonical_label": "Lipid guideline",
        "display_label": None,
        "logical_name": "lipid_guideline",
        "source_url": "javascript:alert(1)",
        "domain": "example.org",
    }
    assert project_document_metadata(metadata) == {
        "source": "a.pdf",
        "page": 4,
        "source_type": "pdf",
        "source_class": "guideline_pdf",
        "content_type": "paragraph",
        "canonical_label": "Lipid guideline",
        "display_label": None,
        "logical_name": "lipid_guideline",
        "source_url": None,
        "domain": "example.org",
    }
    assert project_document_metadata({}) == {
        "source": "",
        "page": None,
        "source_type": "",
        "source_class": "",
        "content_type": "",
        "canonical_label": None,
        "display_label": None,
        "logical_name": None,
        "source_url": None,
        "domain": None,
    }


def test_list_items_and_detail_use_the_same_projection_without_extra_keys():
    records = [
        {
            "id": "doc-1",
            "content": "x" * 300,
            "metadata": {
                "source": "a.pdf",
                "page": 4,
                "source_type": "pdf",
                "source_class": "guideline_pdf",
                "content_type": "paragraph",
                "canonical_label": "Lipid guideline",
                "logical_name": "lipid_guideline",
                "source_url": "https://example.org/guideline",
                "domain": "example.org",
            },
        }
    ]
    page = _Listing(records).list_documents_paginated(limit=10, offset=0)
    item = page["items"][0]
    assert item["source"] == "a.pdf"
    assert item["source_type"] == "pdf"
    assert item["source_class"] == "guideline_pdf"
    assert item["content_type"] == "paragraph"
    assert item["canonical_label"] == "Lipid guideline"
    assert item["source_url"] == "https://example.org/guideline"
    assert item["content_preview"] == "x" * 200
    assert item["content_length"] == 300

    result = {
        "id": "doc-1",
        "content": "excerpt",
        "metadata": records[0]["metadata"],
        "content_length": 7,
    }
    detail = project_document_detail(result)
    assert detail == {
        "id": "doc-1",
        "content": "excerpt",
        "metadata": records[0]["metadata"],
        "content_length": 7,
        "canonical_label": "Lipid guideline",
        "display_label": None,
        "logical_name": "lipid_guideline",
        "source_url": "https://example.org/guideline",
        "domain": "example.org",
        "source_type": "pdf",
        "source_class": "guideline_pdf",
        "page": 4,
    }


def test_detail_maps_empty_metadata_fields_to_none_like_before():
    detail = project_document_detail(
        {
            "id": "doc-2",
            "content": "body",
            "metadata": {
                "source_url": "javascript:alert(1)",
                "source_type": "",
                "source_class": "",
            },
            "content_length": 4,
        }
    )
    assert detail["source_url"] is None
    assert detail["source_type"] is None
    assert detail["source_class"] is None
    assert detail["page"] is None
    assert detail["canonical_label"] is None
    assert detail["domain"] is None

    non_dict = project_document_detail(
        {"id": "doc-3", "content": "body", "metadata": "bad", "content_length": 4}
    )
    assert non_dict["source_url"] is None
    assert non_dict["metadata"] == "bad"
