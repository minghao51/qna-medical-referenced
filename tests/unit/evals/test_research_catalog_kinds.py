"""Catalog per-kind summarizers, parameterized fixture records and fresh snapshots."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from src.evals import research_catalog
from src.evals.research_catalog import (
    _KIND_SPECS,
    _SOURCE_BY_ID,
    CatalogSourceError,
    _fixture_records,
    get_catalog_cases,
    get_catalog_entry,
    list_catalog,
    load_source_snapshot,
    summarize_query_fixture,
)


def _write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


@pytest.fixture
def roots(tmp_path, monkeypatch):
    fixtures = tmp_path / "fixtures"
    review = tmp_path / "review"
    reference = tmp_path / "reference"
    _write_json(
        fixtures / "golden_queries_all.json",
        {"golden_queries": [{"query": "alpha"}, {"query": "beta"}]},
    )
    _write_json(
        fixtures / "golden_queries_expanded.json",
        {"golden_queries": [{"query": "beta"}]},
    )
    _write_json(
        fixtures / "golden_queries.json",
        {"golden_queries": [{"query": "alpha"}]},
    )
    _write_json(
        fixtures / "golden_conversations.json",
        {
            "golden_conversations": [
                {"conversation_id": "c1", "turns": [{"role": "user", "content": "hi"}]}
            ]
        },
    )
    _write_json(
        review / "dataset.json",
        [{"query_id": "case-1", "answerability": "answerable"}],
    )
    _write_json(review / "manifest.json", {"cases": {"case-1": {"review_status": "done"}}})
    reference.mkdir(parents=True)
    (reference / "reference_ranges.csv").write_text("a,b\n1,2\n", encoding="utf-8")
    monkeypatch.setattr(research_catalog, "FIXTURE_ROOT", fixtures)
    monkeypatch.setattr(research_catalog, "REVIEW_ROOT", review)
    monkeypatch.setattr(research_catalog, "REFERENCE_ROOT", reference)
    return {"fixtures": fixtures, "review": review, "reference": reference}


def test_load_source_snapshot_reads_fresh_bytes_and_digest_per_call(roots):
    source = _SOURCE_BY_ID["golden-all"]
    path = roots["fixtures"] / "golden_queries_all.json"
    before_bytes = path.read_bytes()
    before = load_source_snapshot(source)
    assert before.data == before_bytes
    assert before.revision_sha256 == hashlib.sha256(before_bytes).hexdigest()
    assert before.parsed == {"golden_queries": [{"query": "alpha"}, {"query": "beta"}]}

    _write_json(path, {"golden_queries": [{"query": "gamma"}]})
    after_bytes = path.read_bytes()
    after = load_source_snapshot(source)
    assert after.data == after_bytes
    assert after.revision_sha256 == hashlib.sha256(after_bytes).hexdigest()
    assert after.revision_sha256 != before.revision_sha256
    assert after.parsed == {"golden_queries": [{"query": "gamma"}]}

    catalog = list_catalog()
    all_entry = next(item for item in catalog["datasets"] if item["catalog_id"] == "golden-all")
    assert all_entry["revision_sha256"] == after.revision_sha256
    assert catalog["overlap"][0]["left_revision"] == after.revision_sha256


def test_load_source_snapshot_optional_parse_for_csv_source(roots):
    source = _SOURCE_BY_ID["lab-reference"]
    snapshot = load_source_snapshot(source, parse_json=False)
    assert snapshot.data == b"a,b\n1,2\n"
    assert snapshot.revision_sha256 == hashlib.sha256(snapshot.data).hexdigest()
    assert snapshot.parsed is None


def test_fixture_records_parameters_preserve_query_and_conversation_validation():
    query_data = {"golden_queries": [{"query": "alpha"}]}
    records, turns = _fixture_records(query_data, records_key="golden_queries", require_turns=False)
    assert records == [{"query": "alpha"}]
    assert turns == 0

    with pytest.raises(CatalogSourceError) as exc_info:
        _fixture_records(
            {"golden_queries": [{"no_query": True}]},
            records_key="golden_queries",
            require_turns=False,
        )
    assert (exc_info.value.reason, exc_info.value.availability) == (
        "schema_mismatch",
        "malformed",
    )

    conversation_data = {
        "golden_conversations": [
            {"conversation_id": "c1", "turns": [{"role": "user"}, {"role": "assistant"}]}
        ]
    }
    records, turns = _fixture_records(
        conversation_data, records_key="golden_conversations", require_turns=True
    )
    assert len(records) == 1
    assert turns == 2

    with pytest.raises(CatalogSourceError) as exc_info:
        _fixture_records(
            {"golden_conversations": [{"turns": "not-a-list"}]},
            records_key="golden_conversations",
            require_turns=True,
        )
    assert exc_info.value.reason == "schema_mismatch"

    with pytest.raises(CatalogSourceError) as exc_info:
        _fixture_records({"golden_queries": []}, records_key="golden_queries", require_turns=False)
    assert exc_info.value.reason == "schema_mismatch"


def test_fixture_records_keep_record_cap_reason(monkeypatch):
    monkeypatch.setattr(research_catalog, "MAX_RECORDS", 1)
    with pytest.raises(CatalogSourceError) as exc_info:
        _fixture_records(
            {"golden_queries": [{"query": "a"}, {"query": "b"}]},
            records_key="golden_queries",
            require_turns=False,
        )
    assert (exc_info.value.reason, exc_info.value.availability) == (
        "record_cap_exceeded",
        "unsupported",
    )


def test_kind_dispatch_table_covers_every_catalog_kind(roots):
    expected = {
        "query_fixture",
        "conversation_fixture",
        "review_dataset",
        "reference_csv",
        "retrieval_index",
    }
    assert set(_KIND_SPECS) == expected
    for kind, spec in _KIND_SPECS.items():
        assert callable(spec.summarize), kind


def test_summarizers_preserve_malformed_and_available_outcomes(roots, monkeypatch):
    fixtures = roots["fixtures"]
    review = roots["review"]
    reference = roots["reference"]

    _write_json(fixtures / "golden_queries.json", {"golden_queries": []})
    _write_json(
        fixtures / "golden_conversations.json",
        {"golden_conversations": [{"conversation_id": "c1", "turns": "bad"}]},
    )
    _write_json(review / "dataset.json", {"not": "a list"})
    (reference / "reference_ranges.csv").write_bytes(b"\xff\xfe")

    assert get_catalog_entry("golden-original")["availability"] == "malformed"
    assert get_catalog_entry("golden-original")["availability_reason"] == "schema_mismatch"
    assert get_catalog_entry("golden-conversations")["availability"] == "malformed"
    assert get_catalog_entry("golden-conversations")["availability_reason"] == "schema_mismatch"
    assert get_catalog_entry("d11-review")["availability"] == "malformed"
    assert get_catalog_entry("d11-review")["availability_reason"] == "schema_mismatch"
    assert get_catalog_entry("lab-reference")["availability"] == "malformed"
    assert get_catalog_entry("lab-reference")["availability_reason"] == "schema_mismatch"

    index_entry = get_catalog_entry("d11-index")
    assert index_entry["availability"] == "inventory_reference"
    assert index_entry["inventory_ref"] == "/documents"

    _write_json(
        fixtures / "golden_conversations.json",
        {"golden_conversations": [{"conversation_id": "c1", "turns": []}]},
    )
    entry = get_catalog_entry("golden-conversations")
    assert entry["availability"] == "available"
    assert entry["record_count"] == 1
    assert entry["turn_count"] == 0
    page = get_catalog_cases(
        "golden-conversations", revision=entry["revision_sha256"], limit=20, offset=0
    )
    assert page["items"][0]["question"] is None
    assert page["items"][0]["source_case_id"] == "c1"


def test_summarizer_functions_exist_and_return_empty_entry_shape(roots, monkeypatch):
    fixtures = roots["fixtures"]
    (fixtures / "golden_queries_all.json").unlink()
    source = _SOURCE_BY_ID["golden-all"]
    summary = summarize_query_fixture(source)
    assert summary["availability"] == "missing"
    assert summary["availability_reason"] == "file_missing"
    assert summary["record_count"] is None
    assert summary["revision_sha256"] is None
    for name in (
        "summarize_reference_csv",
        "summarize_query_fixture",
        "summarize_conversation_fixture",
        "summarize_review_dataset",
        "summarize_retrieval_index",
    ):
        assert callable(getattr(research_catalog, name))
