---
status: accepted
---

# Let Composio hold app access

Owners want bots to use the apps they already have. Building a connector for each app means running an OAuth app, storing and refreshing tokens, and following every provider's API. Ditto uses [Composio](https://docs.composio.dev) for all of that. Composio supplies the list of apps, the sign-in page, token storage and refresh, and the calls to the provider.

Ditto decides who may use what. Each account's Credentials object owns its app connections and is the only code that calls Composio, over its REST API with the operator's project key. It keeps the app, Composio's ID for the connected account, and the account name the provider reported. It never receives a provider token. The owner's Composio user ID is their Ditto account ID, never an email address or a name.

## Connecting

Whoever opens a connection link and signs in becomes the account behind it, so a link sent to someone else could connect their account to the sender. Each attempt is therefore stored under a random ID, works once, lasts ten minutes at most, and belongs to the session, account and app that started it. Ditto adopts a connected account only through its own return in that session, and only after Composio lists the account under this owner. Any other return ends the attempt, and Ditto deletes the account at Composio.

That leaves a gap: the sender could open the return address before the other person's browser does. Composio's callback identity verifier closes it, because the account becomes active only after Ditto confirms who came back. It needs a public HTTPS address and a project-wide setting, so it would add a step for every operator and can't work on a local stage. Consider it before running Ditto for people who don't know each other.

## Private results and the computer

This replaces one rule of [ADR-0016](0016-keep-accounts-outside-the-shared-computer.md): that a model context with private app results has no computer tools. One bot may read an issue and reproduce it on the shared computer in the same turn. Separate contexts would make the owner carry details between them, and a bot could still write private text into a command in the next step. Approved sites and the review of commands stand between the two instead. The rest of ADR-0016 stands. Accounts, credentials and sign-ins stay outside the shared computer.

## Consequences

- Composio can use every connected account, and a breach there exposes them. It was [breached in May 2026](https://composio.dev/content/how-composio-rebuilt-credential-security-after-may-2026). It doesn't give tokens back, so leaving it means every owner connects again.
- Composio may keep copies of what bots read, also after a connection is deleted. The owner is told before connecting. Turning that off needs a paid plan and the operator's own OAuth apps.
- A bot can hold private data and a shell in one turn. Review can be wrong, and allowing every site removes the first barrier.
- Composio's own Google app asks for the full mailbox, so Ditto offers Gmail only with an OAuth app the operator set up in Composio. The same goes for Google Super, which also reaches mail.
- GitHub's `repo` permission covers every repository the owner can access. The owner is told before connecting.
