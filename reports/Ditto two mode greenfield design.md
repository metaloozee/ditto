# Build one Ditto runner for both modes

**Your idea is sound. Build one web app, one server with Postgres, and one small runner.** In Cloud, the runner starts inside a small VM that Ditto gives each user. In Local, the same runner is your CLI on the user's PC. Everything that must survive (chats, queue, schedules, approvals, keys, Plugins) stays on the server. Four parts need correcting:

- **A bot's session is Ditto's transcript**, not one endless Codex or Claude session.
- **Cloud can start with one shared VM per user, but only one code-writing thread at a time.** The leading products give each writer its own machine.
- **Vendor permission modes cover shell and files only.** Ditto must still guard Plugins and carry approvals to the user.
- **Local with a Codex or Claude plan works technically, but permission is unsettled.** Ship Local with API keys working, and get written answers from both vendors before enabling plans.

**Evidence labels:** **[D]** official documentation or terms, **[C]** read in source code, **[R]** third-party report, **[I]** my inference. I ran none of these products or integrations, so nothing here is tested first-hand. Pages were read on 26 and 27 December 2026. The terms sections are a reading of public text, not legal advice.

## Your idea, checked part by part

| Your idea                                             | Verdict                         | Design decision                                                                   |
| ----------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------- |
| Cloud usage draws from the host's API key             | **Confirmed**                   | The key stays on the server behind a small metering proxy. It never enters the VM |
| Users can bring their own key                         | **Confirmed**                   | A failed user key must never fall back to the host's key                          |
| Each user gets a container                            | **Confirmed, as a small VM**    | One per user, shared by their bots. Bots are not isolated from each other         |
| Each bot has one long-running session                 | **Corrected**                   | One permanent _conversation_; vendor sessions underneath are replaced when needed |
| Plugins for Gmail, Calendar, GitHub                   | **Confirmed**                   | Tokens stay on the server. Bots see tools only                                    |
| Coding threads under the parent, in the same computer | **Confirmed with a limit**      | One writing thread per user in v1, in its own git worktree                        |
| Local through a lightweight CLI and the same web app  | **Confirmed**                   | The CLI opens an outbound WebSocket. No tunnel is needed                          |
| Local uses installed Codex and Claude Code            | **Works; permission unsettled** | API keys at launch, plans after the vendors agree                                 |
| Own folder, headless Chromium over CDP, user's shell  | **Confirmed**                   | Use a separate Chrome profile. A folder organises files; it does not isolate them |
| SDK handles permissions and allowlists                | **Mostly**                      | See the short list under "Permissions"                                            |

"Sign in with ChatGPT" is left out because you are not authorised to use it for this product.

## What the audited products do

Only official claims are listed as fact; source-code and third-party findings are marked. "OpenBot" most likely means CopilotKit's project, but **openbot-hub is closer to your design**.

