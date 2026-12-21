"""Research dataset catalog usecases behind ``src.app.routes.research``.

Deliberately thin: its value is the stable application API that keeps the route
module independent of the ``src.evals`` package. The catalog exceptions are
re-exported here so the route maps the same status codes and detail text.
"""

from __future__ import annotations

from typing import Any

from src.evals import research_catalog
from src.evals.research_catalog import (
    CatalogCasesUnavailableError,
    CatalogNotFoundError,
    CatalogRevisionChangedError,
    CatalogUnavailableError,
)

__all__ = [
    "CatalogCasesUnavailableError",
    "CatalogNotFoundError",
    "CatalogRevisionChangedError",
    "CatalogUnavailableError",
    "get_dataset",
    "get_dataset_cases",
    "list_datasets",
]


def list_datasets() -> dict[str, Any]:
    """Return the bounded catalog listing and overlap projection."""
    return research_catalog.list_catalog()


def get_dataset(dataset_id: str) -> dict[str, Any]:
    """Return the current metadata for one allowlisted logical catalog ID."""
    return research_catalog.get_catalog_entry(dataset_id)


def get_dataset_cases(dataset_id: str, *, revision: str, limit: int, offset: int) -> dict[str, Any]:
    """Return revision-bound case rows for one allowlisted catalog ID."""
    return research_catalog.get_catalog_cases(
        dataset_id, revision=revision, limit=limit, offset=offset
    )
