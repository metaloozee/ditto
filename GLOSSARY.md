# Ditto

Ditto recognizes returning users across its supported sign-in methods.

## Language

**Ditto account**  
The identity a person returns to in Ditto. One Ditto account can have several sign-in methods.

**Sign-in method**  
A way to prove ownership of a Ditto account. Ditto supports GitHub, Google, and a one-time code sent by email.

**Enabled sign-in method**  
A sign-in method the account holder established at registration or added in Settings. An account’s email address can be known to Ditto before email sign-in is enabled.

**Linked provider**  
A GitHub or Google identity authorized to sign in to a particular Ditto account. The provider used at registration is linked from the start. A signed-in user can link another provider in Settings.

**Display name**  
The name Ditto shows for a user. An OAuth provider can supply a display name even when it supplies neither a first name nor a last name.

**Model connection**

One provider’s address and the account holder’s own API key for it, with the models the holder lets their bots use there. An account can have several, and a key is only ever sent to the address it was saved for.

**Operator**

The person who runs a Ditto deployment and pays for it. When an owner deploys Ditto for themselves, they are its operator.
_Avoid_: Host, admin

**Included model**

A model the operator provides to every Ditto account on their deployment, paid for by the operator rather than through a model connection. There can be several, all from one provider. The operator can remove one, and Ditto then still names it to whoever used it.
_Avoid_: Free model, default key

**Spending limit**

The most that may be spent on included models in a calendar month, in UTC, set by the operator: one limit for each account, one for the whole deployment, or both. A request needs room in both. An owner sees what their account used, but of the deployment only that its limit was reached. Ditto counts what each request cost, and the most it could have cost when that isn't known. At the limit, turns on included models wait for the next month, for the operator to raise it, or for the owner to move them to a pair of their own. Model connections have none.
_Avoid_: Quota, budget, credits

**Pair**

A model connection together with one of its models, or an included model. Every turn runs on one pair.
_Avoid_: Model choice, route

**Default pair**

The pair the account holder chose for every bot without an override. The first model connection the holder connects becomes it; an included model is the default only once chosen.

**Override**

A bot's own pair, used in place of the default pair. It names a whole pair or nothing.
_Avoid_: Bot model

**Turn**

One message from the owner to a bot and the bot's reply. A schedule, a task, a result or a message in a group thread can start one too; none of those counts as the owner writing. A turn keeps the pair it started on, unless the owner resumes it on another.

**Steer**

To send a bot a message that its running turn reads at its next step, instead of after the turn ends. The turn keeps its pair. A message the bot hasn't read when the owner stops the turn goes back to the owner unsent. In a **Work thread** every message of the owner steers, and what the thread never read before it ended goes back to the owner unsent.
_Avoid_: Interrupt, inject

**Grant**

What a bot receives from the account for one call on a pair: the credential that call needs and nothing more, never the model connection itself.

**Fault**

Why a model connection or an included model can't answer for now: a limit, used-up credit, an outage, or a credential the provider no longer accepts. Ditto keeps checking until it answers, except for a refused credential, which waits for the account holder to reconnect, and a limit with a known end, such as the spending limit, which it doesn't check with the provider before then.
_Avoid_: Trouble, error

**Interruption**

A turn stopped by a fault. It keeps its reply so far and its pair, and messages sent meanwhile wait behind it. It carries on on its own pair once the fault clears, or on another pair only when the owner resumes it there. It ends if its model connection is removed, or if its model is no longer offered there.

**Workspace**

The personal space where one owner works with Ditto and their team of bots on a shared computer.

**Chief of Staff**

Ditto, the permanent bot in a workspace. The owner can ask it to assign work to a specialist and check the result against the request.

**Specialist**

A bot in the workspace other than Ditto. The owner can talk with it directly, and Ditto can assign it tasks. It does the work the owner gives it by name, and work that needs an app only it can use. Ditto creates one only when the owner asks. The owner can delete one, also while it works: the unfinished tasks it has a part in are cancelled, and its turns and commands stop. Its conversation, memory, working folder, files backup, work threads and schedules go. Its published files, tasks, messages in group threads and shared profile facts stay under its name.
_Avoid_: Subagent, worker

**Work thread**

A separate session of one bot, which does one piece of longer work the owner asked that bot for while that bot goes on talking with the owner, and reports back once. It answers on its bot's model, uses its bot's apps and approved sites, has no memory, starts no work thread and hands nothing on. It isn't a **Specialist**, so it never shows as a bot, and it isn't a **Group thread**, so no other bot talks in it. The owner can write to it while it works. Three run at once in a workspace, and the rest wait for a place in order. One at a time uses the shared computer, in a folder of its own, and those that need it wait their turn while the others go on.
_Avoid_: Subagent, background job. “Thread” alone in documents, though the interface says it where only a work thread can be meant

**Schedule**

