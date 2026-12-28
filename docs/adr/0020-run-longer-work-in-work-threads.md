---
status: accepted
---

# Run longer work in work threads

A bot runs one turn at a time, so a bot that works for an hour can't answer for an hour. Ditto first avoided this by handing longer work to a specialist, or offering to add one. The owner then had to build a team before getting help.

Any bot can instead start a **work thread**: a separate session of its own that does one piece of longer work and reports back once. This covers research and work in apps as well as code, because all of them block the conversation. Decided by the owner on 2026-12-27 in [spec #200](https://github.com/metaloozee/ditto/issues/200). Until #193 merges, the code still offers a specialist.

- **A thread belongs to its bot.** It has its own Bot object, conversation and folder, but no name on the team and no memory. It uses the bot's model, sites, action rules and app access, checked against the bot on every call.
- **It is a task.** Delivery, retries, cancelling and the check of the result work as they do for a specialist ([ADR-0008](0008-verify-delegated-work-before-completion.md)). A thread can't start another or assign tasks.
- **It gets no authority of its own.** The brief is the bot's words, so reviewers judge against the owner's original message. The result names the apps the thread read, and the turn that receives it counts as having read them ([ADR-0015](0015-review-bot-actions-before-they-run.md)).
- **Specialists stay** for work the owner gives them by name, and for work that needs app access only they have. Ditto no longer offers to add one for longer work.

## One shared computer for now

Up to three threads run at once in a workspace, and only one of them at a time uses the shared computer. The computer has 4 GiB for Chrome and a build together, and two builds would compete for memory and ports. Threads that need no computer go on beside a build. Opening a page, publishing a file and reading a command's output need no turn on it, and a bot's own conversation never waits for one.

A thread takes its turn with its first command or screen action and keeps it until it finishes, stops, stalls or waits for the owner. While it waits for the computer it keeps its place among the three, because it goes on by itself. A thread that waits for the owner with a command still running keeps the computer until that command ends, which its time limit bounds. When a thread finishes, whatever it left running is stopped before the next one gets the computer, a development server included.

No folder path passes between a bot and its thread: a brief, a repository and a commit go in, and a summary and published files come out. A thread could therefore move to a container of its own without changing the tools. Reasons to do that would be threads often waiting for the computer, builds running out of memory, or a need to keep one thread's files from another.

## Alternatives considered

- **Specialists only.** Nothing new to build, but the first longer request needs another answer from the owner, and leaves a permanent bot behind for one job.
- **Threads for code only.** Smaller, but research and app work would still block the conversation.
- **One container per thread.** Real isolation and parallel builds, at the cost of a container and a start for each. It isn't needed while one build at a time is enough.

## Consequences

- All bots' and threads' commands run as one Linux user. Folders organise the work and don't isolate it.
- Three threads on one connection reach its limit sooner. They wait as any interrupted turn does.
- Deleting a bot erases its threads' objects, folders and backups too, and stops their commands ([ADR-0010](0010-preserve-deletion-across-computer-restores.md)).
- A finished thread's folder and backup go after seven days. Its conversation stays. A stalled thread hasn't finished, since its bot can start it again, so it keeps both.
