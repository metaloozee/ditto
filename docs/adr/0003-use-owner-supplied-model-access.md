---
status: accepted
---

# Run bots on the owner’s model connection

Every model request uses access supplied by the workspace owner, including during testing. The one exception is an included model the operator chooses to pay for ([ADR-0011](0011-let-the-operator-include-a-model.md)). Ditto supplies no shared upstream key.

The owner selects a model connection and a specific model together in Settings. Every bot inherits that pair unless the owner chooses a complete pair in the bot’s settings. A healthy turn keeps its original pair until it finishes or the owner stops it. Future turns use the current selection in the same conversation.

A turn interrupted by a provider limit may resume when its original connection recovers. Changing Settings leaves interrupted work paused on the new connection until the owner explicitly resumes that task with the new pair. This prevents a single settings change from moving several unfinished tasks onto a paid key.

## Any compatible provider, and no ChatGPT plan (2026-12-27)

The first two connections were the owner’s ChatGPT plan and an OpenCode API key. [Spec #199](https://github.com/metaloozee/ditto/issues/199) changes that. The plan is gone from the code.

An owner can connect any provider that speaks OpenAI’s chat completions API, with a base URL and a key, and can have several connections at once. Most providers offer that API, so one kind of connection covers them without an adapter for each.

OpenAI itself is the exception. Its chat completions refuse tools for its newer models, and a bot can’t work without tools, so requests to `api.openai.com` use its Responses API.

The ChatGPT plan goes. Ditto isn’t approved to offer it to other people, and a sign-in that expires and rotates is a second kind of credential that every path has to handle. An owner who used it needs an API key instead. The account's Credentials object deletes a stored sign-in, its fault and a default pair on it when it is next used, and wakes the bots that waited on it so their replies end. A bot that had chosen it needs another model.

## Consequences

- The owner types the address that Ditto’s Worker calls. It must be `https`, and never an IP address, `localhost` or Ditto itself. Ditto follows no redirect from it.
- The address is sealed with the key. A key is only ever sent to the address it was saved for, so changing the address means entering the key again.
- Removing a connection ends a reply that was interrupted on it, and says why. Nothing moves to another connection by itself.
- A provider that speaks only another API stays unsupported.
