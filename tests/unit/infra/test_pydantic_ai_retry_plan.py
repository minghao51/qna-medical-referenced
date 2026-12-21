"""Pure retry plan shared by every PydanticAI adapter entry point."""

from __future__ import annotations

from src.infra.llm import pydantic_ai_client


def test_retry_plan_computes_attempts_and_bounded_backoff():
    plan = pydantic_ai_client._retry_plan(max_retries=3, retry_delay=0.5, timeout=10.0)
    assert plan.max_attempts == 3
    assert [plan.delay(attempt) for attempt in range(4)] == [0.5, 1.0, 2.0, 4.0]

    clamped = pydantic_ai_client._retry_plan(max_retries=0, retry_delay=-1.0, timeout=2.0)
    assert clamped.max_attempts == 1
    assert clamped.delay(0) == 0.0
    assert clamped.delay(10) == 0.0

    timeout_clamped = pydantic_ai_client._retry_plan(max_retries=3, retry_delay=1.0, timeout=2.0)
    assert timeout_clamped.delay(10) == 2.0

    assert (
        pydantic_ai_client._retry_plan(max_retries=-5, retry_delay=1.0, timeout=1.0).max_attempts
        == 1
    )
