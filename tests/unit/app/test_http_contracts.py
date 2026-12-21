"""Record or compare the HTTP contract against committed baselines.

Run normally to compare the current server against ``tests/fixtures/contracts/http``.
Set ``QNA_RECORD_CONTRACTS=1`` only to record baselines from the current server.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from tests.unit.app.contract_capture import (
    Request,
    capture,
    compare,
    load_fixture,
    write_fixture,
)
from tests.unit.app.contract_scenarios import (
    SCENARIO_BUILDERS,
    VOLATILE_FIELDS,
    contract_client,
)

FIXTURE_DIR = Path(__file__).resolve().parents[2] / "fixtures" / "contracts" / "http"
RECORD = os.environ.get("QNA_RECORD_CONTRACTS") == "1"


@pytest.mark.parametrize("group", sorted(SCENARIO_BUILDERS))
def test_http_contract(group, monkeypatch, tmp_path):
    with contract_client(monkeypatch, tmp_path) as client:
        builder = SCENARIO_BUILDERS[group]
        requests: list[Request] = builder(monkeypatch, tmp_path)
        current = capture(client, requests, volatile_fields=VOLATILE_FIELDS)

    serialized = json.dumps(current, ensure_ascii=False)
    assert str(tmp_path) not in serialized
    assert str(tmp_path.resolve()) not in serialized

    fixture_path = FIXTURE_DIR / f"{group}.json"
    if RECORD:
        write_fixture(fixture_path, current, volatile_fields=VOLATILE_FIELDS)
        return

    compare(current, load_fixture(fixture_path))
