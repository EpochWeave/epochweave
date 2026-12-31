# @ew/platform/ai-gateway

The only way the platform talks to an AI model.

Each workspace chooses its provider (`anthropic`, or `openai` for any service with the same API), model and key in Settings.
`AiGateway.generate` asks for an answer of a given shape, checks it, and asks again with the reasons at most twice. It counts the tokens of
every call, and a monthly budget stops further calls. An answer that was cut off is asked for once more with twice the room, up to a limit,
and then refused with a clear message, because asking for the same again would cost the same and be cut off at the same place.

With `onPartial` the caller hears the answer as it arrives, for screens that show it being written. The checked answer still comes back
whole at the end.

In tests, `scriptedModel` answers what the test tells it to. No test calls a real model.

Decision: [ADR 0008](../../../docs/adr/0008-ai-gateway-per-workspace.md).
