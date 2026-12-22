"""Read-only runtime configuration view for API consumers.

Usecase facade (roadmap P3.3): the config route no longer imports
``ingestion.steps.*`` directly. The view is assembled from the
``RuntimeState`` overlay (``config/``), static settings, and the
runtime retrieval config exposed by ``rag``.
"""

from __future__ import annotations

from typing import Any

from src.config import settings
from src.config.context import get_runtime_state
from src.config.effective_roles import (
    ENRICHMENT_PROVIDER,
    configured_embedding_model,
    configured_enrichment_model,
    resolved_generation_model,
    select_generation_provider,
)
from src.rag import get_runtime_retrieval_config


def get_runtime_config_view(*, llm_client: Any = None) -> dict[str, Any]:
    """Return serving options and next-build flags, not proof of index provenance."""
    state = get_runtime_state()
    retrieval_cfg = get_runtime_retrieval_config()
    features = state.indexing_features
    provider = select_generation_provider(settings)
    model = getattr(llm_client, "model", None)
    if not isinstance(model, str):
        model = resolved_generation_model(settings, provider, fallback_field="model_name")

    return {
        "retrieval": {
            "search_mode": retrieval_cfg["search_mode"],
            "enable_diversification": retrieval_cfg["enable_diversification"],
            "mmr_lambda": retrieval_cfg["mmr_lambda"],
            "overfetch_multiplier": retrieval_cfg["overfetch_multiplier"],
            "max_chunks_per_source_page": retrieval_cfg["max_chunks_per_source_page"],
            "max_chunks_per_source": retrieval_cfg["max_chunks_per_source"],
            "top_k": retrieval_cfg.get("top_k", 5),
            "enable_hyde": retrieval_cfg["enable_hyde"],
            "hyde_max_length": retrieval_cfg["hyde_max_length"],
            "enable_hype": retrieval_cfg["enable_hype"],
            "enable_reranking": retrieval_cfg["enable_reranking"],
            "reranking_mode": retrieval_cfg["reranking_mode"],
            "enable_medical_expansion": retrieval_cfg["enable_medical_expansion"],
            "medical_expansion_provider": retrieval_cfg["medical_expansion_provider"],
            "enable_query_understanding": retrieval_cfg["enable_query_understanding"],
        },
        "ingestion": {
            "structured_chunking_enabled": bool(state.structured_chunking_enabled),
            "page_classification_enabled": bool(state.page_classification_enabled),
            "index_only_classified_pages": bool(state.index_only_classified_pages),
            "html_extractor_strategy": str(state.html_extractor_strategy),
            "html_extractor_mode": str(state.html_extractor_mode),
            "pdf_extractor_strategy": str(state.pdf_extractor_strategy),
            "pdf_table_extractor": str(state.pdf_table_extractor),
            "enable_hype": bool(features.get("enable_hype", settings.hype.enabled)),
            "configuration_scope": "next_build",
        },
        "enrichment": {
            "configuration_scope": "next_build",
            "enable_keyword_extraction": bool(
                features.get(
                    "enable_keyword_extraction", settings.enrichment.enable_keyword_extraction
                )
            ),
            "enable_chunk_summaries": bool(
                features.get("enable_chunk_summaries", settings.enrichment.enable_chunk_summaries)
            ),
            "provider": ENRICHMENT_PROVIDER,
            "model_name": configured_enrichment_model(settings),
        },
        "llm": {
            "provider": provider,
            "model_name": model,
            "embedding_model": configured_embedding_model(settings),
        },
        "production_profile": state.production_profile,
        "configured_production_profile": settings.production.production_profile,
    }
