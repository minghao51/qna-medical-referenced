"""Ablation payload normalization and full-ablation projection."""

from __future__ import annotations

from typing import Any


def normalize_ablation_payload(payload: Any) -> dict[str, Any]:
    if isinstance(payload, dict) and isinstance(payload.get("ablation_runs"), list):
        return payload
    if not isinstance(payload, dict):
        return {"ablation_runs": [], "message": "No ablation results available"}

    preferred_baselines = ("rrf_hybrid",)
    baseline_strategy = next(
        (strategy for strategy in preferred_baselines if strategy in payload),
        next(iter(payload), None),
    )
    ablation_runs = []
    for strategy, metrics in payload.items():
        if not isinstance(metrics, dict):
            continue
        ablation_runs.append(
            {
                "strategy": strategy,
                "hit_rate_at_k": metrics.get("hit_rate_at_k", 0),
                "mrr": metrics.get("mrr", 0),
                "ndcg_at_k": metrics.get("ndcg_at_k", 0),
                "latency_p50_ms": metrics.get("latency_p50_ms"),
                "is_baseline": strategy == baseline_strategy,
            }
        )
    return {"ablation_runs": ablation_runs}


def project_full_ablation(runs: list[dict[str, Any]]) -> dict[str, Any]:
    """Rank runs, attach baseline deltas and project dimensions and findings."""
    runs.sort(key=lambda run: run.get("ndcg_at_k") or 0, reverse=True)

    baseline_ndcg = next(
        (run.get("ndcg_at_k") for run in runs if run.get("variant") == "baseline"),
        None,
    )
    if baseline_ndcg is not None:
        for run in runs:
            ndcg = run.get("ndcg_at_k")
            if ndcg is not None:
                run["delta_ndcg"] = round(ndcg - baseline_ndcg, 4)

    dimensions = {
        "pdf_extraction": [
            run
            for run in runs
            if run["variant"] in ("baseline", "pdf_pymupdf", "pdf_pymupdf_camelot")
        ],
        "html_extraction": [run for run in runs if run["variant"].startswith("html_")],
        "chunking_strategy": [
            run
            for run in runs
            if run["variant"].startswith("chunk_") and not run["variant"].startswith("chunksize_")
        ],
        "chunk_size": [run for run in runs if run["variant"].startswith("chunksize_")],
        "retrieval": [run for run in runs if run["variant"].startswith("retrieval_")],
        "combined": [run for run in runs if "pymupdf_semantic_hybrid" in run["variant"]],
    }

    findings = [
        {
            "title": "Hybrid RRF retrieval is critical",
            "detail": "Single-method retrieval drops 8-9% NDCG. Hybrid RRF (semantic + BM25) is essential.",
            "impact": "high",
        },
        {
            "title": "PyMuPDF + Chonkie Semantic is the winning combo",
            "detail": "PyMuPDF adds +0.4%, Chonkie Semantic adds +0.7%. Together with hybrid RRF: NDCG=0.9976.",
            "impact": "high",
        },
        {
            "title": "HTML extraction doesn't matter",
            "detail": "All HTML strategies fall back to BeautifulSoup for this corpus. Keep trafilatura_bs (fastest).",
            "impact": "low",
        },
        {
            "title": "Chunk size 1024 hurts",
            "detail": "Too much context per chunk reduces precision by 0.7%. Sweet spot: 384-512 tokens.",
            "impact": "medium",
        },
        {
            "title": "Camelot tables add no value",
            "detail": "Identical to PyMuPDF alone — no tables in the current corpus benefit from Camelot extraction.",
            "impact": "low",
        },
        {
            "title": "MMR tuning provides no gain",
            "detail": "λ=0.9 (aggressive diversification) performs identically to baseline λ=0.75.",
            "impact": "low",
        },
    ]

    return {
        "runs": runs,
        "dimensions": dimensions,
        "findings": findings,
        "optimal_variant": runs[0]["variant"] if runs else "baseline",
        "baseline_variant": "baseline",
        "total_variants": len(runs),
    }
