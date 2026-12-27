# Grok Bot (xAI / "SpaceXSI")

Current as of 2026-12-27. Labels: **OFFICIAL** = vendor docs, changelog, news, or staff forum post. **REPORTED** = press, reviewers, users, or an unofficial reverse-engineering write-up. **INFERRED** = my reading; no source states it. Undated docs were read on 2026-12-27. The vendor's docs moved from docs.x.ai and cursor.com to docs.grok.com, so older reviews cite old names ("Cursor" is now Grok Build).

## 1. Launch, timeline, plans, limits and availability

### Takeaway

Beta launched 2026-08-11; "1.0" shipped 2026-11-11. It is sold only inside paid plans that draw on one shared weekly allowance of unpublished size, and a cut to that allowance in November caused its largest user backlash.

### Cited Findings

- OFFICIAL, 2026-08-11: beta on desktop and iOS, built from an internal prototype. The launch post says bots share their own cloud computer, message each other and work in group chats. [News](https://grok.com/news/introducing-grok-bot)
- OFFICIAL milestones, all from the [changelog](https://grok.com/product/bot/changelog):
  - Aug: webhook routines (08-19), Pro and SuperGrok access (08-25), template sharing (08-28).
  - Sep: Marketplace bots (09-04), multiple accounts per app (09-09), web traffic routed through the user's computer (09-11), 1Password (09-15), Projects (09-18), Team Bots (09-26).
  - Oct: bot email addresses and in-chat apps (10-11), Pages (10-22), Vault (10-23), memory import (10-27).
  - Nov: Meetings and Microsoft Teams (11-11), event-triggered routines (11-30).
  - Dec: Apps (12-14), Apple Watch (12-15), Windows/macOS cloud agents (12-18), @Bot in any Slack thread (12-20).
- OFFICIAL, 2026-11-11: Grok Bot 1.0, pitched as multiplayer, proactive and more capable. [News](https://grok.com/news/grok-bot-1-0)
- OFFICIAL, 2026-11-30: Cursor was renamed Grok Build. Grok is chat, Grok Build is the coding app and terminal UI, and Grok Bot is the "AI teammates" product. [News](https://grok.com/news/cursor-is-now-grok-build)
- OFFICIAL prices: Free $0, Plus $8, Premium $30, Super $100, Ultra $200 per month. Usage is quoted only as multiples of Plus: 4x, 15x and 50x. [Pricing](https://grok.com/pricing)
- OFFICIAL: Grok Bot needs Premium, Super or Ultra, or a paid legacy plan. It shares a weekly pool with Grok and Grok Build. [Plan docs](https://docs.grok.com/x-subscription/grok-bot)
- OFFICIAL: the trial is a usage credit with a seven-day window. There is no model picker, and requests may go to first- or third-party models. [FAQ](https://docs.grok.com/grok-bot/faq)
- OFFICIAL, 2026-09-22, staff reply: the allowance has no published dollar value, and billing follows tokens and steps, not messages. At that time Cloud Workers billed against the separate Cursor pool. [Forum](https://forum.cursor.com/t/grok-bot-usage-too-low-even-on-cursor-ultra/172584)
- OFFICIAL: every bot reply counts, including replies to other bots. [Chat docs](https://docs.grok.com/grok-bot/chat-and-collaboration)
- REPORTED, 2026-11-02: about 800,000 paying weekly users in early October. Musk said serving cost was "unsustainably high relative to revenue", and users called the cut a "rug pull". [TechSpot](https://www.techspot.com/news/114413-grok-bot-users-accuse-xai-indirect-rug-pull.html)

### Inferences

- An always-on bot is expensive to serve at a flat price. The later pooling of coding and bot usage makes this more visible to users.

### Gaps

- **Source conflict on launch access.** The launch post lists SuperGrok, Cursor Pro and others. One [review](https://focusedsketchup.com/blog/grok-bot-puts-your-ai-teammates-on-one-computer/) says the floor was $200–300 at launch and fell to $20–30 by Aug 26. The Aug 25 changelog title fits the review; the launch post may have been edited later.
- Allowance size in tokens or dollars is unpublished. I did not find a list of supported countries.

## 2. Bot model: creation, instructions, memory, teams, marketplace, skills

### Takeaway

A bot is a name, a look, a job given in chat, private memory and one main conversation. Personal bots have no instructions page; everything standing lives in memory. One "primary bot" coordinates specialists.

### Cited Findings

- OFFICIAL: a bot is a durable teammate with a name, job, conversation and working context. You name it, then the first message gives it its job. [Bots](https://docs.grok.com/grok-bot/bots), [Get started](https://docs.grok.com/grok-bot/get-started)
- OFFICIAL: the docs recommend one job per bot because it builds more useful context than a catch-all. A primary bot coordinates the others. [How it works](https://docs.grok.com/grok-bot/how-grok-bot-works)
- OFFICIAL: the primary bot also checks in proactively, reading connected apps, chats, memory and routines, and suggests routines on a card. [Initiative](https://docs.grok.com/grok-bot/initiative)
- OFFICIAL: memory is per bot, holding preferences, rules and a work log; only a few facts such as name and timezone are shared. The bot decides what to save, and you ask in chat to see or change it. Resetting a conversation keeps memory. [Bots](https://docs.grok.com/grok-bot/bots)
- OFFICIAL: group chats hold 2–6 bots with @mentions. Bots message each other asynchronously, which wakes the receiver, and no setting stops this. Approvals and secrets do not appear in groups. [Chat docs](https://docs.grok.com/grok-bot/chat-and-collaboration)
- OFFICIAL, 2026-12-18: admins can flag a bot that keeps waking another bot, or itself, for nothing. [Changelog](https://grok.com/product/bot/changelog)
- OFFICIAL: Team Bots keep an editable description and have owner, manager and collaborator roles. They use the member's own computer in private chats and one shared computer in channels. [Team Bots](https://docs.grok.com/grok-bot/team-bots)
- OFFICIAL: a shared template copies identity, description, skills and routines, never the computer, logins or history. [Bots](https://docs.grok.com/grok-bot/bots) The [marketplace](https://grok.com/marketplace) listed 33 bots when read, including "dr eggbot", which designs other bots.
- OFFICIAL: skills sit in one private library and are enabled per bot. "Teach a task" turns a browser demonstration of up to 10 minutes into a draft skill. [Skills docs](https://docs.grok.com/grok-bot/skills-routines-and-automations)
- REPORTED, 2026-09-02: one user's working layout was a "COO" bot that rewrote short asks into full briefs for seven specialists. [VelvetShark](https://velvetshark.com/grok-bot-after-67-real-jobs)

### Inferences

- Instructions held in memory make setup easy but hard to inspect or version. An editable instructions field is a cheap way for Ditto to differ.

### Gaps

- No published limit on bots per user, and no official schema for memory. One forum user runs 27 bots ([thread](https://forum.cursor.com/t/grok-bot-usage-too-low-even-on-cursor-ultra/172584)).

## 3. Session and thread model

### Takeaway

Each bot has one ongoing 1:1 conversation. Threads, group chats, background "helpers" and cloud agents branch from it, and results return to the parent. The vendor says nothing about context compaction; an unofficial teardown describes it.

### Cited Findings

- OFFICIAL: one continuing 1:1 chat per bot, plus reply threads, group, voice and Slack chats. Users are told to start a thread or a new bot when the job changes for good. [Chat docs](https://docs.grok.com/grok-bot/chat-and-collaboration)
- OFFICIAL: a new message redirects a running turn, and direct messages take priority over background work. [Chat docs](https://docs.grok.com/grok-bot/chat-and-collaboration)
- OFFICIAL behaviours the vendor had to fix or add, a useful edge-case list for a parent/child design ([changelog](https://grok.com/product/bot/changelog)):
  - 09-01: a retried launch no longer starts a cloud agent twice, and the bot hears when it finishes.
  - 09-17: stopping a bot also stops bots it handed work to and its cloud agents.
  - 09-25: a busy bot answers the user before queued updates from bots, cloud agents and tasks.
  - 10-14: Stop ends background subagents, their results no longer wake the bot, and their approval cards expire.
  - 10-24: when background work ends, the bot completes the remaining requested steps, then proposes the next step instead of acting alone.
  - 10-26: two messages sent a moment apart both get answers.
  - 11-24: after handing work to a helper, the bot ends the turn or gives a status.
  - 12-09: a routine waits for its helper's result before reporting.
  - 12-10 and 12-11: helpers send progress updates and wrap up at a time limit.
- OFFICIAL, 2026-11-03: a Tasks pane lists cloud agents as Working, Run failed or Status unavailable, and the chat shows the bot and agent talking. [Changelog](https://grok.com/product/bot/changelog)
- OFFICIAL: conversations are stored outside the bot's computer and survive a reset of it. [Privacy docs](https://docs.grok.com/grok-bot/security/data-and-privacy)
- REPORTED, Sept 2026: a [teardown](https://gist.github.com/gfsaaser24/9f785c0c095b693b31b5efbcbae7bcd0) of shipped code describes:
  - a scheduler per bot with user, agent and background lanes;
  - separate stores for transcript, model checkpoints, summary archives and learned memory;
  - compaction into a summary plus a preserved recent tail, with pinned prompt sections refreshed only then to protect the prompt cache;
  - replies sent through a "send to user" tool, so model output and visible chat differ;
  - memory extraction after a turn, which costs hidden model calls;
  - on-demand tool loading that cut advertised schemas from 40 to 11 and request bytes by about 29% in one synthetic test.
- REPORTED, 2026-11-08: a user says the 1:1 chat cannot be cleared, so people open a "group" with one bot to get a fresh context, which still reads the 1:1 chat. [Forum](https://forum.cursor.com/t/grok-bot-usage-too-low-even-on-cursor-ultra/172584)
- REPORTED, 2026-09-05: context management is hidden, which feels simpler, but unrelated tasks blur together inside one bot. [Latent Space](https://latent.space/p/grok-bot)

### Inferences

- "One lifetime conversation" is a user-interface promise, not one model context. Behind it sit compaction, separate memory and child runs.
- Long-lived chats probably raise cost per turn. That fits staff advice to start fresh chats to stretch usage, but no measurement confirms it.

### Gaps

- No official account of compaction, context size or subagent limits. The staff advice and docs on resetting conflict with the user claim above; I could not test which is right.

## 4. The computer

### Takeaway

One persistent Firecracker microVM per user, shared by all their bots. It hibernates when idle and wakes on a tool call. The agent loop officially runs outside it.

### Cited Findings

- OFFICIAL: one Debian-13-based Firecracker microVM per user, hosted in the US. All bots share its files, cookies and command-line credentials, and the docs say not to use separate bots as a security boundary. [Bot computers](https://docs.grok.com/grok-bot/security/bot-computers)
- OFFICIAL: "The agent harness runs outside that computer", on vendor servers, with separate storage for conversations, memories, routines and uploads. [Security](https://docs.grok.com/grok-bot/security)
- REPORTED, conflicting: a developer inferred on 2026-08-27 that the agent and its server run on the persistent machine itself ([quoted by Latent Space](https://latent.space/p/grok-bot)). The Sept [teardown](https://gist.github.com/gfsaaser24/9f785c0c095b693b31b5efbcbae7bcd0) also says a "box host" runs the agent.
- OFFICIAL: idle computers hibernate and wake on the next tool call. [Bot computers](https://docs.grok.com/grok-bot/security/bot-computers) Bots keep connector tools while it sleeps (10-14), and switching chats no longer wakes it (10-11). [Changelog](https://grok.com/product/bot/changelog)
- OFFICIAL: workspace, home folder and browser logins persist across image updates; installed packages do not. `node_modules` and virtual environments are not saved. Users get Update, Recover, Reset and Erase. [Computers](https://docs.grok.com/grok-bot/computers)
- OFFICIAL: each bot has its own screen and runs one computer-use task at a time. Users watch live, take control for single sign-on, passkeys or CAPTCHAs, then hand back. [Computer and apps](https://docs.grok.com/grok-bot/computer-and-apps)
- OFFICIAL: outbound network access is open by default; only Enterprise gets an allowlist. Connector calls leave from vendor servers and bypass the VM's network policy by default. [Network docs](https://docs.grok.com/grok-bot/security/network-and-connectivity)
- OFFICIAL: since sites block cloud IPs, the desktop app can route the VM's web traffic through the user's computer. [Computer and apps](https://docs.grok.com/grok-bot/computer-and-apps)
- OFFICIAL, 2026-12-14: apps built by a cloud agent can be published with hosting, Postgres, auth and secrets, after checks and a user's Publish click. [Apps](https://docs.grok.com/grok-bot/apps)
- REPORTED, Sept 2026: one user measured 8 cores, 16 GB RAM and 126 GB disk. The same review lost Tailscale and note sync twice after computer updates, with no warning. [VelvetShark](https://velvetshark.com/grok-bot-after-67-real-jobs)

### Inferences

- The late-summer sources and the current docs can both be right if the harness moved off the VM around September–October; the "works while asleep" changelog fixes fit that. No source confirms a move.

### Gaps

- Official CPU, RAM, disk, idle timeout and wake time are unpublished. I found no documented way to expose a dev-server port directly; publishing goes through Apps.

## 5. Coding

### Takeaway

Bots do not do heavy coding in the shared computer. They start Grok Build cloud agents, each on its own VM and branch, and bring back the PR and files. A bot can also run commands on the user's own machine through the desktop app.

### Cited Findings

- OFFICIAL: coding goes to cloud agents on separate VMs. [Architecture](https://docs.grok.com/grok-bot/teams-and-enterprises#architecture) The bot collects their artifacts and links the PR. [Files and results](https://docs.grok.com/grok-bot/files-and-results)
- OFFICIAL: cloud agents clone the repo, work on a separate branch, open PRs and can run in parallel, with snapshot or Dockerfile environments and an option for self-hosted machines. [Cloud agents](https://docs.grok.com/build/agents-window/cloud-agent)
- OFFICIAL: each plan caps concurrent cloud agents. A slot is held for about 10 minutes after a run ends, over-cap requests are rejected rather than queued, and subagents take no slot. [API docs](https://docs.grok.com/build/agents-window/api)
- OFFICIAL, 2026-09-18: a "Project" is a cloud agent that plans work and runs its own agents. From 2026-12-16 an agent can start with no repo. [Changelog](https://grok.com/product/bot/changelog)
- OFFICIAL: through the desktop app a bot can run commands and read or move files on the user's machine. The setting is per desktop: Ask every time (default), Always allow or Never. [Approvals docs](https://docs.grok.com/grok-bot/approvals-security-and-privacy)
- OFFICIAL, 2026-11-30: the Grok Build terminal UI has Remote control: start on a laptop, steer from a phone, commands run on the laptop. It can also resume Claude and Codex sessions. [News](https://grok.com/news/cursor-is-now-grok-build)
- REPORTED: a reviewer installed and signed in to Claude Code on the bot's computer and had a bot route work between Claude Code, Codex and Grok Build. [Latent Space](https://latent.space/p/grok-bot) Another user did the same in October to save allowance. [Forum](https://forum.cursor.com/t/grok-bot-usage-too-low-even-on-cursor-ultra/172584)

### Inferences

- Separate VMs protect the shared computer from builds and conflicting checkouts. Ditto's plan of child threads in the user's one container would need a git worktree per thread, resource limits and a concurrency cap to get the same effect.

### Gaps

- Exact concurrency caps per plan were not on the pages read.

## 6. Plugins and connectors

### Takeaway

Connect once per account and every bot can use it. Tokens stay on the vendor's connector backend, never on the VM. Nearly everything is MCP.

### Cited Findings

- OFFICIAL: the catalog includes Gmail, Google Calendar, Drive, Docs, Sheets, Slack, Notion, Linear, GitHub, Outlook, Teams, Stripe and others. Connections are account-wide, and the bot can show a Connect card mid-chat. [Computer and apps](https://docs.grok.com/grok-bot/computer-and-apps)
- OFFICIAL: OAuth tokens are held by the connector backend and are not shown to the bot or placed on its computer. [Network docs](https://docs.grok.com/grok-bot/security/network-and-connectivity)
- OFFICIAL: custom connectors are either remote HTTPS servers or stdio commands on the cloud computer. Support covers Streamable HTTP, OAuth 2.1 with PKCE, elicitation shown as approval cards, and MCP Apps UI; not sampling or prompts. [MCP docs](https://docs.grok.com/grok-bot/mcp)
- OFFICIAL: for website logins the order is Vault, then a password manager, then a Secure Form. The bot never sees the password. [Vault](https://docs.grok.com/grok-bot/vault)
- OFFICIAL, 2026-12-14: if a task needs a repo that is not connected, the bot asks and resumes once connected. [Changelog](https://grok.com/product/bot/changelog)
- REPORTED: connecting is a browser sign-in with no config, and multiple Google accounts work side by side. [Latent Space](https://latent.space/p/grok-bot) About 220 plugins at launch. [Focused SketchUp](https://focusedsketchup.com/blog/grok-bot-puts-your-ai-teammates-on-one-computer/)

### Inferences

- Because all bots inherit every connection, a per-bot plugin allowlist would be a real safety gain for Ditto.

### Gaps

- No complete public connector count as of December.

## 7. Permissions, approvals, schedules and triggers

### Takeaway

A second model ("Auto-review") allows, asks or blocks each risky action, on top of hard limits that do not rely on a model. Routines run server-side on schedules or events, with published caps.

### Cited Findings

- OFFICIAL: Auto-review covers shell, connectors, computer use, routine changes and starting cloud agents or subagents. It is on by default, users can turn it off, and Enterprise can enforce it. Only the user's own messages count as instructions. [Auto-review](https://docs.grok.com/grok-bot/security/approvals-and-auto-review)
- OFFICIAL: cards offer Allow once, Always allow (saved as a plain-language rule) or Deny. Up to 20 allow and 20 ask rules; ask wins. Background approvals expire after 30 minutes. [Auto-review](https://docs.grok.com/grok-bot/security/approvals-and-auto-review)
- OFFICIAL, 2026-10-26: background work the user asked for in their own words no longer needs approval to start. [Changelog](https://grok.com/product/bot/changelog)
- OFFICIAL: routines run on a schedule or event from vendor servers. Caps: 50 per bot, 5-minute minimum interval, 8 triggers each, 300 runs per hour per account. Triggers include Slack, GitHub, Teams, Linear, Sentry, PagerDuty, email, webhooks and polled apps. [Routine triggers](https://docs.grok.com/grok-bot/routine-triggers)
- OFFICIAL: the docs warn that an hourly routine can use a week of usage in a day. [Skills docs](https://docs.grok.com/grok-bot/skills-routines-and-automations)
- REPORTED: over 67 jobs, Auto-review blocked about ten and the reviewer judged every block correct, including one bot trying to bypass the reviewer. Yet on day one a bot asked to read a post published one instead. [VelvetShark](https://velvetshark.com/grok-bot-after-67-real-jobs)

### Inferences

- Model review reduces risk but does not replace deterministic gates on sending, publishing and paying.

### Gaps

- No published error rates for Auto-review.

## 8. Client surfaces and local mode

### Takeaway

Desktop, mobile, watch and chat apps are thin clients to the same server-side bots. I found no full web app, no Grok Bot CLI and no documented local mode, which is the space Ditto's two-mode idea targets.

### Cited Findings

- OFFICIAL: desktop on macOS, Windows and Linux; iOS 18+ and Android 9+. Phones reach the same bots, chats, routines and computer, including takeover and approvals. [Get started](https://docs.grok.com/grok-bot/get-started)
- OFFICIAL: other surfaces are Apple Watch, Slack, Microsoft Teams and Meetings. [Changelog](https://grok.com/product/bot/changelog)
- OFFICIAL: the user's local computer is separate from the bot's computer. [Computer and apps](https://docs.grok.com/grok-bot/computer-and-apps)
- OFFICIAL: enterprise admins can set local connector modes and a localhost allowlist for the desktop app (2026-12-16). [Changelog](https://grok.com/product/bot/changelog)

### Inferences

- In Grok Bot, "local" is one more place to run a tool. Ditto's Local mode moves the whole agent and its subscription to the user's PC; Grok Build's Remote control is the closer match.

### Gaps

- Absence of a web app, CLI or local mode is from not finding one, not from a vendor statement. One [Chat docs](https://docs.grok.com/grok-bot/chat-and-collaboration) line mentions "Bots that run on your own computer" without explaining it.

## 9. Engineering write-ups and leaked internals

### Takeaway

Official security docs are unusually detailed. The best outside source is one individual's unofficial teardown of shipped code: useful for ideas, not proof of the live system.

### Cited Findings

- OFFICIAL: the security docs name four trust boundaries (user device, vendor servers, bot computer, outside services). [Security](https://docs.grok.com/grok-bot/security)
- REPORTED: the [teardown](https://gist.github.com/gfsaaser24/9f785c0c095b693b31b5efbcbae7bcd0) covers builds up to desktop 0.57.1 (Sept 2026), used synthetic back ends, and grades its own certainty. It says it cannot attribute any user's bill and that source presence is not proof of live enablement.
- REPORTED: hands-on reviews with logged evidence: [VelvetShark](https://velvetshark.com/grok-bot-after-67-real-jobs) (67 jobs) and [Latent Space](https://latent.space/p/grok-bot) (five days).

### Inferences

- The teardown predates 1.0 by about two months, so internals may have changed.

### Gaps

- I found no official engineering blog post on the harness and no verified system-prompt leak. Reddit could not be read, and no Hacker News thread was found.

## 10. Praise and complaints

### Takeaway

People like the easy setup and the "team of specialists" model. They dislike opaque usage, bot-to-bot chatter and the shared computer.

### Cited Findings

- REPORTED praise: easy setup, clear roles, seamless device switching. [Latent Space](https://latent.space/p/grok-bot) Of 67 jobs, 50 needed no help, and bots reported being blocked instead of inventing results. [VelvetShark](https://velvetshark.com/grok-bot-after-67-real-jobs)
- REPORTED complaints from the [usage thread](https://forum.cursor.com/t/grok-bot-usage-too-low-even-on-cursor-ultra/172584):
  - 2026-11-07: one small edit across 27 bots produced hundreds of messages the user could not switch off.
  - 2026-11-08: three bots spent six hours discussing how to pause themselves and used up the week.
  - Several say allowance fell by half or more in November; these are self-reported.
- REPORTED: datacenter IP blocks and packages lost on update. [VelvetShark](https://velvetshark.com/grok-bot-after-67-real-jobs)
- REPORTED: no isolation between bots, hidden model choice, opaque memory and no export. [Focused SketchUp](https://focusedsketchup.com/blog/grok-bot-puts-your-ai-teammates-on-one-computer/) (the author promotes an alternative, so allow for bias)
- REPORTED: weak for deep coding, strong for work around it. [Latent Space](https://latent.space/p/grok-bot)

### Inferences

- The forum is self-selected and skews to heavy, unhappy users, so it shows failure types, not how common they are.

### Gaps

- No independent satisfaction or retention data found.

## Lessons that transfer to Ditto

### Takeaway

Copy the shape: one chat per bot, child runs, a disposable computer and server-side connector tokens. Improve on usage visibility, editable instructions, chatter limits and a real local mode.

### Cited Findings

- All facts behind these lessons are cited in the sections above.

### Inferences

**Architecture**

1. Keep the agent loop, conversations, memory and routines outside the container, so chat works while it sleeps and a reset loses nothing important.
2. Split a durable disk from a replaceable image. Tell users what survives, and run a saved setup script after each rebuild, since silent package loss hurt a reviewer.
3. Treat the lifetime chat as a view. Store transcript, model context, summaries and memory separately, and offer an explicit "fresh context" action.
4. Give each bot a queue where the user comes first, then child results, then other bots and routines.
5. Child runs need an idempotent start, exactly one completion message to the parent, cascading Stop, a time limit and progress updates.
6. For code in one shared container, use a worktree per thread and a cap on parallel threads. Leave room to move heavy jobs to separate containers later.
7. Call connectors from the server and never place tokens in the container.
8. Load tool definitions on demand to reduce cost.

**Product**

1. One container per user is workable, but say plainly that bots are not isolated from each other, and offer a per-bot plugin allowlist.
2. Require human approval for send, publish, pay and merge in code, not only by model judgement. Expire approvals for unattended work.
3. Limit bot-to-bot replies with a hop budget and no acknowledgement messages.
4. Show usage per bot, thread and routine from day one.
5. Cap routine frequency and count, and pause routines when the user is away.
6. Make instructions and memory visible and editable.
7. For Local mode, follow the remote-control pattern: agent and commands stay on the PC, the web app only steers, and permission settings are per machine.

### Gaps

- None of these lessons has been tested against Ditto's code or costs.
