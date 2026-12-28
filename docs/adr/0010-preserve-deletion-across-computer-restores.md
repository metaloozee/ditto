# Preserve specialist deletion across computer restores

The owner can delete any specialist, never Ditto, also while it works ([#133](https://github.com/metaloozee/ditto/issues/133), [#134](https://github.com/metaloozee/ditto/issues/134)). The confirmation names every unfinished task tree the specialist has a part in, with the other bots’ work in each, because deleting it cancels those trees. A tree that started after the owner was asked refuses the deletion, so the owner sees it first.

Membership ends first. In one write, the Workspace takes the specialist off the team, records the deletion, cancels each of those trees from its root with the owner’s own Cancel, and withdraws the bot’s pending and approved but unused approvals and its pending site requests. That includes trees where it holds only a subtask, so other bots’ work in them stops too. From then on one shared check refuses every call from the bot and every route to it, so an approval the owner already gave never runs. The Workspace then cleans up from that record. Each part can be repeated, and a schedule carries on until none is left, also after a restart. The record keeps only the bot’s ID, name, role and the time, for the work that still names it.

Its work stops before its data goes:

- Emptying its Bot object ends its running, queued and paused turns, in its conversation, tasks and group threads. Nothing else in the object runs from before its storage is emptied until its instance is reset ([#184](https://github.com/metaloozee/ditto/issues/184)), so a reply that ends meanwhile writes nothing back. The object keeps one marker and refuses every later call. An erase cut short is repeated from the start. A message that reaches the object first is deleted with the rest.
- Its commands on the computer are stopped. One still being sent is stopped once the computer answers, behind it in the line of actions.
- Its working folder and backup go only after that, so no command of its writes the folder again.

Deleted:

- Everything its Bot object keeps: conversation, memory, memory files, search index, queue and model choice. Its sockets close, and the object refuses every later call, so a late one writes nothing.
- Its direct conversation in the team timeline, its uncertain actions outside tasks, its unanswered site requests, and its row in the bot list. Its uncertain actions in tasks stay in the task, and leave the Desk.
- Its working folder, also on a running computer, and that folder’s backup.
- Its Hoodie and mood in the browser that deleted it. A new bot with the same name starts with nothing.

Kept, under the bot’s name:

- Published files, tasks and their results, its messages in group threads, the facts it added to the shared profile, and what other bots know.
- Its group threads, which it leaves as if the owner had removed it. A thread left without bots stays, and the owner can add one.
- Approved sites and its answered site requests. Undo from another bot whose request the same answer settled still takes the site away. The deleted bot’s request does not come back.

[ADR-0016](0016-keep-accounts-outside-the-shared-computer.md) keeps account access outside the computer. A screen the bot held stops being held. Its browser keeps running, and the next bot starts on a blank page. Cookies a page left there stay until the computer stops, as no account is ever signed in on it.

The Workspace keeps one files backup per bot, an archive of that bot’s folder under `/work` ([#129](https://github.com/metaloozee/ditto/issues/129)). Only the folders of bots on the team are backed up and restored. Deleting a specialist deletes its archive in the same line as uploads, so an upload already running cannot put it back. No other archive holds its files, so none has to be rewritten, and the computer never has to start for a deletion.

Ordinary screenshot cards expire seven days after capture and leave the step description in the conversation while the specialist exists. A file explicitly published as a deliverable, including an image, belongs to the workspace owner and remains accessible until the owner deletes it.