| Product                   | Session model                                                                                                                                                                                      | Computer                                                                                                                                                                | Coding threads                                                                                                                                                             | Plugins                                                                                                                                     | Approvals                                                                                                                                                   | Local use                                                                                                       |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Claude Duet**           | [One main thread, topic channels, separate task pages](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet) [D]                                                           | [Cloud computers; browser in its own VM](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security) [D]                                             | Starts and messages [separate Claude Code sessions](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet) [D]                                      | Claude connectors; [tokens never enter the work machine](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security) [D] | Cards outside the chat, plus a classifier [D]                                                                                                               | [Mac app, opt-in beta](https://support.claude.com/en/articles/18942477-install-and-use-claude-duet-for-mac) [D] |
| **Grok Bot**              | [One 1:1 chat per bot](https://docs.grok.com/grok-bot/chat-and-collaboration) [D]                                                                                                                  | [One microVM per user, shared by all their bots](https://docs.grok.com/grok-bot/security/bot-computers) [D]                                                             | [Cloud agents on separate VMs](https://docs.grok.com/grok-bot/teams-and-enterprises#architecture) [D]                                                                      | [MCP, called from vendor servers](https://docs.grok.com/grok-bot/security) [D]                                                              | Second model reviews risky actions; user cards [D]                                                                                                          | [Can run commands on the user's PC](https://docs.grok.com/grok-bot/approvals-security-and-privacy) [D]          |
| **Devin Bots**            | [One chat per bot](https://docs.devin.ai/work-with-devin/bots) [D]                                                                                                                                 | Bot has a machine; each session has its own [D]                                                                                                                         | ["its own child session with its own machine"](https://docs.devin.ai/work-with-devin/bots) [D]                                                                             | [MCP or plugins, scoped per bot](https://docs.devin.ai/work-with-devin/bots/connections.md) [D]                                             | "Needs you" list [D]                                                                                                                                        | [`devin connect` lends a PC to a cloud session](https://docs.devin.ai/work-with-devin/local-hands.md) [D]       |
| **OpenAI dots**           | [One dot, plus threads you can open](https://learn.chatgpt.com/docs/dots/tasks-and-memory) [D]                                                                                                     | [One cloud computer per dot](https://learn.chatgpt.com/docs/dots/computers-and-apps) [D]                                                                                | Background agents and visible Codex tasks [D]                                                                                                                              | ChatGPT plugins [D]                                                                                                                         | [Act, ask, or hand off](https://learn.chatgpt.com/docs/dots/controls) [D]                                                                                   | Opt-in through the desktop app [D]                                                                              |
| **OpenBot** (CopilotKit)  | [Each conversation is separate](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/coworkers.md#L256-L262) [D]                                               | [One per person; folder and browser profile per bot](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L133) [D] | [Hidden helper runs on the shared computer](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/agents/subagent.ts#L1-L52) [C]  | Composio or MCP [D]                                                                                                                         | [Once, conversation, always, deny](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/approvals.md#L260) [D]          | Runs on a laptop, still in a container [D]                                                                      |
| **openbot-hub**           | [Permanent main thread plus side threads](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L1841-L1881) [D]                        | The user's PC, or the same host in a cloud sandbox [D]                                                                                                                  | [Shared folder, no file locks](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L2070-L2071) [D]           | Not checked                                                                                                                                 | Full access by default [D]                                                                                                                                  | **Drives installed Codex and Claude Code** [D]                                                                  |
| **DuskBot / OpenMausBot** | Threads store a [resume ID per engine](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/store.ts#L83-L90) [C]                                       | The user's machine [D]                                                                                                                                                  | [Child is a visible row; results wake the parent](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/runtime-contract.md#L39-L46) [D] | Composio (OpenMausBot) [D]                                                                                                                  | Child inherits the conversation's level [D]                                                                                                                 | Local first [D]                                                                                                 |
| **T3 Code**               | Vendor thread ID [stored beside its own](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/persistence/Migrations/055_OrchestrationV2.ts#L143) [C] | The user's machine                                                                                                                                                      | [Delegated threads with worktrees](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/subagents.md#L5-L22) [D]                    | The user's vendor setup [I]                                                                                                                 | Vendor modes; [Full access by default](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/permission-modes.md) [D] | **Runs the user's `codex` and `claude`** [C]                                                                    |

**The shared pattern:** one long chat coordinates, separate threads do heavy work, connector tokens stay off the computer, and the transcript lives outside the agent process. No audited product was found that offers your exact mix: a hosted web app with a cloud VM _and_ the user's own signed-in agents.

## The design

```mermaid
flowchart LR
  UI[Web app on laptop or phone] <-->|HTTPS and SSE| API
  subgraph S[Ditto server, hosted by you or a self-hoster]
    API[API: threads, queue, schedules, approvals]
    DB[(Postgres)]
    MP[Model proxy: metering, host or user key]
    PG[Plugin gateway: MCP, grants, tokens]
    API --- DB
    API --- PG
  end
  subgraph C[Cloud: one VM per user]
    R1[Ditto runner] --> A1[Codex app-server]
    A1 --> T1[Shell, git worktrees, Chromium]
  end
  subgraph L[Local: the user's PC]
    R2[Same runner, as the ditto CLI] --> A2[Installed Codex or Claude Code]
    A2 --> T2[User's shell, git, gh, Chrome]
  end
  R1 -->|outbound WebSocket| API
  R2 -->|outbound WebSocket| API
  A1 -->|short-lived token| MP
  MP --> M[OpenRouter or another provider]
  A2 -->|user's own login or key| V[OpenAI or Anthropic]
  PG --> X[GitHub, Calendar, Gmail]
```

### Conflicts settled

| Question             | Choice                                            | Why, in one line                                                              |
| -------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------- |
| Agent loop in Cloud  | **Inside the VM**                                 | One runner serves both modes; the durable parts sit outside either way        |
| Heavy coding threads | **Shared VM with worktrees, one writer**          | Cheapest start; the thread interface lets writers move to their own VMs later |
| State and relay      | **Postgres and one Node server**                  | Durable Objects would tie every self-hoster to Cloudflare                     |
| Cloud harness        | **Codex app-server, OpenAI models only at first** | It reuses the Local adapter; other models are not proven in it                |
| Computer             | **E2B**                                           | The same API runs hosted or on the self-hoster's own Linux machine            |
| Plugins              | **Ditto's own gateway, three Plugins**            | Three are few enough to own, and it avoids a token broker                     |

**The case against running the loop inside.** Grok Bot says its ["agent harness runs outside that computer"](https://docs.grok.com/grok-bot/security) [D]. Anthropic [moved its loop out](https://www.anthropic.com/engineering/managed-agents), and Cursor's early design of loops on worker nodes ran at ["one 9 of reliability"](https://cursor.com/blog/cloud-agent-lessons) [D]. On the other side, OpenAI's Codex Web [launches the App Server inside the container](https://openai.com/index/unlocking-the-codex-harness/) and keeps state on the server [D]. That is the pattern to copy. Move the loop out only if measured crashes or wake delays justify it.

### Core concepts

| Concept      | Meaning                                                                                 |
| ------------ | --------------------------------------------------------------------------------------- |
| **User**     | Owns everything below                                                                   |
| **Runtime**  | A place that runs agents: one cloud VM or one paired PC                                 |
| **Bot**      | Name, editable instructions, harness, default runtime, Plugin grants                    |
| **Thread**   | A conversation. Each bot has one permanent main thread; a task thread has a `parent_id` |
| **Run**      | One turn of work, with state, trigger, budget and usage                                 |
| **Event**    | One numbered entry in a thread: message, tool call, child result                        |
| **Approval** | One exact action waiting for a person                                                   |
| **Plugin**   | A connected account plus its tools; a **grant** gives one bot access                    |
| **Schedule** | A time that starts a run, once or repeating                                             |

Add small tables for memory, usage and model keys. That is enough for v1.

### Runner protocol

The runner dials out in both modes. Every command has an ID and can safely arrive twice. Every saved event has a sequence number per thread, and the runner keeps unacknowledged events on disk.

| Direction                    | Messages                                                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Runner to server, on connect | `hello`: version, agents found, sign-in state, models                                                                                     |
| Server to runner             | `run.start`, `run.steer`, `run.stop`, `approval.answer`, `view.start`, `view.stop`                                                        |
| Runner to server             | `run.started`, `message.delta`, `message.done`, `tool.started`, `tool.done`, `approval.requested`, `run.done`, `run.failed`, `view.frame` |

Behind this sit two adapters with the same functions: `probe`, `start`, `resume`, `send`, `interrupt`, `answerApproval`.

- **Codex:** use `codex app-server`, not the Codex SDK. OpenAI recommends it for [clients that handle approvals, history and streamed events](https://learn.chatgpt.com/docs/codex-sdk) [D].
- **Claude:** use the Claude Agent SDK, pointed at the user's installed `claude` [C: as T3 does].

The runner also gives every agent **one local Ditto MCP server**: `spawn_thread`, `message_thread`, `list_threads`, `stop_thread`, `read_history`, browser tools, and the bot's granted Plugin tools. Both vendors therefore see the same tools in both modes.

### How one bot lasts for months

- **Ditto's transcript is the record.** The vendor session ID is only a shortcut for resuming.
- **Vendor sessions expire.** Claude Code [deletes transcripts after 30 days by default](https://code.claude.com/docs/en/claude-directory#cleaned-up-automatically) [D].
- **Replace the vendor session** between runs when it is missing, too long, or belongs to another vendor.
- **Give the new one** the bot's instructions and rules word for word, a short memory, open tasks, recent messages, and `read_history`.
- **Never rely on a summary for rules.** In one study, adherence to early requirements fell [from 82–87% to 22–32% after compaction](https://neurips.cc/virtual/2026/176245) [R].

### Task threads

1. The parent calls `spawn_thread` with a self-contained brief and gets an ID back at once, so it stays free to chat.
2. The child gets its own vendor session. Code work also gets a branch and worktree.
3. Finished, blocked or failed: the server sends the parent **one** short result and wakes it. Results that arrive close together are combined.
4. The user can open, steer or stop any child. Children cannot spawn children.

**After a crash,** mark the run `interrupted` and resume the session. Do not replay tool calls automatically; that is how an email gets sent twice.

## Cloud mode

**A run:** save the message, wake the VM, let the runner claim the run, stream events, save the result, then allow sleep. The queue is a Postgres table. Schedules are rows checked every minute.

### Model access

- **The host sets** `MODEL_BASE_URL`, `MODEL_API_KEY`, a cheap model and a strong model. Document OpenRouter as the default.
- **Serving users is allowed.** OpenRouter's terms cover ["your customers (to the extent you incorporate the Service into your own products and services)"](https://openrouter.ai/terms), but forbid "reselling API access to Models" [D, updated 31 August 2026].
- **The VM gets a short-lived token** for Ditto's proxy only. The proxy checks the user's balance, adds the real key and records usage.
- **Caps:** per user and for the whole deployment. Default to invite-only, because open sign-up spends the host's money.

### Harness: Codex is a weak choice for "any model"

Codex is the right first pick because Local needs that adapter anyway, not because it handles every model.

- **In favour:** OpenRouter documents [Codex with non-OpenAI models](https://openrouter.ai/docs/cookbook/coding-agents/codex-cli) [D].
- **Against:** in a July 2026 test through a different gateway, GPT worked in Codex but [Claude, DeepSeek, Grok and GLM all failed; the same models answered in OpenCode](https://ofox.ai/blog/opencode-vs-codex-cli-terminal-coding-agent-2026/) [R]. The gateway vendor ran it, on an old Codex version, so it is a warning rather than a verdict.

**The trial that decides it:** run 15 fixed tasks in Codex and OpenCode, through Ditto's proxy, with one OpenAI, one Claude and one open-weight model. Include patches, MCP, compaction, images and resume. Codex passes for a model if it has **no protocol or tool-format errors** and solves at most one task fewer than OpenCode. Otherwise, offer that model through an OpenCode adapter.

OpenCode is MIT-licensed and supports [ask, allow and deny rules](https://opencode.ai/docs/permissions/), but its default allows almost everything and its [HTTP API is marked experimental](https://opencode.ai/docs/build/api) [D]. Pi is the leaner alternative, but [doesn't ask before tool calls](https://docs.earendil.com/pi/latest/security) [D].

**Claude in Cloud:** a host's key must not pay for Claude _Code_ (see "Vendor terms"). Claude _models_ through the API in another harness are a separate matter, which this trial covers.

### Computer: E2B

- **Hosted:** 2 vCPU and 4 GiB cost [$0.1656 per running hour](https://e2b.dev/pricing) [D, calculated].
- **Self-hosted:** E2B Embed offers the ["Same SDK, same API as E2B Cloud. Open source, Apache-2.0"](https://github.com/e2b-dev/runtime/blob/main/embed/README.md) [D]. It is one machine by design, needs Linux with hardware virtualisation, and has no TLS of its own.
- **Sleep:** pausing [keeps memory and disk](https://docs.e2b.dev/sandbox/persistence), takes about 4 seconds per GiB, and resuming takes about 1 second [D].
- **Limits:** continuous running is capped at 1 hour on the free tier and 24 hours on Pro, and resets after a pause. Included disk is 10 or 20 GiB, so worktrees need cleanup.

Fly Sprites is cheaper when mostly idle, but [nobody can self-host it](https://fly.io/sprites/) [I]. Keep the VM code behind `create`, `wake`, `pause` and `destroy`, and add Sprites only if compute cost becomes a problem.

### Coding threads: the v1 cap and the way out

- **v1:** one writing thread per user, plus one read-only helper. Other jobs wait in a visible queue.
- **Why so low:** hosted rivals give a single coding thread [16 GB at Claude](https://code.claude.com/docs/en/cloud-environments.md) and [8 to 16 GiB at Codex](https://learn.chatgpt.com/docs/environments/cloud-environments) [D]. Worktrees also share ports, databases and memory.
- **Move writers to their own short-lived VMs when** jobs regularly queue, a build runs out of memory, or a repository needs Docker or is untrusted. Capy already uses this rule: [shared for readers, fresh for writers](https://docs.capy.ai/subagents) [D].
- **Keep this possible from day one:** each thread has its own `runtime_id`; its input is repository, commit and brief; its output is a pushed branch and a summary. Never pass a file path between threads.

## Local mode

1. `ditto login` shows a code, which the user approves in the web app. Better Auth has a [device authorization plugin](https://better-auth.com/docs/plugins/device-authorization) for this [D].
2. `ditto serve` finds Codex, Claude Code, Chrome, `git` and `gh`, then connects outwards.
3. The PC appears in the web app as a runtime. The user picks it when creating a bot.

- **Why no tunnel:** the web app keeps one address, one login and one API. [Cursor's worker](https://docs.grok.com/build/agents-window/cloud-agent/self-hosted/my-machines) connects the same way [D].
- **The cost:** chat text passes through and is stored on the Ditto server. Say so in setup. Someone who wants everything private can run the server on the same PC.
- **Logins stay put.** Ditto never reads, stores or sends Codex or Claude credentials. API keys for Local are also set on the PC.
- **Browser:** start the installed Chrome headless with a profile per bot. Chrome [ignores remote debugging on the default profile](https://developer.chrome.com/blog/remote-debugging-port), so a separate one is required anyway [D]. Use [agent-browser](https://github.com/vercel-labs/agent-browser) for control and live view. The profile stays signed out.
- **Offline:** messages wait, show as waiting and can be cancelled. After sleep, a schedule runs once, not once per missed slot.
- **Never move a Local bot to Cloud silently.** Its files and logins differ.
- **`gh` and `git` will ask at first.** Codex's workspace mode [turns the network off and makes `.git` read-only](https://learn.chatgpt.com/docs/agent-approvals-security) by default [D].

## Plugins

A Plugin is an OAuth connection plus a short list of named tools. The server holds the encrypted token, checks the bot's grant on each call and logs the result. Users connect in their normal browser, never the bot's.

**Release order: GitHub, then Calendar, then Gmail.**

| Plugin       | v1 tools                                 | Note                                                                                                                                                                                                                                                                  |
| ------------ | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GitHub**   | Issues, pull requests, repository access | Use a GitHub App: [chosen repositories, tokens that expire after an hour](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) [D]. The Cloud shell gets a read-only token |
| **Calendar** | Read, find time, create events           | [Reading events is a "sensitive" scope](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification), which is lighter to verify than Gmail [D]                                                                         |
| **Gmail**    | Search, read, draft                      | Leave sending out of v1; the user sends the draft from Gmail                                                                                                                                                                                                          |

### Google's rules shape this

- **MCP is required.** An AI-driven tool "[must use a Google MCP](https://workspace.google.com/terms/ai-tools/)". The rule and its enforcement start on [1 February 2027](https://developers.google.com/workspace/guides/quota-usage-tiers); billing starts on 1 April 2027 [D]. So call Google's MCP servers from Ditto's gateway, not the REST API.
- **The free limit is shared.** It is [5,000 requests per day, per project, per product](https://developers.google.com/workspace/guides/quota-usage-tiers), and one Gmail search [counts as 10](https://developers.google.com/workspace/guides/quota-pricing) [D]. That is at most 500 Gmail searches a day across all your users.
- **Public Gmail needs review.** Reading mail is a [restricted scope](https://developers.google.com/workspace/gmail/api/auth/scopes) with an [annual security assessment](https://support.google.com/cloud/answer/13465431) [D]. One estimate is [$675 to $9,000](https://www.stingrai.io/blog/google-casa-assessment-2026) [R]. Unverified apps stop at [100 users in total](https://support.google.com/cloud/answer/15549945), and in testing mode sign-ins expire after 7 days [D].

**What each self-hoster does:** create their own Google project and GitHub App.

| Self-hoster                   | Google route                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| One person                    | [Personal mode](https://support.google.com/cloud/answer/15549945): no verification, no 7-day expiry, works only for that account              |
| A company on Google Workspace | An internal app; an administrator can also claim the [internal-use exception](https://developers.google.com/workspace/guides/quota-dashboard) |
| A public service              | Verification and the annual assessment, as for you                                                                                            |

**Why not a broker such as Composio?** It is faster for breadth, but it holds every user's token. Composio disclosed [a breach in May 2026](https://composio.dev/blog/composio-may-2026-security-incident) [D]. Reconsider when users ask for a tenth Plugin.

## Three requests, both modes

| Request                                            | Cloud                                                                                                                               | Local                                                                                                              |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **"How many open issues in repo X?"**              | GitHub Plugin tool returns the count. The VM still wakes, because the agent runs there                                              | `gh` with the user's login. If it is missing, the GitHub Plugin                                                    |
| **"Summarise my newest 5 emails"**                 | Gmail Plugin: one search, up to five reads, then a summary. Not connected: a Connect card                                           | The same path. The agent asks the runner, the runner asks the server; no Google token reaches the PC               |
| **"Refactor this repo and fix the failing tests"** | Parent spawns a task thread. It clones, makes a worktree, edits and runs tests. One card allows the push; a pull request comes back | The same thread in a worktree on the PC. Permission questions follow the vendor's mode; push uses the user's `git` |

Two details matter. GitHub's API can count pull requests as issues, so the tool must exclude them. For the push in Cloud, approval gives the thread a one-hour write token for that repository; branch protection should still guard `main`.

## Permissions

The vendor decides **when** to ask about shell and files. Ditto offers one setting per bot:

| Ditto setting                   | Codex                                   | Claude Code         |
| ------------------------------- | --------------------------------------- | ------------------- |
| Ask first                       | Read-only, asks for more                | `default`           |
| **Edit freely** (Local default) | Writes in the workspace, asks beyond it | `acceptEdits`       |
| Full access                     | No sandbox, no questions                | `bypassPermissions` |

These are similar, not equal: Codex uses an [operating-system sandbox](https://learn.chatgpt.com/docs/agent-approvals-security), while Claude's modes are [rules about tool calls](https://code.claude.com/docs/en/agent-sdk/permissions) [D]. In Cloud, use Full access, because the VM is the boundary and holds no lasting secrets.

**Ditto must still do five things:**

1. **Show approval cards** with the exact command, and save them. Vendor requests [do not survive a restart](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapterSupport.ts#L41-L123) [C].
2. **Treat silence as no.** Expire the card and offer to continue later.
3. **Guard Plugin actions on the server.** Reads and drafts pass; invites, public comments, merges, deletions and pushes ask.
4. **Cap children** at the parent's permissions.
5. **Require Full access to be switched on at the PC itself**, not from the web.

**The honest limit:** a Local bot is the user. It can reach their files, SSH keys and `gh` login, and a malicious web page or email can try to steer it. Tell users that plainly.

## Vendor terms: ask before enabling plans

**OpenAI**, [app-server page](https://learn.chatgpt.com/docs/app-server) (undated, read 27 December 2026):

> "If you've built a local or open-source application using Codex app-server authentication, you can continue using it, though we recommend migrating to Sign in with ChatGPT..."

> "App-server authentication has never been permitted for commercial or hosted services."

**Anthropic**, [legal page](https://code.claude.com/docs/en/legal-and-compliance) (undated, read 27 December 2026):

> "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf. Each end user must authenticate with their own Anthropic API key, Claude subscription plan credentials, or 3P inference provider credential..."

> "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code..."

**Anthropic**, [Agent SDK page](https://code.claude.com/docs/en/agent-sdk/overview):

> "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK."

| Case                                                     | My reading [I]                                                                                                                     |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Codex or Claude with the user's own API key, on their PC | The clearest route. Ask OpenAI to confirm its "authentication" sentence means plan sign-in only                                    |
| Codex plan, Ditto's hosted web app                       | On the plain wording, **not permitted**. The text does not clearly cover a new open-source app either                              |
| Claude plan, unmodified `claude`, driven by Ditto        | **Unresolved.** The two Anthropic pages point in different directions                                                              |
| Host's key paying for Claude Code in Cloud               | **Not permitted** on the plain wording. The Agent SDK page is looser about customer products, so ask before using the SDK this way |
| User's Claude key passing through Ditto's Cloud proxy    | **Unresolved.** It could count as "intermediate". Leave it out until answered                                                      |

T3 Code doing something similar is not permission for Ditto. **Send each vendor one question:** may a hosted web app control a CLI on the user's own PC that runs your unmodified agent under that user's own login, and does the answer change if Ditto is paid or open source? Also ask Anthropic whether a host may pay for Agent SDK use, and whether passing on a user's own key counts as "intermediate". Keep each plan switched off until that vendor says yes.

## Cost per user per month

| User                                | Models | E2B compute | **Host pays** | If the user brings a key   |
| ----------------------------------- | ------ | ----------- | ------------- | -------------------------- |
| Light chat, cheap model             | $1.05  | $4.97       | **$6.02**     | $4.97                      |
| Light chat, strong model            | $17.66 | $4.97       | **$22.63**    | $4.97                      |
| Heavy, cheap chat and strong coding | $58.28 | $29.81      | **$88.09**    | $29.81                     |
| Heavy, on a 4 vCPU / 8 GiB VM       | $58.28 | $59.62      | **$117.90**   | $59.62                     |
| Local                               | $0     | $0          | **About $0**  | The user pays their vendor |

**Assumptions, not measurements [I]:**

- **Light:** 300 turns of 4 calls at 30k context, 90% cached, 0.45M output tokens, 30 VM hours.
- **Heavy:** light plus 40 coding tasks of 60 calls at 80k context, 95% cached, 1.2M output tokens, 180 VM hours in total.
- **Prices:** [gpt-6-luna at $0.10/$0.50 and gpt-6.2-sol at $2/$10](https://developers.openai.com/api/docs/pricing) per million input/output tokens, with cache rates. OpenRouter charges the [list price plus 5.5% on credit purchases](https://openrouter.ai/pricing) [D].
- **Not included:** the server, database, web search, and E2B Pro at [$150 a month](https://e2b.dev/pricing).

**What it means:** a flat unlimited plan loses money on heavy coders, and users with their own key still cost you compute.

## Recommended stack

| Part                 | Pick                                                                          |
| -------------------- | ----------------------------------------------------------------------------- |
| Language             | TypeScript throughout, Node 22 or later                                       |
| Web and API          | React front end and one long-running Node server in one Docker image          |
| Data                 | Postgres for records, queue, schedules and search                             |
| Live updates         | Server-sent events to browsers, WebSocket to runners                          |
| Sign-in              | Better Auth, with device authorization for the CLI                            |
| Agents               | `codex app-server`, Claude Agent SDK; OpenCode only if the trial calls for it |
| Computer and browser | E2B, Chromium, agent-browser                                                  |
| Plugins              | Official MCP TypeScript SDK                                                   |
| CLI                  | npm package, `npx`-friendly                                                   |

A self-hoster needs the Docker image, Postgres, a model key, an E2B key or an Embed machine, and their own GitHub and Google apps.

**What to borrow:**

| Project                  | Take                                                        | Licence limit                                                                                                                                                                                                        |
| ------------------------ | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T3 Code**              | Finding binaries, sign-in checks, Codex and Claude adapters | MIT; keep the notice                                                                                                                                                                                                 |
| **OpenMausBot**          | Task records, resume IDs, waking the parent                 | [Apache 2.0 except `enterprise/`](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/LICENSING.md); no name or mascot                                                          |
| **CopilotKit OpenBot**   | Container image, Postgres queue, screen streaming           | MIT. Server source is public only up to [commit 6d1919a3](https://github.com/CopilotKit/OpenBot/tree/6d1919a3b53a0730894258f197f3beb4e8db4f2f)                                                                       |
| **openbot-hub, DuskBot** | Ideas only                                                  | [Noncommercial](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/LICENSE) [licences](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/LICENSE) |

**Left out of v1:** a second AI reviewing actions, bot-to-bot chat, teams, a Plugin marketplace, webhooks, embeddings, end-to-end encryption, tunnels, a workflow engine, a custom agent loop, moving bots between modes, and a VM per thread.

## Main risks

| Risk                                                                                                                                | Response                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| A vendor says no to plans                                                                                                           | Local still works with API keys. The product must be worth using that way |
| Google rejects or delays Gmail                                                                                                      | Ship GitHub and Calendar first; keep Gmail to a small group               |
| One build takes down all of a user's bots                                                                                           | One writer, memory limits, then separate VMs                              |
| Prompt injection                                                                                                                    | Keys off the VM, Plugin approvals on the server, clear Local warning      |
| Runaway spending                                                                                                                    | Invite-only, user and deployment caps checked before each call            |
| Work stops quietly, as [one heavy dots user described](https://every.to/vibe-check/vibe-check-dots-always-on-agents-in-chatgpt) [R] | Every run ends as done, failed, stopped or waiting, and says so           |
| Vendor updates break an adapter                                                                                                     | Pin versions in Cloud; check versions in Local; small contract tests      |

## Build plan

**Phase 0: spikes. Each one passes or fails.**

| Spike                     | Passes if                                                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1. One runner, two places | The same build runs a Codex chat in E2B and on a Mac or Linux PC: stream, stop, approve, reconnect with no lost or duplicate events |
| 2. Model proxy            | Chat, compaction and MCP all work through Ditto's proxy with direct provider hosts blocked                                          |
| 3. Harness trial          | The 15-task trial above                                                                                                             |
| 4. VM life                | 50 pause and resume cycles without losing files or the session; one writer, Chromium and tests fit in 4 GiB                         |
| 5. Google MCP             | Search, read and draft work from Ditto's gateway with a personal-mode project, without unsupported confirmation steps               |
| 6. Local tools            | `gh`, `git commit` and headless Chrome work through approvals on macOS and Linux                                                    |

Send the vendor questions at the same time.

**Then build in this order:**

1. **Core:** sign-in, bots, main thread, runner protocol, Local with Codex and an API key.
2. **Cloud:** VM per user, model proxy, caps, own keys.
3. **GitHub and approvals:** the Plugin gateway, cards, notifications.
4. **Task threads:** worktrees, one writer, results to the parent.
5. **Claude Code in Local, browser with live view, schedules.**
6. **Calendar, then Gmail.**
7. **Only on evidence:** a VM per writer, OpenCode, Sprites, more Plugins.

Local comes first because it needs no VM, metering or host key, yet proves the shared runner.

## Decisions only you can make

1. **Will Ditto be paid, open source, or both?** The vendor questions depend on it.
2. **Is Cloud with only OpenAI models acceptable at launch?** I recommend yes.
3. **Will users with their own key still pay for compute?** I recommend yes, or a small VM-hour allowance.
4. **Will you fund Gmail verification every year?** If not, offer Gmail only to self-hosters and a small test group.
5. **Is it acceptable that Local chats are stored on your server?** The simple relay depends on it.
6. **If a vendor refuses plan use, is Local with API keys still worth shipping?** Decide before phase 1, because it changes how much of the plan comes first.
