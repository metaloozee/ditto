---
status: accepted
---

# Ask the owner before the shared computer reaches a new site

A new workspace starts with no approved sites. Even a signed-out computer can send working files to a site. The owner chooses the destinations. A site choice changes where the computer can send requests. Only a separate [app connection](0016-keep-accounts-outside-the-shared-computer.md) can authorize access to an account.

When a bot's page load hits the filter, the Workspace records the refused host and the turn waits. The owner can allow that host, review a site set or a pasted list, allow every site after a warning, or decline. The owner can undo an answer without undoing later approvals.

Allowing a site opens the page the bot asked for at once. An address can carry private text to the site, so the request shows the whole address, with every character a reader would miss written out, and says how much more there is when a long one is cut. What opens is the address on the card and no other. If the bot asked for another page of the site meanwhile, an answer to the older card is refused and the card shows the new address. A request stored before addresses were kept says that its address is missing: allowing it opens nothing, and the bot is told to open the page again. The approval still covers the site: later pages of it open without asking.

The approved sites belong to the whole workspace, so an answer also settles every other pending request for a site it allows, whichever bot raised it. Those requests share one answer: Undo on any of them takes it back, and they all wait for the owner again. If each kept its own copy, the copies would hold the site open after Undo. Not now settles only the request it answers.

Settings shows the same sites and lets the owner add a site, remove a site or a set, and leave every-site mode. Allowing every site stays on the request, beside its warning. What the owner last chose in Settings about a site stands over every earlier answer: no Undo of one brings back what they removed or takes away what they added. After a removal in Settings, no Undo of an earlier list or set brings back every-site mode either. Adding a site also answers the requests waiting for it, and Undo on one of those takes that back. A bot blocked again on a removed site asks again, in the same task too.

## Consequences

- The request names the host the filter reported, beside the address the bot asked for. Page text and bot output cannot approve a site. A refusal for an image or another subresource does not interrupt the task.
- The Workspace sends a new policy through a port the network fence closes to local processes. The instance must confirm the latest revision and workspace ID. Probes run as the browser and shell users. A stale check cannot verify a new list.
- Allowing every site removes destination restrictions, including for other bots sharing the same computer. The confirmation explains that working files can leave the computer. The filter still runs. Returning to a narrower list closes connections to removed sites.
- Site sets group public destinations. A bot can inspect its own local development server without adding it to the workspace's external sites.
