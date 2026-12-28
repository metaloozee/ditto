# Bind approval to the reviewed action

The Desk and the relevant conversation show the same approval request. The owner authorizes one execution through its action-specific control. This identifies which request the owner meant when several actions are waiting.

Approval covers the version shown to the owner. For an email, that includes the sending account, recipients, subject, body and attachments. Changing any of those details requires fresh approval. A one-time decision leaves the bot’s standing permissions intact.

A change in an app binds the bot, the task, the app connection, the action, what kind of action it is and its complete arguments, including the defaults the action fills in, at any depth. Where the action’s schema doesn’t settle them, the card says the app may add settings Ditto can’t show. The connection is bound by its ID, not by the name the bot calls it. The card shows all of it and marks characters nobody would see. Arguments too long to show are refused. Access and the chosen repository are checked again at dispatch, so an approval does nothing once the app is off, disconnected or without that repository. The write that ends the access also ends the unused approvals and allowed second tries that relied on it. Giving the access back revives none of them.

A push binds the bot, the task, the GitHub connection, the repository, the branch and the one it goes into, the exact commit with its changed files, and the pull request’s title and text. A new commit or a changed text asks again, and an unused approval for the same branch ends.

Refusal or expiry blocks that action. Preserve finished work, continue independent work within scope and tell the owner what remains blocked. The bot cannot keep asking for the same action or carry it out through another channel. A reworded one runs only if the owner approves it, with saved rules and the reviewer switched off for the rest of the task.

An approval of an app change that comes after the bot’s reply ended runs nothing, then or later. The card says it wasn’t sent.
