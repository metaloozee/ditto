---
status: accepted
---

# Keep accounts outside the shared computer

[ADR-0019](0019-let-composio-hold-app-access.md) replaces the rule below that a model context with private app results has no computer tools, and has Composio store and refresh app access. The rest stands.

[ADR-0022](0022-add-the-github-token-outside-the-computer.md) decides how private code reaches the shared disk without a GitHub token.

The owner may ask a bot to run code from an unfamiliar repository. Assume that code can read the shared disk, observe the browser and control the desktop. Suspending bot input while the owner signs in cannot protect the resulting session. The experiment also failed to keep Google signed in reliably across restarts.

The shared computer runs programs, opens public pages and produces files. The owner watches a read-only screen. Ditto never asks the owner to sign in there, injects a saved password, forwards the owner's browser session to the container or exports the browser's cookies. The browser starts with a fresh profile. The network filter still limits where working files can go.

## Account access

[App connections](https://github.com/metaloozee/ditto/issues/97) are a separate, planned feature. The owner authorizes a service on their own device. Account-scoped trusted code stores and refreshes the connection and calls the selected service. The Workspace checks the bot, task, connection and exact action each time. The model can request an operation but cannot choose a server URL or receive a bearer token.

The same bot can use an app and the computer for different steps of one task. A model context with private app results has no computer tools. A separate computer step receives only inputs authorized for that destination. This applies to history, memory, summaries and retries too. The first GitHub flow can pass a public repository URL, revision and public reproduction steps. Moving private code onto a shared disk requires its own decision. A provider with no supported connector remains unavailable for authenticated work.

## Consequences

- Signing in to Ditto and choosing a model grant no app access. Revoking an app connection must stop future calls even if a desktop is already running.
- A remote MCP server is a way to perform operations. It cannot grant broader access than the owner authorized. Prefer a provider's own server when it supports the task. A direct API adapter can use the same checks.
- This supersedes [ADR-0004](0004-preserve-destination-controls-for-private-logins.md) and [ADR-0007](0007-require-explicit-hand-back-after-take-over.md), and changes the login assumptions in [ADR-0013](0013-run-the-shared-computer-on-cloudflare-containers.md) and [ADR-0014](0014-ask-the-owner-before-the-shared-computer-reaches-a-site.md).
