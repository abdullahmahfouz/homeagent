import agent
from conftest import raw_listing
from fake_gemini import FakeGemini, call, text


def run(client, message="homes in Austin", history=()):
    return list(agent.run_agent_stream(client, message, list(history)))


def test_plain_answer_streams_text_then_done():
    events = run(FakeGemini([text("Hel"), text("lo")]))
    assert [e["type"] for e in events] == ["text", "text", "done"]
    assert "".join(e["chunk"] for e in events[:2]) == "Hello"
    assert events[-1]["tool_calls"] == []
    assert [c.role for c in events[-1]["history"]] == ["user", "model"]


def test_tool_round_trip(repliers):
    repliers(raw_listing("A1", "1500-2000"))
    client = FakeGemini(
        [call("search_listings", {"city": "Austin"}, signature=b"sig")],
        [text("Found one.")],
    )
    events = run(client)

    assert [e["type"] for e in events] == ["tool_start", "tool_end", "text", "done"]
    assert events[0]["args"] == {"city": "Austin"}
    assert events[1]["result"]["listings"][0]["sqft"] == 1500
    assert events[-1]["tool_calls"][0]["name"] == "search_listings"

    # The second model call must replay the tool call with its thought
    # signature (Gemini 3+ answers 400 without it), then the tool's result.
    _, model_turn, tool_turn = client.requests[1]
    assert model_turn.parts[0].thought_signature == b"sig"
    response = tool_turn.parts[0].function_response
    assert response.id == "id-search_listings"
    assert response.response["result"]["count"] == 1


def test_several_tool_calls_in_one_turn_all_get_answers(repliers):
    repliers()
    client = FakeGemini(
        [call("search_listings", {}), call("calculate_mortgage", {"price": 500000})],
        [text("ok")],
    )
    events = run(client)
    assert [e["type"] for e in events] == [
        "tool_start", "tool_end", "tool_start", "tool_end", "text", "done"]
    assert len(client.requests[1][-1].parts) == 2


def test_tool_error_goes_back_to_the_model_and_the_turn_finishes():
    client = FakeGemini(
        [call("calculate_mortgage", {"price": 1, "loan_term_years": 0})],
        [text("That term isn't valid.")],
    )
    events = run(client)
    assert "error" in events[1]["result"]
    assert events[-1]["type"] == "done"


def test_thoughts_are_kept_in_history_but_never_shown():
    events = run(FakeGemini([text("secret plan", thought=True), text("Hi")]))
    assert [e["chunk"] for e in events if e["type"] == "text"] == ["Hi"]
    assert len(events[-1]["history"][-1].parts) == 2


def test_prior_history_is_sent_and_not_mutated():
    first = run(FakeGemini([text("one")]))[-1]["history"]
    client = FakeGemini([text("two")])
    run(client, "again", first)
    assert len(client.requests[0]) == 3
    assert len(first) == 2


def test_non_streaming_loop_matches(repliers):
    repliers(raw_listing())
    client = FakeGemini([call("search_listings", {})], [text("Found one.")])
    answer, history, calls = agent.run_agent(client, "hi", [], verbose=False)
    assert answer == "Found one."
    assert [c.role for c in history] == ["user", "model", "user", "model"]
    assert calls[0]["result"]["count"] == 1
