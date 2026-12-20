# Preserve specialist deletion across computer restores

The owner can delete any specialist, never Ditto. A specialist that still has work is not deleted until that work is over ([#133](https://github.com/metaloozee/ditto/issues/133)); [#134](https://github.com/metaloozee/ditto/issues/134) will stop the work instead. Work means a running, queued or paused turn, a running command, or an unfinished task tree the specialist has a part in. An uncertain action outside a task doesn’t count, since the owner can’t settle one ([#122](https://github.com/metaloozee/ditto/issues/122)).

Membership ends first. In one write, the Workspace takes the specialist off the team and records the deletion. From then on one shared check refuses every call from the bot and every route to it. The Workspace then cleans up from that record. Each part can be repeated, and a schedule carries on until none is left, also after a restart. The record keeps only the bot’s ID, name, role and the time, for the work that still names it.

Deleted:

- Everything its Bot object keeps: conversation, memory, memory files, search index, queue and model choice. Its sockets close, and the object refuses every later call, so a late one writes nothing.
- Its direct conversation in the team timeline, its uncertain actions outside tasks, its unanswered site requests, and its row in the bot list.
- Its working folder, also on a running computer, and that folder’s backup.
- Its Hoodie and mood in the browser that deleted it. A new bot with the same name starts with nothing.

Kept, under the bot’s name:

- Published files, tasks and their results, its messages in group threads, the facts it added to the shared profile, and what other bots know.
- Its group threads, which it leaves as if the owner had removed it. A thread left without bots stays, and the owner can add one.
- Approved sites and its answered site requests. Undo from another bot whose request the same answer settled still takes the site away. The deleted bot’s request does not come back.

[ADR-0016](0016-keep-accounts-outside-the-shared-computer.md) keeps account access outside the computer. A screen the bot held stops being held. Its browser keeps running, and the next bot starts on a blank page. Cookies a page left there stay until the computer stops, as no account is ever signed in on it.

The Workspace keeps one files backup per bot, an archive of that bot’s folder under `/work` ([#129](https://github.com/metaloozee/ditto/issues/129)). Only the folders of bots on the team are backed up and restored. Deleting a specialist deletes its archive in the same line as uploads, so an upload already running cannot put it back. No other archive holds its files, so none has to be rewritten, and the computer never has to start for a deletion.

Ordinary screenshot cards expire seven days after capture and leave the step description in the conversation while the specialist exists. A file explicitly published as a deliverable, including an image, belongs to the workspace owner and remains accessible until the owner deletes it.
