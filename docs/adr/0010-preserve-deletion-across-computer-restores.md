# Preserve specialist deletion across computer restores

Confirming deletion stops the specialist, rejects its queued work and immediately revokes access to its conversation, memory, screenshot cards, working folder and app grants. Give back its screen. Its browser keeps running, and the next bot starts on a blank page. Cookies a page left there stay until the computer stops, as no account is ever signed in on it. Preserve other bots’ independent grants. [ADR-0016](0016-keep-accounts-outside-the-shared-computer.md) keeps account access outside the computer.

The Workspace keeps one files backup per bot, an archive of that bot’s folder under `/work` ([#129](https://github.com/metaloozee/ditto/issues/129)). Only the folders of bots on the team are backed up and restored. Under [#23](https://github.com/metaloozee/ditto/issues/23), deleting a specialist deletes its archive in the same line as uploads, so an upload already running cannot put it back. No other archive holds its files, so none has to be rewritten, and the computer never has to start for a deletion.

Ordinary screenshot cards expire seven days after capture and leave the step description in the conversation while the specialist exists. A file explicitly published as a deliverable, including an image, belongs to the workspace owner and remains accessible until the owner deletes it.
