"""Shared fixtures. Nothing here needs, reads or sends a real API key."""

import os
import sys
from pathlib import Path

import dotenv
import pytest

# agent.py calls load_dotenv() on import. Stop it from picking up a developer's
# real backend/.env, then give server.py the placeholder key it insists on.
dotenv.load_dotenv = lambda *args, **kwargs: False
for name in [n for n in os.environ if n.startswith(("GEMINI_", "MAX_", "RATE_LIMIT_", "SESSION_LIMIT_"))]:
    del os.environ[name]
os.environ.pop("BUDGET_STATE_FILE", None)
os.environ["GEMINI_API_KEY"] = "test-gemini-key"
os.environ["REPLIERS_API_KEY"] = "test-repliers-key"

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import agent  # noqa: E402


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """Any test that forgets to fake Repliers fails instead of calling it."""
    def blocked(*args, **kwargs):
        raise AssertionError("test tried to make a real HTTP request")
    monkeypatch.setattr(agent.requests, "get", blocked)


@pytest.fixture
def repliers(monkeypatch):
    """Make search_listings see the given raw Repliers listings."""
    def use(*listings):
        monkeypatch.setattr(agent, "_fetch_listings", lambda params, key: {"listings": list(listings)})
    return use


def raw_listing(mls="A1", sqft=1500, **extra):
    return {
        "mlsNumber": mls,
        "listPrice": 500000,
        "class": "ResidentialProperty",
        "address": {"streetNumber": "12", "streetName": "Oak", "streetSuffix": "St",
                    "city": "Austin", "state": "TX"},
        "details": {"numBedrooms": 3, "numBathrooms": 2, "sqft": sqft},
        "map": {"latitude": "30.26", "longitude": "-97.74"},
        **extra,
    }
