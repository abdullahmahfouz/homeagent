import pytest

import agent
from conftest import raw_listing


# ─── square footage ───────────────────────────────────────────────────────────

@pytest.mark.parametrize("raw, expected", [
    (1500, 1500),
    (1500.0, 1500),
    ("1500", 1500),
    ("1,500", 1500),
    ("1500.5", 1500),
    ("1500 sqft", 1500),
    ("1500-2000", 1500),       # a range counts as its low end
    ("1,500 - 2,000", 1500),
    ("5000+", 5000),
    (None, None),
    ("", None),
    ("N/A", None),
    ("< 500", None),           # an upper bound only, so the size is unknown
    (0, None),
    ("0-499", None),
    (-5, None),
    ("-5", None),
    (float("nan"), None),
    (float("inf"), None),
    (True, None),
    ({"min": 1500}, None),
])
def test_shape_listing_returns_int_sqft_or_none(raw, expected):
    sqft = agent._shape_listing(raw_listing(sqft=raw))["sqft"]
    assert sqft == expected
    assert sqft is None or type(sqft) is int


def test_min_sqft_filter_handles_every_form_repliers_sends(repliers):
    repliers(
        raw_listing("number", 2000),
        raw_listing("string", "2000"),
        raw_listing("range-above", "1800-2200"),
        raw_listing("range-straddles", "1500-2000"),
        raw_listing("small", "900"),
        raw_listing("null", None),
        raw_listing("missing-details", details=None),
    )
    found = agent.dispatch_tool("search_listings", {"min_sqft": 1800})
    assert "error" not in found
    assert [l["id"] for l in found["listings"]] == ["number", "string", "range-above"]
    assert all(type(l["sqft"]) is int for l in found["listings"])


def test_unknown_sqft_is_kept_when_no_minimum_was_asked_for(repliers):
    repliers(raw_listing(sqft=None))
    found = agent.search_listings()
    assert found["count"] == 1
    assert found["listings"][0]["sqft"] is None


# ─── mortgage ─────────────────────────────────────────────────────────────────

def test_mortgage_known_value():
    result = agent.calculate_mortgage(500000, 20, 30, 7)
    assert result["loan_amount"] == 400000
    assert result["monthly_principal_interest"] == 2661
    assert result["monthly_pmi"] == 0


def test_mortgage_adds_pmi_below_20_percent_down():
    result = agent.calculate_mortgage(500000, 10, 30, 7)
    assert result["monthly_pmi"] == 300
    assert result["monthly_payment"] == pytest.approx(
        result["monthly_principal_interest"] + 300, abs=1)


@pytest.mark.parametrize("rate", [0, 1e-15])
def test_mortgage_at_zero_or_near_zero_rate_is_principal_over_months(rate):
    result = agent.dispatch_tool("calculate_mortgage", {
        "price": 450000, "down_payment_pct": 20, "loan_term_years": 30, "annual_rate_pct": rate,
    })
    assert result["monthly_principal_interest"] == 1000


@pytest.mark.parametrize("years", [0, -5])
@pytest.mark.parametrize("rate", [0, 7])
def test_mortgage_rejects_a_term_that_is_not_positive(years, rate):
    result = agent.dispatch_tool("calculate_mortgage", {
        "price": 500000, "loan_term_years": years, "annual_rate_pct": rate,
    })
    assert result == {"error": "loan_term_years must be greater than 0"}


# ─── prompt ───────────────────────────────────────────────────────────────────

def test_prompt_does_not_ask_for_invented_school_ratings():
    assert "8.7/10" not in agent.SYSTEM
    assert "plausible rating" not in agent.SYSTEM
    assert "school + rating" not in agent.SYSTEM


# ─── dispatch ─────────────────────────────────────────────────────────────────

def test_dispatch_turns_failures_into_structured_errors(monkeypatch):
    assert agent.dispatch_tool("nope", {}) == {"error": "Unknown tool: nope"}
    assert "Bad args" in agent.dispatch_tool("calculate_mortgage", {})["error"]

    def timeout(*args, **kwargs):
        raise agent.requests.Timeout("slow")
    monkeypatch.setattr(agent.requests, "get", timeout)
    assert "Timeout" in agent.dispatch_tool("search_listings", {})["error"]
