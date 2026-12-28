---
status: accepted
---

# Review shell commands before running them

A coding task may take dozens of commands. Asking the owner to review each one hides the few that need careful attention. Let the owner set command rules and use a reviewer when the rules leave a decision open.

The Workspace checks membership and validates the command first. It checks these conditions in order before sending a command to the computer.

1. **Never allow** overrides every other rule. An earlier refusal or expired approval blocks the same action for this task.
2. A pending request still waits. An unused **Allow once** covers only the same bot, task and exact command ([ADR-0009](0009-bind-approval-to-the-reviewed-action.md)).
3. After a denial, other commands in the task require the owner’s approval. Otherwise **Ask first** takes precedence over **Allow**.
4. When nothing decides the command, the Bot asks the turn’s model to review the owner’s words, the proposed command, its working folder and any unverified source. Destructive, irreversible, unrelated or outbound actions warrant a question. A failed or unreadable review also asks the owner.

Once a turn has read an app, it may hold private data, and an **Allow** rule was written without that in mind. From then on such a rule isn't enough by itself: the reviewer also looks, is told which app was read, and is told to ask before anything that could send that data off the computer. Never allow, Ask first and an approval the owner already gave work as before. Recalling an unverified note or an earlier exchange that came from an app counts as reading it. The Bot stores every app a turn read before the content reaches the model, so a pause or a restart doesn't lift the review. What another bot passes on counts too. A brief, a task result or a message in a group thread names the apps read for it, through any number of bots, and the turn that receives it counts as having read them. That gives the bot no access to those apps. A turn that read only other unverified sources, such as a site, keeps its Allow rules.

**Allow once** spends its approval at dispatch. A reply from an untrusted computer cannot make it reusable. **Always allow** also stores the literal command as a removable rule. **Deny** keeps the work so far. The owner can answer through the approval card. A message from a bot, page or command cannot answer it.

## Changes in apps

A change in an app asks the owner unless a rule allows it, and the reviewer alone can never let one through. An action counts as a change unless Composio marks it only as reading, so an unmarked one asks too. An action that is marked destructive, or whose name says delete, remove, revoke or clear, counts as deleting.

**Always allow** saves a rule for one action on one app connection, whatever its arguments. The rule covers every bot that has the app, and disconnecting the account removes it. Because it lets changes go out in the owner’s name, every doubt ends in asking:

- An action that deletes, or that has no mark, can’t be always allowed. Ditto reads a change’s marks from Composio again each time, so a rule stops applying as soon as they get worse.
- Never allow and Ask first win over it. After a denial, or while an uncertain action is unsettled, only the owner’s approval lets a change in that task through. The identical change asks again before it is made twice in one task.
- Once the turn has read an app, the reviewer also looks at the complete change, and its answer counts only for that exact change.
- Sending an email is stricter: a rule covers any recipient, so in a turn that has read an app, itself or through another bot, it isn’t enough, even if the reviewer would agree. The owner is asked.
- Bot access is checked first, as without a rule. An answer that comes after the bot lost its access saves no rule.
- The rule is read again immediately before the change is recorded and sent.

A change has its own dispatch path beside the one for commands. It never starts the computer or waits behind a command, and one bot’s changes run one after another. The Workspace opens a Composio session limited to that one action, records the dispatch with the approval it spends, and sends it once. Composio has no idempotency key, so nothing retries a change by itself:

- Only a completed answer without an error means it was made.
- A refusal with a known reason, such as a missing permission or a limit, means it wasn’t made. Asking for it again asks the owner again.
- A timeout, a server error, no answer or an answer of an unknown kind makes it an uncertain action. Ditto can’t look it up, so the owner allows one more try or none. A push is the exception: Ditto looks for its branch and commit on GitHub first, and it always needs the owner’s approval, whatever a rule or the reviewer says ([ADR-0022](0022-add-the-github-token-outside-the-computer.md)).

## Consequences

An unanswered approval does not start the computer. A granted approval expires after 15 minutes if unused. The Workspace keeps the decision and retries delivery to the Bot. The Bot resumes the same turn on its original pair only if that request caused its current pause. Undo on an older card cannot answer a newer request.

Run a development server in the foreground. The runner stops a job after ten minutes, or after the limit the bot asked for, at most an hour, and never lets one outlive the computer. The limit isn’t part of the approved action, so the approval card doesn’t show it. Ending the job stops its process group. A detached process may remain until the computer stops and does not count as active work.

Review costs a model call and can be wrong. The Workspace enforces membership, approved sites and exact approvals in code. Shell review grants no access to an app connection, and nothing an app returned can authorise a command: the reviewer sees the owner's words, not the app's. Screen actions have their own bounded inputs. Treat command output, even from local files, as unverified.
