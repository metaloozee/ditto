# Preserve specialist deletion across computer restores

Confirming deletion stops the specialist, rejects its queued work and immediately revokes access to its conversation, memory, screenshot cards, working folder and app grants. Give back its screen. Its browser keeps running, and the next bot starts on a blank page. Cookies a page left there stay until the computer stops, as no account is ever signed in on it. Preserve other bots’ independent grants. [ADR-0016](0016-keep-accounts-outside-the-shared-computer.md) keeps account access outside the computer.

Under [#23](https://github.com/metaloozee/ditto/issues/23), deletion must also prevent an older files backup from exposing the specialist’s data through a download or restore. Invalidate unsafe copies before retrying storage cleanup. A late backup from the old instance cannot become the recovery source. If every available backup would expose deleted data, keep the computer stopped and explain why recovery is unavailable.

Ordinary screenshot cards expire seven days after capture and leave the step description in the conversation while the specialist exists. A file explicitly published as a deliverable, including an image, belongs to the workspace owner and remains accessible until the owner deletes it.
