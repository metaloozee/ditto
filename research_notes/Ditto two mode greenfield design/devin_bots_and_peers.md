# Devin Bots, Devin infrastructure and peers that delegate coding from a long-lived chat

## What is a Devin Bot, and how do its sessions, memory, access and billing work?

### Takeaway

A Bot is a persistent coordinator chat with its own memory, triggers and connections. It does heavy work by starting ordinary Devin sessions, each on its own machine, and is woken when they finish or need something.

### Cited Findings

Labels: OFFICIAL = vendor docs or blog. REPORTED = third party. INFERRED = my reading. Docs were read 25–27 Dec 2026.

**Bot versus session**

- OFFICIAL: "Each piece of work runs in its own child session with its own machine, the same as a session you start yourself. The Bot starts these sessions and monitors them." A Bot is given an outcome, not a task. [Devin Bots docs](https://docs.devin.ai/work-with-devin/bots)
- OFFICIAL: described at launch as a "persistent agent with its own memory and tools that can lead multiple Devins in parallel". [Launch post](https://devin.ai/blog/introducing-devin-bots) REPORTED launch date: 17 Nov 2026. [Cognativ](https://www.cognativ.com/blog/cognition-devin-bots/)
- OFFICIAL: Bots also have a machine of their own. The Layout Bot builds on its own machine every 3 hours, then starts a separate session for each fix (159 PRs in three weeks). [Launch post](https://devin.ai/blog/introducing-devin-bots)
- OFFICIAL (vendor's own figures, not independently checked): the Android Bot, created 28 Sep 2026, ran 44 days, merged 1,134 PRs, closed 1,217 tickets and took 183 human messages, starting one session per ticket. [Launch post](https://devin.ai/blog/introducing-devin-bots)

**Memory, triggers, channels**

- OFFICIAL: instructions (human-written, read at the start of every session) are separate from memory (files the Bot writes, refined nightly). Automations run on schedules or tool events. Outcomes pair a metric with an approved budget. A "Needs you" list collects decisions, reviews, permission requests and reports. Channels: web app, the Bot's own Slack app, iMessage. [Devin Bots docs](https://docs.devin.ai/work-with-devin/bots)
- OFFICIAL: memory is a persistent Git repository of Markdown. `MEMORY.md` is loaded as context, other files on demand. Each session has its own checkout; stale writes are rejected and retried. [Devin memory](https://docs.devin.ai/product-guides/memory.md)

**Access, credentials, sharing**

- OFFICIAL: a Bot works with its own access, not the messager's. Everyone added to the Bot can use every sign-in, secret and session it holds. There are three separate levels: use, configure, share. Bot-to-Bot access is transitive. PRs open as the Bot unless a person opts in. [Access and security](https://docs.devin.ai/work-with-devin/bots/access-and-security.md)
- OFFICIAL: a connection is an MCP server or plugin, scoped to enterprise, organisation, Bot or person. Child sessions use the Bot's connections. [Bot connections](https://docs.devin.ai/work-with-devin/bots/connections.md)

**Billing**

- OFFICIAL: usage is the chat plus every session it starts, and the Bot's creator pays. [Bot usage limits](https://docs.devin.ai/work-with-devin/bots/usage-limits.md)

**How sessions report back**

- OFFICIAL: managed Devins each get their "own isolated VM". The coordinator can message running children, set usage limits, sleep or terminate them, and is "woken automatically, even if it is asleep" when a child finishes or needs input, so it does not poll. [Advanced capabilities](https://docs.devin.ai/work-with-devin/advanced-capabilities.md)

### Inferences

- The Bot chat is the long session. Coding children are disposable. This supports "one long session per bot" but not "children in the same container".

### Gaps

- Whether a Bot's chat keeps one permanent VM, or is restored from a snapshot each time it wakes, is not stated in the pages read.
- No published limit on parallel children per Bot was found. Concurrency is described only as plan-dependent.

## How does Devin's infrastructure work?

### Takeaway

One microVM per session, booted from a prepared snapshot and slept when idle. The agent loop runs in Devin's cloud, separate from the machine. Cognition rejected shared-kernel containers for this.

### Cited Findings

**Machines**

- OFFICIAL: every session boots a fresh copy of a snapshot built from a YAML blueprint. Machines are ephemeral between sessions and long-lived within one. Idle sessions sleep and wake with disk intact, but running processes are not guaranteed to survive on every platform. [Devin environment](https://docs.devin.ai/onboard-devin/environment.md)
- OFFICIAL: sleep comes after 5 minutes of inactivity by default, and sleeping sessions use no quota. [Devin usage](https://docs.devin.ai/admin/billing/usage.md)
- OFFICIAL (23 Apr 2026): "A shared kernel is a security threat". Every session has its own kernel; memory, process trees and filesystem are snapshotted at hypervisor level. Building the microVMs took over a year and the orchestration layer three quarters. [What we learned building cloud agents](https://cognition.com/blog/what-we-learned-building-cloud-agents)
- OFFICIAL (23 Jun 2025): VMs were chosen over Docker for isolation and because development environments themselves need Docker. Nested Docker on OverlayFS used 17x the storage and ran 6x slower. Incremental snapshots fell from 30+ minutes to seconds. [Blockdiff](https://cognition.com/blog/blockdiff)

**Brain and machine separation**

- OFFICIAL: with Outposts (self-hosted), inference and planning stay in Devin's cloud while commands and file edits run on the customer's machine. `devin worker start` uses outbound HTTPS only. N workers give N concurrent sessions; the rest queue. Partners include Cloudflare Sandbox. [Outposts overview](https://docs.devin.ai/cloud/outposts/overview.md)
- OFFICIAL: the recommended layout is one VM or container per session, with atomic claims and a snapshot before termination. [Outposts orchestration](https://docs.devin.ai/cloud/outposts/orchestration.md)
- OFFICIAL: a cloud session can also gain a user's computer through `devin connect <CODE>` (single-use, 10-minute expiry). The cloud VM stays, the session becomes private, and per-command permissions apply. [Local hands](https://docs.devin.ai/work-with-devin/local-hands.md)

**Position on multi-agents over time**

- OFFICIAL (12 Jun 2025): default to one single-threaded agent, because parallel agents make conflicting implicit decisions. [Don't build multi-agents](https://cognition.com/blog/dont-build-multi-agents)
- OFFICIAL (22 Apr 2026, revision): multi-agent setups work when "writes stay single-threaded". Clean-context reviewers find on average 2 bugs per PR, 58% severe. A manager with children works as "map-reduce-and-manage". Failures seen: managers that over-prescribe, and agents that assume children share their state. [Multi-agents: what's working](https://cognition.com/blog/multi-agents-working)
- OFFICIAL: Devin's scripted workflows default to a separate VM per agent. A **shared VM** option exists, but its agents "compete with the session for CPU, memory, and disk, and run at a lower concurrency cap", and parallel writers must own strictly non-overlapping files. [Dynamic workflows](https://docs.devin.ai/work-with-devin/dynamic-workflows.md)

### Inferences

- The April 2026 post and the docs differ on process survival. Treat "processes survive sleep" as platform-dependent, not guaranteed.

### Gaps

- Default VM size and the internals of the Bot scheduler are not public in the pages read. The dedicated/VPC deployment page was not read in detail.

## How do the peers isolate parallel coding threads?

### Takeaway

All six products checked give a delegated cloud coding thread its own VM. Sharing one machine is the pattern for short helpers and for local use, where git worktrees separate files but not ports, databases, memory or credentials.

### Cited Findings

**Isolation at a glance (OFFICIAL)**

| Product                              | Cloud coding thread                                                               | Same-machine option                                                                                                                     | Local                                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Devin                                | [Own VM](https://docs.devin.ai/work-with-devin/advanced-capabilities.md)          | [Shared VM, non-overlapping files](https://docs.devin.ai/work-with-devin/dynamic-workflows.md)                                          | [User's computer added to a cloud session](https://docs.devin.ai/work-with-devin/local-hands.md) |
| Capy                                 | [Own Firecracker microVM](https://docs.capy.ai/machines.md)                       | [Read-only subagents](https://docs.capy.ai/subagents.md)                                                                                | [New git worktree by default](https://docs.capy.ai/desktop.md)                                   |
| Cursor (docs now branded Grok Build) | [Own VM](https://docs.grok.com/build/agents-window/cloud-agent/capabilities.md)   | [Subagents use the parent's computer unless placed on their own](https://docs.grok.com/build/agents-window/cloud-agent/capabilities.md) | [Worktree per subagent, or own VM](https://docs.grok.com/build/agents-window/subagents.md)       |
| Replicas                             | [Own VM per workspace](https://docs.replicas.dev/features/workspaces/overview.md) | Subagents inside a workspace                                                                                                            | Not researched                                                                                   |
| Claude Code                          | [Fresh VM per session](https://code.claude.com/docs/en/cloud-environments.md)     | [Subagents](https://code.claude.com/docs/en/claude-code-on-the-web.md), [agent teams](https://code.claude.com/docs/en/agent-teams.md)   | [Optional worktree](https://code.claude.com/docs/en/worktrees.md)                                |
| Codex                                | [VM per task](https://learn.chatgpt.com/docs/environments/cloud-environments)     | [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)                                                               | [Worktree](https://learn.chatgpt.com/docs/environments/git-worktrees)                            |

**Resources given to ONE coding thread (OFFICIAL)**

- Claude Code: 4 vCPU, 16 GB RAM, 30 GB disk. [Claude cloud environments](https://code.claude.com/docs/en/cloud-environments.md)
- Codex: 4 vCPU, 16 GiB, 32 GiB disk on Pro, Business and Enterprise; 2 vCPU, 8 GiB, 8 GiB on Plus. State is recoverable for up to 7 days by default. [Codex cloud environments](https://learn.chatgpt.com/docs/environments/cloud-environments)
- Capy: default 4 vCPU, 16 GB, 64 GB disk at $0.40/hour; smallest 1 vCPU, 4 GB at $0.10/hour. Memory is a hard limit with no swap, and the kernel kills processes. [Capy machines](https://docs.capy.ai/machines.md)
- Replicas: 2 vCPU/8 GB, 4/16 or 8/32. [Replicas](https://replicas.dev/llm-info)

**Setup and sleep (OFFICIAL)**

- Capy restores a snapshot in roughly 1–2 seconds with repositories cloned and dependencies installed. Startup entries then launch databases and dev servers. [Capy environment](https://docs.capy.ai/environment.md)
- Claude Code caches the setup script's filesystem, not running processes. An idle VM pauses after a few minutes and may later be reclaimed, which loses running subagents and unpushed edits. [Cloud environments](https://code.claude.com/docs/en/cloud-environments.md), [Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web.md)
- Replicas idles a workspace after 15 minutes and deletes the idle machine after 72 hours (7 days for Managers). A later message gives it a new machine and restores its chats. [Replicas workspaces](https://docs.replicas.dev/features/workspaces/overview.md)

**Architecture lesson from Cursor (OFFICIAL, 2 Jun 2026)**

- Cursor keeps agent loop, machine state and conversation state as three decoupled parts. The loop runs in Temporal, not on the VM. Its first design, workers looping agents on nodes, ran at "one 9" of reliability; the move took it past two. It also replaced "eternal" workflows with shorter ones per task. [Cloud agent lessons](https://cursor.com/blog/cloud-agent-lessons)

**How results merge**

- OFFICIAL: branches and PRs everywhere. Capy lets the parent choose parallel or stacked PRs and advises: "When in doubt, stack. A merge conflict between two parallel subagents costs more than the waiting." [Capy subagents](https://docs.capy.ai/subagents.md)
- OFFICIAL: Cursor subagents each stay on their own branch until the parent merges. [Subagents](https://docs.grok.com/build/agents-window/subagents.md)

**Evidence on what works better**

- REPORTED (vendor study, 19 Dec 2026, small tasks, one run per setup, so indicative only): with a shared registry file, 8 parallel Claude agents took 93.2 s in total against 89.8 s for one agent, and all 28 branch pairs conflicted. With one file per task the same 8 took 33.9 s with no conflicts. Tokens rose from 134k to 564–581k. [Fora Soft](https://www.forasoft.com/blog/article/git-worktrees-parallel-ai-agents)
- OFFICIAL (Jan 2026): twenty equal agents sharing a lock-based file slowed to the throughput of two or three. A planner and worker hierarchy fixed most of it. [Cursor scaling agents](https://cursor.com/blog/scaling-agents)
- OFFICIAL (Jul 2026): colliding workers "either overwrite the other change or abandon their own". An old Cursor swarm produced over 70,000 merge conflicts in under two hours; the redesigned one had fewer than a thousand in four hours, using a purpose-built version control system. [Agent swarms](https://cursor.com/blog/agent-swarm-model-economics)
- OFFICIAL: Codex recommends parallel agents for read-heavy work and caution for write-heavy work. [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) Claude Code warns that two teammates editing one file overwrite each other, and suggests 3–5 teammates. [Agent teams](https://code.claude.com/docs/en/agent-teams.md)
- REPORTED: worktrees leave ports, databases, Docker, CPU, memory, home directory and credentials shared. [boxes.dev](https://boxes.dev/guides/run-coding-agents-in-parallel) (sells cloud machines), [Signadot](https://www.signadot.com/blog/running-coding-agents-in-parallel/) (sells test environments)
- REPORTED: one session on a ~2 GB codebase used 9.82 GB of automatic worktrees in 20 minutes. [Upsun, citing Cursor forum users](https://developer.upsun.com/posts/ai/git-worktrees-for-parallel-ai-coding-agents)
- REPORTED: a Cursor user describes parallel subagents overwriting a dirty worktree. [Cursor forum](https://forum.cursor.com/t/agent-parallel-subagents-overwrite-dirty-worktree-destructive-git-recovery-wastes-tokens/166666)

### Inferences

- VM or worktree decides whether _environments_ collide. Task slicing decides whether _merges_ collide. A VM per child does not fix poor slicing.

### Gaps

- No independent benchmark was found comparing VM-per-thread with worktrees on one machine. Most comparisons come from vendors with something to sell.
- Cursor's per-agent VM size was not found in the pages read.

## How do parent and child threads talk, and what are the limits?

### Takeaway

The common contract is a self-contained prompt down, and a final summary plus a branch or PR up. The parent ends its turn and is woken by events. Nesting and concurrency are capped.

### Cited Findings

**Closest matches to "one long chat per bot, delegating to threads" (OFFICIAL)**

- **Replicas Manager:** has exactly one chat, writes no code itself, and gives each agent its own workspace and sandbox. An agent sees only the task written for it, not the Manager's uncommitted changes. Agents cannot spawn agents. The Manager ends its turn after delegating, and agent news starts a new one. An agent with a PR is not "done" until CI settles, and each state is reported once. [Replicas Managers](https://docs.replicas.dev/features/workspaces/managers.md)
- **Claude Code Projects:** one long-running coordinator conversation starts parallel cloud sessions. It "sees what threads report back, not every step they take". Threads share instructions and a `MEMORY.md` index. [Claude Projects](https://code.claude.com/docs/en/claude-projects.md)
- **Capy Captain:** a long-lived agent directing crew threads, each with its own machine. Wakes are combined when several finish close together. It keeps `AGENTS.md`, `CREW.md` and `NOTES.md`, and asks for budget approval through a card. [Capy Captains](https://docs.capy.ai/captains.md)

**Context, notification, steering, limits (OFFICIAL)**

| Concern      | What products do                                                                                                                                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Context down | Prompt only: [Capy](https://docs.capy.ai/subagents.md), [Cursor](https://docs.grok.com/build/agents-window/subagents.md), [Claude teams](https://code.claude.com/docs/en/agent-teams.md). Capy's separate "fork" and "side chat" copy the full history. [Capy async work](https://docs.capy.ai/async-work.md) |
| Notify up    | The final summary or a blocking question wakes the parent; interim progress does not. [Capy](https://docs.capy.ai/subagents.md)                                                                                                                                                                               |
| Steering     | Steer, queue or interrupt a running child. [Capy](https://docs.capy.ai/async-work.md), [Replicas](https://docs.replicas.dev/features/workspaces/managers.md)                                                                                                                                                  |
| Cancellation | In Capy, stopping the parent cancels timers but subagents keep running. [Capy](https://docs.capy.ai/async-work.md)                                                                                                                                                                                            |
| Nesting      | Capy 3 deep by default, configurable 1–8. [Capy](https://docs.capy.ai/subagents.md) Replicas: one level. [Replicas](https://docs.replicas.dev/features/workspaces/managers.md)                                                                                                                                |
| Concurrency  | Capy caps total running memory: 128 GB on Lite, 512 GB on Pro, 1 TB on Max. [Capy](https://docs.capy.ai/machines.md) Codex has `agents.max_concurrent_threads_per_session`. [Codex](https://learn.chatgpt.com/docs/agent-configuration/subagents)                                                             |

- OFFICIAL: Claude scheduled tasks (formerly Routines) differ from a bot: each run opens a new session rather than continuing one. Triggers are schedule, API call or GitHub event. [Routines](https://code.claude.com/docs/en/routines.md)
- OFFICIAL: Cursor agents can subscribe to GitHub, Slack, Linear or timers, end their turn, and wake with full context. Bursts are combined. [Cursor cloud capabilities](https://docs.grok.com/build/agents-window/cloud-agent/capabilities.md)

### Inferences

- "Thread done" should be an explicit state (ready, needs attention, merged or closed), not just the end of a model turn. Replicas documents this most clearly.

### Gaps

- Default concurrency numbers for Devin Bots, Claude Projects and Codex cloud were not found in the pages read.

## How does Capy's local mode work, and what does it mean for Ditto?

### Takeaway

Capy is a near match for Ditto's Local mode on pairing, worktrees and browser control. It differs on subscriptions: Capy takes a Claude token into its own service instead of using the logged-in CLI on the machine.

### Cited Findings

**Connecting the machine (OFFICIAL)**

- `capy dock` is a headless CLI. The first run shows a link, QR code and pairing code. The user checks the hostname in web settings, picks an organisation, approves, then confirms in the terminal. `--dir` links folders. It runs in the foreground, in tmux or under systemd, with `status`, `doctor` and `update` commands. [Capy dock](https://docs.capy.ai/dock.md)
- It refuses to install as root. Threads have the full permissions of the user running it, and access is ended with Revoke device. [Capy dock](https://docs.capy.ai/dock.md)
- The desktop app pairs a computer the same way, as a "device". Threads can then be started, followed and answered from any browser, including a phone. [Capy desktop](https://docs.capy.ai/desktop.md)
- Capy's separate organisation Docks use outbound-only HTTPS/WebSocket tunnels with signed, short-lived commands. [Docks operations](https://docs.capy.ai/docks/operations.md)

**Running threads on the machine (OFFICIAL)**

- The default is a new git worktree per thread. The user can choose an existing worktree or the current checkout. There is no machine-time charge. [Capy desktop](https://docs.capy.ai/desktop.md)
- If the computer goes offline, the thread waits up to 24 hours and can move to the cloud. Moving leaves behind gitignored files, untracked files over 2 MB and processes. A Keep awake setting exists. [Capy desktop](https://docs.capy.ai/desktop.md)
- A Captain can also run on a paired device. [Capy Captains](https://docs.capy.ai/captains.md)

**Subscriptions (OFFICIAL)**

- The user runs `claude setup-token` on their computer and pastes the result into Capy's settings. The plan then runs through the Claude Agent SDK with Capy's tools inside it. Codex, GitHub Copilot and SuperGrok accounts also connect. [Capy models and pricing](https://docs.capy.ai/models-and-pricing.md)
- Anthropic's legal page restricts third-party products from using Claude subscription credentials and points developers to API keys, while allowing unmodified Claude Code that each user signs into themselves. [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)

**A second local pattern: Claude Projects (OFFICIAL)**

- A cloud coordinator can run one thread on the user's own computer through Remote Control. That thread is a normal Claude Code session in a local folder and uses what is installed there. It runs only while the computer is awake with Remote Control on. New folders need an approval card. [Claude Projects](https://code.claude.com/docs/en/claude-projects.md)

### Inferences

- INFERRED: Capy's agent loop runs in its cloud even for device threads. Its docs say "The agent loop runs in the cloud" in general terms, and the subscription is stored as a connected account. [Capy async work](https://docs.capy.ai/async-work.md)
- Ditto should copy Capy's pairing and worktrees, not its token upload. Driving the user's installed, signed-in Codex or Claude Code locally matches the owner's requirement and keeps the login on the machine.
- Local mode has to share one machine, so worktrees and a low concurrency default are right there. That does not make them right for Cloud.

### Gaps

- Capy does not say whether it has a special arrangement with Anthropic for subscription tokens.
- The wire protocol used by the individual `capy dock` is not documented in the pages read; the tunnel detail above is for organisation Docks.

## Verdict: one container per user, one long session per bot, child threads in the same container?

### Takeaway

Keep the long session per bot. Do not make the shared container the place where heavy coding children run: give each writing child its own short-lived sandbox. The shared container is workable for light work and about one heavy coding thread at a time.

### Cited Findings

**What holds up**

- One long coordinating chat per bot matches [Devin Bots](https://docs.devin.ai/work-with-devin/bots), [Capy Captains](https://docs.capy.ai/captains.md), [Replicas Managers](https://docs.replicas.dev/features/workspaces/managers.md) and [Claude Projects](https://code.claude.com/docs/en/claude-projects.md).
- Children on the parent's machine are normal for exploration, review and tests. [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), [Capy subagents](https://docs.capy.ai/subagents.md)

**What the leaders do instead**

- All four long-lived coordinators above give each delegated cloud coding thread its own machine. Capy states the rule most plainly: a shared machine for read-only subagents, a fresh machine for writers. [Capy subagents](https://docs.capy.ai/subagents.md)
- The one documented shared-machine writer mode, Devin's Shared VM, comes with a lower concurrency cap and a no-overlapping-files rule. [Dynamic workflows](https://docs.devin.ai/work-with-devin/dynamic-workflows.md)

### Inferences

**What breaks, roughly in order (INFERRED from the cited figures, not measured on Ditto)**

| Problem                  | Why                                                                                                                        | When                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Memory                   | Leaders give one coding thread 8–16 GB. Hitting the limit kills processes, and in a shared container that hits every bot.  | 2 heavy threads on a 16 GB box      |
| Ports, databases, Docker | Worktrees separate only files. Tests can silently run against another branch's server.                                     | 2 threads on the same web app       |
| Credentials              | Bots under one OS user can read each other's files, tokens and browser profiles. Separate bots stop being a real boundary. | 2 bots with different plugins       |
| Shared failure           | One crash, full disk or bad install takes down all bots and threads.                                                       | First incident                      |
| Sleep and cost           | The container cannot sleep while any child runs, so the large size is billed throughout. Sleep then loses processes.       | As soon as one bot is always busy   |
| Disk                     | Each worktree needs its own dependencies and build caches.                                                                 | A few threads on a large repository |
| Merges                   | Conflicts grow with overlapping files. A VM per child does not fix this.                                                   | 3+ threads on shared files          |

**Practical scale (INFERRED)**

- 1 heavy child: fine in the shared container.
- 2–3 light children on small repositories: tolerable with a worktree, port block and database name per thread.
- Beyond that, or with Docker, browsers or large builds: use a sandbox per child.

**Recommended shape for Ditto Cloud**

1. Keep each bot's conversation, memory, tasks and wake-ups in durable cloud state, outside any container.
2. Give the user a small home computer for browsing, files, shell and light scripts. If bots are meant to have separate access, use one per bot, or at least separate OS users.
3. Start a fresh sandbox from a prepared snapshot for each child that writes code. Return a branch or PR and a short summary, then discard it.
4. Allow same-machine children only for reading, review and small jobs.
5. Children get a self-contained prompt. The parent ends its turn and wakes on done, blocked or failed, with close-together wakes combined.
6. Start with one level of nesting, about 3 concurrent writing children, a spend cap, and steer, queue and stop controls.

This is simpler than it sounds: a fresh sandbox per child removes the port allocation, database naming, memory policing and clean-up that a shared container would need.

**Recommended shape for Ditto Local**

- Same bot and thread model, with a worktree per writing child on the user's machine, 1–2 concurrent by default, and an outbound-connecting CLI with a pairing code.

**The case for the owner's idea**

- It is cheaper at low use, children see the parent's files immediately, and there is one machine to explain. It is a reasonable first release if heavy children are capped at one and the thread interface does not assume a shared disk, so a sandbox per child can be added without redesign.

### Gaps

- The scale thresholds are estimates. They should be tested with a real repository on the container size Ditto would use.
- The cost of a sandbox per child on Ditto's hosting provider was not researched here.
