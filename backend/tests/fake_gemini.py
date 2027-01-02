"""A scripted stand-in for genai.Client: each model call plays the next turn."""

from types import SimpleNamespace

from google.genai import types


def text(value, **extra):
    return types.Part(text=value, **extra)


def call(name, args, signature=None):
    return types.Part(
        function_call=types.FunctionCall(name=name, args=args, id=f"id-{name}"),
        thought_signature=signature,
    )


class FakeGemini:
    def __init__(self, *turns):
        self.turns = list(turns)  # one list of Parts (or an Exception) per model call
        self.requests = []        # the `contents` sent with each call
        self.models = self

    def _next_turn(self, contents):
        self.requests.append(list(contents))
        turn = self.turns.pop(0)
        if isinstance(turn, Exception):
            raise turn
        return turn

    def generate_content_stream(self, *, model, contents, config):
        # One Part per chunk, the way a stream arrives.
        for part in self._next_turn(contents):
            if isinstance(part, Exception):
                raise part  # the connection broke partway through the answer
            yield self._response([part])

    def generate_content(self, *, model, contents, config):
        return self._response(self._next_turn(contents))

    @staticmethod
    def _response(parts):
        return SimpleNamespace(
            candidates=[SimpleNamespace(content=types.Content(role="model", parts=parts))],
            function_calls=[p.function_call for p in parts if p.function_call],
            text="".join(p.text or "" for p in parts),
        )