Work the owner asked one bot to do at a later time, once or repeatedly, such as a reminder or a summary every weekday. In a conversation, only a turn the owner's own message started can make or cancel one. The owner can also edit, pause, resume, run or delete one themselves. An edit of what it does becomes the owner's words for it, and a run that hasn't begun uses them. Pausing or deleting keeps such a run from starting. Only deleting changes a run that has begun: after a warning, it stops the run and the work it handed on. **Run now** starts one run at once, also of a paused schedule, and leaves the planned ones as they were. A schedule keeps the owner's words, the time or the repeating rule, and the time zone it was asked for in. A rule names days of the week or month and local times, at least an hour apart. When it's due it starts a **Turn** in that bot's conversation with the owner, which acts on those words and gets no extra permission. A run that repeats is skipped, and noted, while the last one is still going: waiting to start, for the owner or for its model, or with a task or work thread it started unfinished. A one-time run waits for it instead. After downtime there is one late run. A run fails too when no model is left for it. Three failed runs in a row pause the schedule, and the bot's conversation says so. A run the owner stopped or started with Run now neither counts nor breaks the row. A workspace holds up to 20 that are still to run or paused.
_Avoid_: Reminder as the general name, cron, automation, job

**Task**

A piece of work one bot assigned another, or gave a work thread of its own, with one responsible bot or work thread. It acts on the owner's original message, and a specialist can hand part of it on as a subtask.
_Avoid_: Job, ticket

**Brief**

What the assigning bot wrote to explain a task to a specialist or a work thread, with whatever it adds while a work thread works. It is that bot's word, so it authorises nothing the owner didn't ask for.
_Avoid_: Prompt, instructions

**Proposed result**

What a specialist or a work thread says it found or made for a task, with the files it published. It doesn't finish the task: the bot that assigned the task checks it against the task's requirements first. Ditto checks the tasks it assigned, a specialist checks the subtasks it handed on, and any bot checks its own work threads.
_Avoid_: Completion, answer

**Stalled task**

A task whose specialist or work thread stopped, or went silent and couldn’t be brought back, without a proposed result. Nobody works on it until Ditto gives it back to the same specialist. Only Ditto does: a specialist whose subtask stalled does that part itself or goes on without it. A work thread is given its task again by the bot that started it. A task that waits for the owner, a command, a subtask, a place among the running work threads, its turn on the shared computer or a model connection isn't stalled.
_Avoid_: Stuck, timed out

**Requirement**

What a task's result must meet, as the assigning bot set it from the owner's request: a published file, which code checks, or a criterion, which takes judgment and evidence from the work.
_Avoid_: Acceptance test, rule

**Verified result**

A proposed result that met every requirement when it was checked. Only this finishes a task.
_Avoid_: Approved result

**Cancelled task**

A task the owner ended before it finished, with every unfinished part of it. Published files stay, and what it had already done outside Ditto is neither repeated nor undone.
_Avoid_: Stopped task, aborted task

**Face**

A bot's mark and name, wherever the owner picks or opens that bot.
_Avoid_: Avatar, icon

**Bot panel**

The panel beside a conversation that opens from a bot's face or a group thread's name. It holds the shared computer, with the bot's settings, memory and schedules or the thread's members.
_Avoid_: Right panel, right sidebar

**Shared computer**

A workspace’s on-demand Linux computer for running programs, using a public browser, and working with files. Its disk and running processes are untrusted. Bots share the files, private code among them, and the computer has no authority to use the owner’s accounts. Git on it can reach a repository under **Private repository access**, but the token is added outside it.
_Avoid_: Sandbox, desktop, VM

**Screen**

The desktop, with its own browser, that one bot or work thread holds on the shared computer while it works there. It gives the screen back when its turn ends or pauses. The owner sees a work thread's screen under its bot's name. A workspace has a limited number, and a bot that needs one when all are held waits up to five minutes for one. The shared browser isn't a screen.
_Avoid_: Desktop, session, display

**Shared browser**

The shared computer's first browser, which bots drive from their shell commands, each in a tab of its own. No bot holds it.
_Avoid_: Main Chrome, first screen

**Live view**

The owner watching a bot work on its screen, or the shared browser when no bot in view holds one. Watching sends no input and keeps no computer awake.
_Avoid_: Stream, Live View link

**Memory**

What one bot keeps for the owner across its whole conversation and uses in every turn: a bounded set of facts that only that bot uses. The owner can read it, edit it and undo a change.
_Avoid_: Notes, context

**Fact**

One thing a bot remembers, such as a preference or a deadline, with where it came from and every version it has had. The newest version is the one the bot uses.
_Avoid_: Memory item, entry

**Memory file**

A longer note one bot keeps under a name, such as the details of a vendor or a place, outside its bounded memory. The bot finds it only by searching, and writing the name again replaces it.
_Avoid_: Document, attachment

**Unverified**

