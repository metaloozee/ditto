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

Once a turn has read an app, it may hold private data, and an **Allow** rule was written without that in mind. From then on such a rule isn't enough by itself: the reviewer also looks, is told which app was read, and is told to ask before anything that could send that data off the computer. Never allow, Ask first and an approval the owner already gave work as before. Recalling an unverified note or an earlier exchange that came from an app counts as reading it. The Bot stores every app a turn read before the content reaches the model, so a pause or a restart doesn't lift the review. A turn that read only other unverified sources, such as a site, keeps its Allow rules.

**Allow once** spends its approval at dispatch. A reply from an untrusted computer cannot make it reusable. **Always allow** also stores the literal command as a removable rule. **Deny** keeps the work so far. The owner can answer through the approval card. A message from a bot, page or command cannot answer it.

## Consequences

An unanswered approval does not start the computer. A granted approval expires after 15 minutes if unused. The Workspace keeps the decision and retries delivery to the Bot. The Bot resumes the same turn on its original pair only if that request caused its current pause. Undo on an older card cannot answer a newer request.

Run a development server in the foreground. The runner tracks the job for up to ten minutes within the computer’s lifetime. Ending the job stops its process group. A detached process may remain until the computer stops and does not count as active work.

Review costs a model call and can be wrong. The Workspace enforces membership, approved sites and exact approvals in code. Shell review grants no access to an app connection, and nothing an app returned can authorise a command: the reviewer sees the owner's words, not the app's. Screen actions have their own bounded inputs. Treat command output, even from local files, as unverified.
