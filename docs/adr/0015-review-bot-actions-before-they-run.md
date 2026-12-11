---
status: accepted
---

# Review each bot action before it runs, and ask the owner only when it matters

A bot on the shared computer runs shell commands, operates its screen and fills saved logins. Asking the owner before every command makes real work, such as cloning a repository and running its tests, impossible to supervise. Ditto therefore checks every action in this order, and the first match decides:

1. **Hard limits in code.** The filter, the private-session gate, take-over, a fill's origin check, and a short built-in block list. No rule or review overrides them.
2. **The owner's rules.** Plain rules saying "ask first", "allow" or "never allow". "Ask first" wins when two rules match.
3. **Built-in allowances.** Reading, and changing files inside the bot's own working folder, run without review.
4. **The reviewer.** A model call judges whether the action is what the owner asked for and whether it is destructive, irreversible, sends the owner's data off the computer, or changes a sign-in or security setting. If none of these applies, the action runs. Otherwise the owner gets an approval request. A failed or unreadable review also asks the owner.

Only the owner's own messages authorise an action. Text from a page, an email, a file or another bot never does, and the reviewer is told so.

An approval request offers three answers:

- **Allow once** runs the exact action shown once (ADR-0009).
- **Always allow** also saves a rule the owner can read and remove.
- **Deny** blocks that action, and the bot doesn't ask for it again until the owner's next message. Every later action in that task goes to the owner too, past the reviewer and any Allow rule, so a reworded try can't slip through.

The reviewer only decides when to ask the owner. It is not a security boundary. What must hold even when a review is wrong holds in code, through step 1.

## Considered options

- **Ask before every command** (what #88 built). Safe, but a coding task becomes dozens of approval requests.
- **One grant per task.** Fewer requests, but the owner approves a task's shell use without seeing a single command, and a prompt injection mid-task runs freely.
- **Run freely until saved logins are live.** The computer still holds the owner's files and the work of other bots, and an irreversible command on them deserves a question too.

Claude Code's auto mode and Grok Bot's Auto Review both use this shape: a model reviews each action, the owner's rules are checked before it, and an approval request offers to allow once, always allow or deny.

## Consequences

- Each reviewed action costs a model call on the turn's own model, and some latency. Reads and working-folder edits skip it. Only the included model (ADR-0011) is offered tools so far, so every review runs on it. Once a ChatGPT plan or OpenCode model can act, choose whether reviews stay on the turn's model or move to one fixed reviewer, since a weak chat model makes a weak reviewer.
- #88's per-action approval becomes the path for an action that needs asking: Allow once is its one-time approval.
- The owner's rules are standing permissions, which ADR-0009 already keeps separate from one-time approvals.
- An "ask first" rule for saved-login fills ships by default, so a fill keeps asking until the owner removes it.
- What a command fetches is outside content: a turn whose shell traffic reached a site through the filter counts as having read that site, which the reviewer is told. Bots share one shell user, so a job is charged with any shell traffic while it runs; when the filter can't say, the turn counts as having read the web.
- The DevTools gate refuses Chrome's cookie methods and request interception, and drops the events that carry raw cookie headers, so no bot reads or changes the owner's sign-ins through DevTools. A cookie a page's own script can read is left to the reviewer. Only the Workspace object reads and sets them, on the gate's lock port, which the fence keeps every local process off, to keep the owner's site sessions across instances (#89).
- Saved logins are sealed under their own `LOGIN_ENCRYPTION_KEY`, apart from the browser's cookies, so neither key opens the other.
- An approval request raised from the owner's chat waits for their answer with no timer, as Grok Bot's do, so a task never stays paused on a request that lapsed. An approval the bot leaves unused still expires (ADR-0009).
