---
status: accepted
---

# Let only the owner schedule work

A schedule starts a turn when the owner isn't there, possibly for months. Bots read pages, emails and files that others wrote, and any of those could ask for a schedule. One planted that way would keep running long after the text that caused it is forgotten. Decided in [spec #201](https://github.com/metaloozee/ditto/issues/201).

- **No turn can make or cancel a schedule unless the owner's own message started it.** Other turns don't have those tools: not a scheduled one, and not one that a task or another bot started. This is enforced in code, not by the reviewer.
- **A scheduled turn acts on the owner's original message**, which is stored with the schedule. Reviewers judge commands and app changes against it. When the owner edits what it does, the edit becomes those words, and the bot's note and what it had read go. When they change only the time, the original message and the bot's note stay as they were, because saving a time doesn't approve words the bot wrote. Either way the time they set is added to their words, since the original may name another one.
- **It gets no extra permission.** Approvals wait for the owner, and **Allow once** never covers the next run. The owner's saved **Always allow** rules apply as in any turn, with the same limits ([ADR-0015](0015-review-bot-actions-before-they-run.md)).
- **One run for each due time, and never a pile.** A repeated alarm runs once ([ADR-0018](0018-write-down-what-is-owed-before-acting.md)). After downtime there is one late run. While the last run is still going or waits for the owner, the next is skipped, unless the schedule runs only once: that run stays due until the other is over, because no later one would make up for it. A run that started a task or a work thread goes on until that has ended and been reported.
- **Three failures in a row pause it.** Code tells the owner in the bot's conversation, since the model may be what failed. A run fails when no model is left for it to run on (none is chosen, or its connection or model is gone), since only the owner can change that. Waiting on a model limit or an outage, a skipped run, a run the owner stopped and one they started with **Run now** aren't failures, and only a planned run that completes, or the owner resuming the schedule, starts the count again. A run counts as failed too when all the work it handed on came to nothing.

- **Only deleting touches a run that has begun.** The page warns first, and a run that began after the page last looked is refused until the owner has seen the warning. Deleting then stops the run, any task or work thread it handed on and the turn that reads the report, and withdraws what they asked the owner. A bot that cancels a schedule when asked leaves its run alone, because nobody was warned. Pausing or deleting takes a run that still waits in line out of it, and an edit gives that run the new words, or takes a one-time run out for its new time: the owner has already replaced the old ones, so nothing should start on them.
- **Run now is one more run, not the planned one early.** It works on a paused schedule and doesn't resume it.

## Alternatives considered

- **Let any turn propose a schedule for the owner to approve.** Useful when a bot notices something worth repeating, but it gives outside text a way to put requests on the Desk. The bot can suggest it in words, and the owner can answer.
- **Refuse changes in scheduled turns.** Safer, but then a schedule could only report. Approvals already stop what the owner hasn't allowed.

## Consequences

- A paused schedule keeps its place among the 20 a workspace may have, so resuming one is never refused for want of a place. A forgotten one takes a place until the owner deletes it. A one-time schedule keeps its place until its run is over, because pausing or editing it while the run waits in line makes it one that is still to run.
- A page read in the owner's own turn could still try to talk the bot into a schedule. The bot therefore repeats the rule, the next run and the time zone in its reply, each result shows on a card that names the schedule and has its buttons, and Settings lists them all.
- The hour between two planned runs is counted from their planned times, so a run that starts late can come just before the next. Counting from the start would make an hourly schedule lose a run each time one begins a minute late.
- Work that needs an approval at night waits until the owner is back, and later runs are skipped until then.
- Results show in Ditto only, with an unread mark. A reminder is missed if the owner doesn't open Ditto.
