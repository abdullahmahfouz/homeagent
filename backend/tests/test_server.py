"""The guards, exercised through the real endpoints with a fake Gemini client."""

import json

import pytest
from fastapi.testclient import TestClient
from google.genai import errors as genai_errors

import guards
import server
from conftest import raw_listing
from fake_gemini import FakeGemini, call, text


@pytest.fixture(autouse=True)
def fresh_state(monkeypatch):
    server.limiter.reset()
    server.SESSIONS.clear()
    monkeypatch.setattr(guards, "budget", guards.BudgetGuard())
    monkeypatch.setattr(guards, "session_limiter",
                        guards.SlidingWindowCounter(guards.SESSION_LIMIT_PER_MINUTE))


@pytest.fixture
def gemini(monkeypatch):
    """Install a scripted model behind the real metering wrapper."""
    def use(*turns):
        fake = FakeGemini(*turns)
        monkeypatch.setattr(server, "client", server._MeteredClient(fake))
        return fake
    return use


@pytest.fixture
def http():
    return TestClient(server.app)


def post(http, ip="1.1.1.1", path="/chat/stream", **body):
    return http.post(path, json={"message": "hi", **body}, headers={"X-Forwarded-For": ip})


def events(response):
    return [json.loads(line) for line in response.text.splitlines()]


# ─── streaming endpoint ───────────────────────────────────────────────────────

def test_stream_endpoint_sends_ndjson_and_saves_the_session(http, gemini, repliers):
    repliers(raw_listing())
    gemini([call("search_listings", {})], [text("Found one.")])
    response = post(http)
    assert response.status_code == 200
    got = events(response)
    assert [e["type"] for e in got] == ["tool_start", "tool_end", "text", "done"]
    assert "history" not in got[-1]
    assert len(server.SESSIONS[got[-1]["session_id"]]) == 4
    assert guards.budget.day_calls == 2  # two model calls, not one request
    assert guards.budget.day_tokens > 0


def test_stream_error_is_a_safe_event_without_upstream_text(http, gemini):
    gemini(genai_errors.APIError(429, {"error": {"message": "quota for test-gemini-key"}}))
    [event] = events(post(http))
    assert event["type"] == "error"
    assert event["code"] == "model_busy"
    assert "test-gemini-key" not in event["message"]
    assert server.SESSIONS == {}


# ─── rate limits ──────────────────────────────────────────────────────────────

def test_per_ip_minute_limit(http, gemini):
    fake = gemini(*[[text("ok")]] * 3)
    assert [post(http).status_code for _ in range(3)] == [200, 200, 429]
    assert len(fake.requests) == 2
    assert post(http, ip="2.2.2.2").status_code == 200


def test_rate_limit_body_and_retry_after(http, gemini):
    gemini(*[[text("ok")]] * 2)
    post(http), post(http)
    blocked = post(http)
    assert blocked.json()["error"] == "rate_limited"
    assert blocked.headers["retry-after"] == "60"


def test_per_session_limit_applies_across_ips(http, gemini):
    fake = gemini(*[[text("ok")]] * 3)
    codes = [post(http, ip=f"3.3.3.{i}", session_id="s1").status_code for i in range(3)]
    assert codes == [200, 200, 429]
    assert len(fake.requests) == 2


def test_sliding_window_frees_up_after_the_window(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(guards.time, "monotonic", lambda: now[0])
    window = guards.SlidingWindowCounter(limit=1, window_seconds=60)
    assert window.check("a") == (True, 0)
    allowed, retry_after = window.check("a")
    assert not allowed and 0 < retry_after <= 61
    assert window.check("b")[0]
    now[0] += 61
    assert window.check("a")[0]


# ─── budget ───────────────────────────────────────────────────────────────────

def test_default_limits_stay_under_the_free_tier():
    assert guards.MAX_GEMINI_CALLS_PER_DAY == 18
    assert guards.MAX_GEMINI_CALLS_PER_MINUTE == 4
    assert guards.RATE_LIMIT_CHAT == "2/minute;4/day"


@pytest.mark.parametrize("path", ["/chat", "/chat/stream"])
def test_daily_budget_blocks_before_gemini_is_called(http, gemini, path):
    fake = gemini([text("ok")])
    guards.budget.day_calls = guards.MAX_GEMINI_CALLS_PER_DAY - 1  # no room for a 2-call turn
    response = post(http, path=path)
    assert response.status_code == 503
    assert response.json()["detail"] == server.DAILY_LIMIT_MESSAGE
    assert fake.requests == []


def test_budget_reasons():
    budget = guards.BudgetGuard()
    assert budget.check() == (True, "")
    for _ in range(guards.MAX_GEMINI_CALLS_PER_MINUTE):
        budget.record_call()
    assert budget.check() == (False, guards.BUDGET_MINUTE)
    budget.month_calls = guards.MAX_GEMINI_CALLS_PER_MONTH
    assert budget.check() == (False, guards.BUDGET_MONTHLY)
    budget.day_tokens = guards.MAX_TOKENS_PER_DAY
    budget.month_calls = 0
    assert budget.check() == (False, guards.BUDGET_DAILY)


def test_budget_survives_a_restart_and_resets_the_next_day(tmp_path):
    state = tmp_path / "budget.json"
    guards.BudgetGuard(str(state)).record_call()
    assert guards.BudgetGuard(str(state)).day_calls == 1
    saved = json.loads(state.read_text())
    state.write_text(json.dumps({**saved, "day": "2000-01-01"}))
    assert guards.BudgetGuard(str(state)).day_calls == 0


# ─── sizes ────────────────────────────────────────────────────────────────────

def test_oversized_body_is_rejected(http, gemini):
    fake = gemini([text("ok")])
    response = post(http, padding="x" * guards.MAX_BODY_BYTES)
    assert response.status_code == 413
    assert response.json()["error"] == "payload_too_large"
    assert fake.requests == []


def test_message_length_boundary(http, gemini):
    gemini([text("ok")])
    assert post(http, message="x" * guards.MAX_MESSAGE_CHARS).status_code == 200
    assert post(http, message="x" * (guards.MAX_MESSAGE_CHARS + 1)).status_code == 413


def test_blank_message_is_rejected(http, gemini):
    gemini()
    assert post(http, message="   ").status_code == 400