A fact or memory file from a website, an app, a command, an email, or another bot. What another bot passes on also names the apps it was read from. The bot keeps the source and uses an unverified fact only once the owner confirms it.
_Avoid_: Unconfirmed, external

**Shared profile**

The preferences and facts the owner explicitly shares for use by the whole team. Ditto maintains the profile on the owner’s behalf.

**App connection**

Permission the owner gives Ditto to use one account at an external service on their behalf. Composio holds the access. Two accounts of one app are two app connections. Access is per bot: the owner switches an app connection on for each bot, and for GitHub chooses which repositories that bot can use. A new app connection is off for every bot. An app connection is separate from a Ditto sign-in method and from a model connection.

**Private repository access**

Permission for Ditto to download code from the private repositories the owner picked on GitHub. It comes from the deployment's GitHub App, not from Composio, so it is apart from the GitHub **App connection**, though the owner sees one GitHub with one Disconnect. A repository opens only when the owner chose it on GitHub and also switched it on for the bot. Only that bot's work threads use it.
_Avoid_: Installation, GitHub App access

**Deliverable**

A file a bot publishes as the output of a task. The owner can open it after the shared computer stops.

**Desk**

The workspace owner’s inbox for every request from any bot that needs a decision, and every **Schedule** that paused itself. Each request also appears in the conversation it came from, and answering it in either place answers it in both. A schedule that paused itself isn’t a request: no bot waits on it. It stays there with its reason until the owner resumes or deletes it.
_Avoid_: Queue, notifications

**Group thread**

A conversation between the owner and the bots the owner chose for it. Every message shows who sent it, and every bot in it reads the whole thread, including what was said before it joined. One bot answers: the one the owner names, otherwise Ditto. The others speak when they are asked.
_Avoid_: Group chat, channel, room

**Team timeline**

The workspace's ordered record of who said what to whom: the owner to bots and bots to each other.
_Avoid_: Activity feed, log

**Approved sites**

The exact sites a workspace's shared computer may reach. A new workspace has none, so its shared computer reaches nothing until the owner approves a site.
_Avoid_: Allowlist, whitelist, host list

**Site set**

A group of approved sites the owner can allow together, such as the public sites listed under Developer docs.
_Avoid_: Preset, bundle

**Site request**

A bot asking the owner, in the conversation, to approve a site the shared computer was blocked from reaching. It shows the whole address that opens once the owner allows the site.
_Avoid_: Permission prompt, popup

**Approval request**

A bot asking the owner to approve one exact action, such as running a shell command or making a change in an app. For a change in an app it shows the account, the action and the complete arguments. For a push to GitHub it shows the repository, the branch, the commit with its changed files, and the title and text of the pull request that opens with it. Changing the action requires a new decision. A refusal or expiry blocks that action for this task.
_Avoid_: Permission, consent

**Uncertain action**

A command sent to the shared computer, a change sent to an app or a push to GitHub whose answer was lost, so nobody can tell whether it happened. A change in an app can’t be looked up. A push can: Ditto looks for the branch and commit on GitHub first, and asks the owner only if they aren’t there. The owner allows one more try or none, wherever it was sent: in a task, in the bot's own conversation or in a group thread. The bot waits for that answer. It is not an approval request: the action was already allowed once.
_Avoid_: Failed action, timeout

**Action rule**

A standing rule of the owner's that decides a kind of action before anyone reviews it: never allow it, ask first, or allow it. It covers shell commands that match a pattern, or one action on one app connection, for every bot that has the app. Never allow wins over Ask first, which wins over Allow. In a turn that has read an app, Allow also needs an action review to agree, and never covers sending an email. Answering an approval request with Always allow saves one. An app action that deletes, or has no mark, can't be always allowed. A rule gives a bot no access to an app or repository, and disconnecting the account removes its rules.
_Avoid_: Policy, permission

**Action review**

The check a shell command gets when no action rule or earlier answer decides it, and, once the turn has read an app, also when a rule allows it. A reviewer asks the owner when the command looks destructive, irreversible, unrelated to the request, or likely to send data away. Missing or unreadable reviews also ask the owner. A change in an app is reviewed only when a rule allows it and the turn has read an app. Without a rule it always asks the owner.
_Avoid_: Classifier, auto mode

**Files backup**

A private R2 archive of one bot’s or work thread’s folder under `/work`. Each bot on the team has its own, deleted with the bot, and so has each work thread that ran a command. A work thread’s folder and backup go with its bot, or seven days after the thread finished; its conversation stays. Other files under `/work`, the shell user’s home and the browser profile stay on the disposable disk. During use the Workspace checks for changes every minute and saves again on an orderly stop and, within a time limit, before the computer stops at its deadline. Recovery after a crash uses the last successful backup of each bot and of each unfinished work thread.
_Avoid_: Snapshot, checkpoint (for the archive itself)
