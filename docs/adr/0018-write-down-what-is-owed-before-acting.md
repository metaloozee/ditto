---
status: accepted
---

# Write down what is owed before acting

A Durable Object can be reset between any two awaits, and other requests run while one waits. The Workspace, Bot and Credentials objects therefore keep six rules. Code that follows them can look redundant: the same check twice, or a schedule set before there is anything to do. Leave it.

1. **Schedule first, then write.** Set the retry (`#tellLater`, `#cleanUpLater`, a Lifecycle job) before the write that makes work due. A reset between the two then leaves a schedule that finds nothing to do, never work that nothing will do. In Credentials, `#scheduleFirst` does both, and keeps another request from clearing the alarm in between.
2. **Keep the change and its delivery in one write.** What another object must hear goes into an outbox key inside the same `transactionSync`, with no await in between. The bots a fault stopped are an example: ending the fault moves them to `owed-wakes`, and each is removed only once its wake succeeds.
3. **Record an effect before causing it.** A dispatch and the approval it spends are stored before the command leaves. After a lost answer, look the dispatch up. Never send it again.
4. **Read again after every await.** The owner may have cancelled the task, deleted the bot or answered elsewhere. `#member` and `#barred` are checked before the wait and after it.
5. **Claim before the first call out.** Set the claim (`#running`, `#draining`, `#starting`) in the same synchronous step that found it free, so a second request can't start beside the first.
6. **Say everything twice safely.** Every delivery carries an ID, and the receiver counts it once.

A turn or an upload runs longer than an alarm should. Such work goes to `ctx.waitUntil`, and the job that started it ends once the work is claimed.

## What checks this

`apps/app/tests/tasks.test.ts` and `apps/app/tests/threads.test.ts` play random orders of events, with lost acknowledgements, late repeats and cancellations, against the real `Tasks` and `Threads`. `apps/app/tests/included-spending.test.ts` does the same for what several accounts spend under one deployment limit, with writes to D1 that fail, arrive late or lose their answer. The `workspace` and `models` projects evict the real objects.
