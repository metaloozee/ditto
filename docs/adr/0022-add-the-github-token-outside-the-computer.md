---
status: accepted
---

# Add the GitHub token outside the computer

[ADR-0016](0016-keep-accounts-outside-the-shared-computer.md) keeps accounts off the shared computer and leaves private code on its disk to a decision of its own. This is that decision. The owner made it on 2026-12-27, on condition that the trial below passed, and it did on 2026-12-28 ([#195](https://github.com/metaloozee/ditto/issues/195)).

Private code may be on the shared disk. A GitHub token may not. Git on the computer talks to one internal address. The network filter names the command that asked, and a handler in the Worker checks that command's bot, its thread and the repository on every request. Only then does the handler add a GitHub App token for that one repository, which expires within an hour, and pass the request to GitHub.

- **The operator registers one GitHub App per deployment.** It is optional, and public repositories work without it. It asks for read and write on Contents and Pull requests, and not for Workflows. The owner installs it and chooses the repositories on GitHub, then switches each one on for a bot in Ditto. Both must allow a request.
- **A push needs an approval** of the repository, the branch and the exact commit ([ADR-0009](0009-bind-approval-to-the-reviewed-action.md)). The handler reads what the push contains and refuses anything else. It spends the approval when it sends the push, and only Ditto’s own push command can use it, never one a bot sends. A lost answer is looked up on GitHub before another try ([ADR-0018](0018-write-down-what-is-owed-before-acting.md)).
- **A thread with private code reaches every site the owner approved.** Ditto warns the owner before they allow every site.

## The trial

It ran on a temporary Cloudflare stage against real private repositories, with the network fence verified. The stage was destroyed afterwards.

- Clone, fetch and an approved push worked. A push with no approval, to another branch or of another commit was refused.
- A repository not switched on in Ditto, one not chosen on GitHub and a bot without the repository were refused. Switching a repository off stopped the next request.
- A 200 MB repository cloned in 17 seconds. The container used at most 621 MiB.
- No token was found in the environment, `/proc`, the Git configuration, the disk, the filter's log or the Worker's logs, during a clone or after the pushes. The scan did find the decoy tokens planted for it.
- A push of 110 MB failed. Cloudflare limits a request body to 100 MB on this plan.

## Alternatives considered

- **The Worker downloads an archive and takes back a patch.** No Git access from the computer, but no history either, and large repositories are slow. This was the choice had the trial failed.
- **A one-hour, read-only token on the computer.** Simple, but any process there can copy it, which breaks ADR-0016.

## Consequences

- Every bot in the workspace can read private code once it is downloaded, because all commands run as one Linux user. The owner is told so where they choose repositories.
- For the same reason, one bot's command can take the identity of another bot's running command from `/proc`, and read a repository switched on only for that bot. The switch keeps a bot from using a repository by mistake. It is no wall between bots of one owner. Another owner's computer is never reachable this way, and a push still carries only the commit that was approved. Separating bots would take a Linux user or a container for each.
- A push over 100 MB can't work. Ditto says so before it asks for approval.
- The list of changed files in an approval is read on the shared computer, so hostile code running there could fake it. The repository, the branch and the commit can't be faked, because the handler checks them. Look at the pull request on GitHub before merging it.
- "Never forced" is checked on the shared computer too. Ditto's own Git commands ignore the clone's grafts, replaced objects and commit graph, which could rewrite the history they read, but hostile code there could still fake the answer. The most it gains is limited: the push reaches only a branch this thread already pushed, with a commit the owner approved.
