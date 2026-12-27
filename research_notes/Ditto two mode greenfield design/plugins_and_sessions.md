# Plugins, long-running bot sessions, child threads and proactive work

## Which plugin connection layer should v1 use: build or buy?

### Takeaway

Build a small Ditto-owned plugin gateway (one remote MCP endpoint) with three direct plugins: GitHub, Google Calendar and Gmail. Register Ditto's own OAuth clients. Add a broker later, only when the catalogue needs breadth. (Recommendation, inferred from the findings below. All sources read 2026-12-27.)

### Cited Findings

**Prices and features**

| Option              | Price                                                                                                                                                                                                                                                                                                                                                                  | Custody, branding, triggers, MCP                                                                                                                                                                                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Composio            | Developer platform, per its own comparison post: 100,000 tool calls and 50,000 triggers/month free; Pro $29/month including $29 credit, then $0.0003/call ([Composio vs Nango](https://composio.dev/content/composio-vs-nango)). Separate "For You" plan: 10k calls/month free, $18/seat Standard marked coming soon ([pricing](https://composio.dev/pricing/for-you)) | Managed shared OAuth apps have their own per-organisation rate limits ([docs](https://docs.composio.dev/reference/rate-limits))                                                                                                                                                                                  |
| Pipedream Connect   | Development only and up to 10 external users free; Startup $150/month, or $99/month billed annually, with 100 external users, then $2/user/month; 10,000 credits, then $0.012 each ([pricing](https://pipedream.com/docs/pricing))                                                                                                                                     | 3,000+ apps, MCP server, triggers, proxy, its approved OAuth clients or yours ([overview](https://pipedream.com/docs/connect))                                                                                                                                                                                   |
| Nango               | Free tier; pay-as-you-go $50/month with $50 credit; Enterprise custom, including self-host ([pricing](https://nango.dev/pricing))                                                                                                                                                                                                                                      | 1,800+ APIs, webhooks, Nango-managed or own apps, custom branding ([pricing](https://nango.dev/pricing))                                                                                                                                                                                                         |
| Arcade              | 2,000 calls/month free; Team $25/month plus $0.01/call; Enterprise custom ([pricing](https://www.arcade.dev/pricing/))                                                                                                                                                                                                                                                 | Cloud, self-managed or on-premises ([pricing](https://www.arcade.dev/pricing/))                                                                                                                                                                                                                                  |
| Merge Agent Handler | 2,000 credits/month free; Pro $300/month, with extra charges beyond 25k tool calls ([pricing](https://www.merge.dev/pricing/agent-handler))                                                                                                                                                                                                                            | Enterprise on-premises option ([pricing](https://www.merge.dev/pricing/agent-handler))                                                                                                                                                                                                                           |
| Paragon             | Custom quote, billed annually, tiered by monthly agent actions; search excerpt only ([pricing](https://www.useparagon.com/pricing-new))                                                                                                                                                                                                                                | See Gaps                                                                                                                                                                                                                                                                                                         |
| Vercel Connect      | Hobby 500 token requests and 1,000 triggers/month; Pro $3 per 1,000 token requests and $0.95 per 1,000 triggers, page dated 2026-10-14 ([pricing](https://vercel.com/docs/connect/pricing))                                                                                                                                                                            | Short-lived user tokens returned to your code, signed trigger forwarding, branding; Google needs your own custom OAuth client ([docs](https://vercel.com/docs/connect))                                                                                                                                          |
| Executor            | Free cloud tier; Team $15 per active member/month ([pricing](https://executor.sh/pricing))                                                                                                                                                                                                                                                                             | Can be self-hosted on Docker or Cloudflare ([docs](https://executor.sh/docs/run/self-host))                                                                                                                                                                                                                      |
| WorkOS Pipes        | See Gaps                                                                                                                                                                                                                                                                                                                                                               | Stores and refreshes credentials; own OAuth credentials and custom redirect domain ([docs](https://workos.com/docs/pipes)). Relay injects provider credentials so the agent never holds them, and returns 402 with an authorisation URL when no connection exists ([Relay](https://workos.com/docs/pipes/relay)) |

**Security history**

- Composio disclosed a breach on 2026-05-21. Material reports about 5,241 API keys, 5,001 GitHub OAuth tokens and 12 Gmail tokens exposed, starting from an employee's compromised Gmail OAuth token ([Material](https://material.security/resources/the-composio-breach-one-token-10242-doors)).
- Composio revoked OAuth tokens across about 100 toolkits, asked customers to have users rotate credentials, and now redacts tokens in its API by default ([Composio](https://composio.dev/blog/composio-may-2026-security-incident)).
- One analysis puts the exposure at 0.3% of active connections and blames internal automation with standing authority ([P0](https://p0.dev/blog/the-composio-breach-lets-stop-blaming-the-agents/)). Another describes malicious tool definitions reaching a sandbox with open egress ([Scalekit](https://www.scalekit.com/blog/composio-breach-agent-security)).

### Inferences

- Three providers are few enough to own. Doing so keeps consent under Ditto's brand, keeps grants portable, and avoids a second company holding user tokens.
- The cost is that Ditto becomes the token custodian. Encrypt tokens with a separately held key, never return one from an API, and keep decryption inside the gateway.
- If breadth becomes urgent, shortlist WorkOS Relay (credential injection), Nango (self-host route) and Pipedream (catalogue plus triggers). Use Ditto's own OAuth clients wherever possible.
- Let users add a custom remote MCP server for the long tail, off by default for every bot.
- Executor's per-member pricing suits teams better than a consumer product's end users.

### Gaps

- No WorkOS Pipes price was found on its [pricing page](https://workos.com/pricing). No numeric Paragon price or Paragon feature detail was confirmed.
- Composio's developer prices come from its own comparison post, not its platform pricing page.
- Vendor security claims were not independently checked. The absence of an incident for other vendors here is not evidence that none occurred.

## What do Google's 2026–27 rules require for Gmail and Calendar?

### Takeaway

From 1 February 2027, an AI agent must reach Workspace data through a Google MCP server, not the REST API. Calendar can ship first because its scopes are sensitive rather than restricted. Public Gmail reading needs restricted-scope verification and an annual security assessment, so start that early.

### Cited Findings

**The agent rule**

- The Workspace AI Tools Addendum was published 2026-11-24 and revised 2026-12-21. Tools driven by an AI agent or model, or that systematically retrieve user data for one, must use a Google MCP. There is an exception for admin-certified internal use ([Addendum](https://workspace.google.com/terms/ai-tools/)).
- It also bans training or fine-tuning on the data, retention after disconnect, and keeping "Google Technical Information" (such as embeddings and memory indexes) beyond 30 days. The definition says that category does not include user data ([Addendum](https://workspace.google.com/terms/ai-tools/)).
- The rule takes effect 2027-02-01 and billing/quota enforcement 2027-04-01. The Standard Tier is free at 5,000 MCP requests/day/project/product with no increases; the Scaled Tier bills from the first request ([usage tiers](https://developers.google.com/workspace/guides/quota-usage-tiers)). Google says technical enforcement begins 2027-02-01 ([announcement](https://workspaceupdates.googleblog.com/2026/11/mcp-servers-cli-standardized-usage-tiers-now-available.html)).
- Prices per 1,000 requests range from $0.10 to $0.50; Calendar is $0.25 ([pricing guide](https://developers.google.com/workspace/guides/quota-pricing)). A vendor's worked example gives about $0.038/user/day and about 69 such users before the free cap for the whole project. It counts `search_threads` as 10 requests ([Truto, 2026-12-24](https://truto.one/blog/google-workspace-ai-tools-addendum-ai-agents-gmail-drive-calendar/)).
- The OAuth client must be marked as used for an AI-powered agent, with a separate client for non-agent features. Marking it does not skip verification ([Google](https://support.google.com/cloud/answer/15549257#agentic-client)).

**Gmail MCP**

- The endpoint is `https://gmailmcp.googleapis.com/mcp/v1`. Sensitive actions such as sending ask for approval through MCP form elicitation. A `/mcp/v1self` fallback serves hosts without elicitation and exposes only the tools that work without it. Google warns about indirect prompt injection ([guide](https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server)).
- Tools cover search, read, draft, send, reply, forward, labels and trash ([reference](https://developers.google.com/workspace/gmail/api/reference/mcp)).

**Scopes, verification and testing**

- `gmail.send` is sensitive and `gmail.readonly` is restricted ([Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)). Google uses reading Calendar events as its example of a sensitive scope ([verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)).
- Testing mode allows at most 100 test users, and their authorisations expire after 7 days. An unverified production app requesting sensitive or restricted scopes shows a warning and has a 100-user cap ([audience rules](https://support.google.com/cloud/answer/15549945)).
- Restricted scopes need an annual assessment at a level Google sets ([Google](https://support.google.com/cloud/answer/13465431)).
- Secondary estimates dated 2026-12-13: TAC Security AL1 $675–855 and AL2 $5,400; Eydle AL1 $1,000–3,000 and AL2 $3,000–9,000. Restricted verification takes about 6 weeks including assessment, and sensitive about 10 business days ([Stingrai](https://www.stingrai.io/blog/google-casa-assessment-2026)).
- Limited Use permits transfers for user-facing features with consent. It bars advertising, general AI model training and most human reading. Approved Gmail uses include productivity features such as generative summaries ([policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy)).

**A vendor's verified app**

- Truto says customers can use its own CASA Tier 2 app, but quota, billing and the agent marking then sit with that app's project, and quota is shared across customers ([Truto](https://truto.one/blog/google-workspace-ai-tools-addendum-ai-agents-gmail-drive-calendar/)).

### Inferences

- Release order: GitHub, then Calendar, then Gmail for a capped group while verification runs. Budget roughly $700–9,000 a year for the assessment, plus the internal work.
- A vendor's app can shift the assessment to the vendor. It does not remove the MCP rule, and it adds shared quota and token custody.
- Sending mail content to a model for the user's own request appears compatible with Limited Use if consent is clear and the provider does not train on it. Local mode needs care, because the user's own Codex or Claude account settings control training there. Get a policy or legal review before launch.
- Do not write raw Gmail content into long-term bot memory. Tag derived notes with their source, expire indexes within 30 days, and delete on disconnect.
- Meter Google calls per user from day one. The free cap is per project, not per user.

### Gaps

- **New-mail triggers are unresolved.** Google documents Gmail [`watch` with Pub/Sub](https://developers.google.com/workspace/gmail/api/guides/push), and one vendor says Gmail MCP has no watch or push ([Corsair](https://corsair.dev/blog/gmail-mcp)). Whether a non-AI REST watcher may wake an agent after February 2027 is an open question on [Google's issue tracker](https://issuetracker.google.com/issues/597562239); no answer was seen. The conservative v1 is scheduled MCP search.
- Whether each broker will comply by 2027-02-01 was not confirmed.
- Restricted status was confirmed for `gmail.readonly` only. Check `gmail.compose` and `gmail.modify` on the scopes page before choosing scopes.

## How should GitHub work, including `git` and `gh` in the cloud container?

### Takeaway

Use a GitHub App. In cloud mode, keep the real installation token in a proxy outside the container. In local mode, use the user's existing `git` and `gh`.

### Cited Findings

- GitHub Apps offer fine-grained permissions and repository selection, while OAuth apps use broad scopes ([best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)).
- Installation tokens expire after one hour and can be narrowed to repositories and permissions ([GitHub](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)). User tokens last 8 hours with 6-month refresh tokens ([GitHub](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)).
- GitHub hosts an MCP server at `https://api.githubcopilot.com/mcp/`, with per-toolset URLs, read-only variants and a lockdown header ([remote server docs](https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md)).
- In Claude Code on the web, `git` inside the sandbox holds only a scoped credential. An outside proxy checks the operation, such as pushing only to the configured branch, then attaches the real token ([Anthropic](https://www.anthropic.com/engineering/claude-code-sandboxing)).
- NVIDIA OpenShell gives the sandbox opaque placeholders that resolve only for allowed endpoints ([docs](https://docs.nvidia.com/openshell/latest/tutorials/github-sandbox)).

### Inferences

- Cloud: route `github.com` and `api.github.com` through the egress proxy. Give `gh` a placeholder `GH_TOKEN`; the proxy swaps in a one-hour token limited to that bot's granted repositories.
- Simpler fallback: a git credential helper that asks the gateway for a one-hour, repository-scoped token. The container can then see a token, but only a short-lived one.
- "How many open issues are in repo X?" can use `gh` in either mode, or the GitHub plugin when no shell is needed.
- Default to working branches and pull requests. Require approval for merge, force-push, release and deletion.

### Gaps

- Whether GitHub's remote MCP server accepts installation tokens was not confirmed. Test it, or call the GitHub API from the gateway.
- The placeholder-token route for `gh` was not tested.

## How can one plugin gateway serve both modes safely?

### Takeaway

Expose one remote MCP endpoint, scoped to the calling bot by a short-lived token. Enforce access, approvals and audit in the gateway, because prompts and harness settings are not a reliable boundary.

### Cited Findings

**Harness support**

- Codex supports HTTP MCP servers, a bearer token from an environment variable, tool allow and deny lists, and per-tool approval modes. MCP elicitations are auto-rejected if that approval category is off ([config reference](https://learn.chatgpt.com/docs/config-file/config-reference), [MCP](https://learn.chatgpt.com/docs/extend/mcp)).
- Claude Code supports HTTP MCP servers. Its `headersHelper` runs on each connection and again after a 401 or 403, which suits short-lived tokens. It also shows form elicitations ([MCP docs](https://code.claude.com/docs/en/mcp)).
- Claude Code signed in with a claude.ai account automatically loads the connectors added there ([MCP docs](https://code.claude.com/docs/en/mcp#use-mcp-servers-from-claude-ai)).

**How other products control access**

- Grok Bot calls connectors from vendor servers, and their OAuth tokens never reach the bot's computer ([security](https://docs.grok.com/grok-bot/security)). Policies can allow all tools, read-only tools or specific tools. A connector a member adds is available to all of that member's bots ([connector policy](https://docs.grok.com/grok-bot/security/network-and-connectivity#connector-policy)).
- By default Grok's computer allowlist does not cover connectors, because they do not use its network ([network](https://docs.grok.com/grok-bot/security/network-and-connectivity#connectors-and-the-allowlist)).
- Grok uses a second model to review risky actions. Its natural-language rules guide behaviour and are not hard blocks ([approvals](https://docs.grok.com/grok-bot/security/approvals-and-auto-review)).
- OpenAI dots reviews each action, then proceeds, asks or hands off. Rules are instructions, not guarantees ([controls](https://learn.chatgpt.com/docs/dots/controls)). Its proactive research uses read-only tools ([tasks](https://learn.chatgpt.com/docs/dots/tasks-and-memory)).
- Claude Duet says it treats what it reads as information, that no prompt-injection defence is perfect, and that approvals are one safeguard. It may save a draft or add a guest-free event without asking ([help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- Meta's Rule of Two (2025-10-31) advises an agent to combine at most two of three properties in a session: untrusted input, sensitive access, and external communication or state change. Human approval applies if all three are needed ([Meta](https://ai.meta.com/blog/practical-ai-agent-security/), [Willison](https://simonwillison.net/2025/Nov/2/new-prompt-injection-papers/); search summary only).

**Package format**

- Agent Plugins 1.0.0 (2026-08-06) defines `plugin.json`, `skills/` and `mcp.json`. Hooks, commands and agents stay client-specific. Codex, Cursor, Copilot, Kiro and VS Code supported it at launch ([Vercel](https://vercel.com/blog/introducing-agent-plugins)).
- Claude Code documents its own `.claude-plugin/plugin.json` format ([reference](https://code.claude.com/docs/en/plugins-reference)).

### Inferences

**Recommended gateway**

- One endpoint. A token identifies user, bot, run and expiry, and lasts for one run or an hour, whichever is shorter.
- `tools/list` returns only granted tools. Every `tools/call` rechecks the grant, because hiding a tool is not access control.
- A grant is bot × connection × resources × policy, set to `off`, `read`, `ask for writes` or `allow chosen writes`. New bots start with no grants.
- Claude Code refreshes its token through `headersHelper`. For Codex, use a token issued for the run, or a small local proxy in the Ditto CLI that refreshes it.
- The audit row holds user, bot, thread, run, tool, resource, argument hash, decision, result and time. Do not log message bodies.

**Default policy**

| Action                                                           | Default                                  |
| ---------------------------------------------------------------- | ---------------------------------------- |
| Read or search a granted resource                                | Allow                                    |
| Create a draft, or a private event with no guests                | Allow                                    |
| Send mail, invite guests, comment publicly, merge, delete, share | Ask                                      |
| Any write in an unattended run                                   | Ask, unless the user saved a narrow rule |

- Injection defences: mark tool results as untrusted, let children hold fewer grants than the parent, limit cloud egress, and bind each approval to exact arguments.
- Google may ask its own confirmation for sending. Have the gateway relay that one prompt into Ditto's approval card, so the user does not see two.
- **Local-mode limits.** Harness permission modes govern shell commands and the gateway governs plugins. A local shell can use the user's `gh` login directly, so gateway grants do not restrict it. Claude Code may also load the user's claude.ai connectors outside Ditto's grants and audit. Decide explicitly whether to disable or display these.
- Use Agent Plugins 1.0 as the package shape and generate the Claude Code manifest from it. Keep OAuth setup, triggers and default policy in a Ditto manifest.

### Gaps

- The Codex token-refresh approach and elicitation relay were not tested against the current SDKs.
- How to switch off inherited claude.ai connectors in a Ditto-started session was not checked.

## How should one bot conversation last for months?

### Takeaway

Show one permanent conversation, but do not depend on one harness session. Keep Ditto's transcript as the source of truth, rotate the Codex or Claude session underneath, and carry forward pinned rules, small memory and a structured checkpoint.

### Cited Findings

**Products**

- Claude Duet keeps one main thread plus optional topic channels that share memory, and can search past chats. It posts to the main thread when a task finishes or needs a decision ([help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- Each Grok Bot keeps preferences, rules and a dated work log. A few user facts are shared by all bots ([how it works](https://docs.grok.com/grok-bot/how-grok-bot-works)). Its interface is organised around bots, not chats ([design post](https://x.ai/news/designing-grok-bot)).
- OpenAI dots combines conversation context, ChatGPT memory and its own notes, and can search past conversations. Notes are not a full transcript ([docs](https://learn.chatgpt.com/docs/dots/tasks-and-memory)).
- OpenClaw keeps the full transcript and compacts at 85% of the window into a checkpoint of about 6,000 tokens: goal, pending asks, decisions, constraints and exact identifiers. It keeps the last 20,000 tokens verbatim, saves memory first, and offers session search ([compaction](https://docs.openclaw.ai/concepts/compaction)).
- Hermes caps memory at 2,200 characters and the user profile at 1,375, returns an error when full so the agent consolidates, scans entries for injection, and searches old sessions with SQLite full-text search ([docs](https://hermesagent.com/docs/user-guide/features/memory)).
- Letta uses memory blocks in context, a searchable archive and searchable history. One agent can have many conversations, and compacted messages stay retrievable ([Letta](https://docs.letta.com/guides/agents/memory); search summary only).

**Failure evidence**

- In a NeurIPS 2026 workshop study of 1,175 trajectories, adherence to requirements stated only in early messages fell from 82%/87% to 22%/32% after compaction. Requirements restated later held at 89–100%. Task success fell 24.7–33.6 points ([paper](https://neurips.cc/virtual/2026/176245)).
- Another 2026 paper found summary length and content unstable at longer contexts ([arXiv 2605.23296](https://arxiv.org/html/2605.23296v1)).

### Inferences

**Context for each native session**

1. Bot instructions and standing rules, inserted verbatim every time and never only summarised.
2. A small user profile and bot memory of about 1,000–1,500 tokens.
3. The current checkpoint: goals, open tasks, pending approvals, decisions and exact identifiers.
4. Recent messages verbatim, plus a transcript search tool.

- Rotate at a natural break after a size threshold, a long idle period, a harness or model change, or a failed resume. Do not rotate mid-run.
- Store rules the user states ("never email clients on Friday") as editable rows, not loose memory. This directly targets the failure in the NeurIPS study.
- Start with SQLite or Postgres full-text search. Add embeddings only if measured recall is poor; this also avoids most of Google's 30-day index issue.
- Let the user view, edit and delete memory. Store the source message with each entry.

### Gaps

- Claude Duet's and Grok Bot's internal compaction or rotation methods are not public in the pages read.
- Rotation thresholds and the memory budget are design estimates; no benchmark was run.

## How should the parent run child threads?

### Takeaway

The parent stays free to chat and delegates long work to isolated, one-level child threads. Children return a short result and artifacts through an event; they do not share the parent's full history.

### Cited Findings

**When parallel agents help**

- Cognition (2026-04-22) reports the best results when writes stay single-threaded and extra agents contribute intelligence. A clean-context reviewer found about two bugs per pull request. Managers often over-prescribed or wrongly assumed shared state ([Cognition](https://cognition.com/blog/multi-agents-working)).
- Its Managed Devins each get their own VM, and a coordinator can message, sleep or stop them ([Cognition](https://cognition.com/blog/devin-can-now-manage-devins)).
- Anthropic says each subagent needs an objective, output format, tool and source guidance, and clear boundaries. Its multi-agent system used about 15 times the tokens of a chat, on internal data ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system); search summary only).

**Mechanics**

- OpenClaw's spawn returns a run ID immediately. The child starts without chat history. Completion is pushed once, waits if the parent is busy, and does not carry the original person's permissions ([announce](https://docs.openclaw.ai/tools/subagents/announce)).
- OpenClaw defaults to 5 children per agent, 8 concurrent and depth 5, with cascading stop ([nesting](https://docs.openclaw.ai/tools/subagents/nesting)). After a crash it does not resume the child; it tells the parent that execution is unknown ([operations](https://docs.openclaw.ai/tools/subagents/operations)).
- Codex children inherit the parent's sandbox and approval settings. A non-interactive run that needs a new approval fails and reports to the parent ([subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)).
- Dots lets the user keep talking while background agents work, or open and steer separate threads. Pausing is distinct from stopping delegated work or cancelling schedules ([docs](https://learn.chatgpt.com/docs/dots/tasks-and-memory)).

### Inferences

**Tool contract**

| Tool                         | Behaviour                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `thread_spawn`               | Takes title, brief, workspace, grants and budget; returns `thread_id` at once |
| `thread_message`             | Adds guidance to a running or idle child                                      |
| `thread_list`, `thread_read` | Return state, latest summary and artifacts                                    |
| `thread_stop`                | Stops the child and any run beneath it                                        |

- Brief template: goal, relevant context and exact links, constraints and user rules, deliverable, what not to touch, how to verify, and budget.
- Result template: status, summary, evidence or tests, artifacts such as a pull request, open questions, and usage.
- Completion is an event in the parent's queue. If the parent is idle it starts a run; if busy, the event joins the next turn. Batch several completions.
- V1 limits: depth 1, 3 running children per bot, a per-user cap, and time and token budgets. Queue the excess visibly.
- One writer per branch or worktree. Parallel children should research, test or review, or edit separate repositories.
- Use Ditto threads for work the user should see and steer. Leave Codex or Claude Code's native subagents as an internal detail of one run.
- Show child cards inline in the main conversation (working, needs input, done, failed, stopped), each opening a full transcript with a composer.
- On restart, resume the native session if possible. Otherwise mark the run `interrupted`, inspect the workspace, and ask before repeating an external write.

### Gaps

- The best concurrency limit for a Ditto container is unknown; 3 is a conservative estimate that needs a load test.
- Anthropic's post was not opened in full.

## How should bots work proactively without noise or waste?

### Takeaway

Use explicit schedules and event triggers. Offer an optional check-in that is off by default, not a constant heartbeat.

### Cited Findings

- OpenClaw replaced its heartbeat with ordinary automation jobs. Its proactive check is off by default. When enabled it runs every 30 minutes, with active hours, an idle-only option, a skip when there is nothing noted, and a no-reply result that sends nothing ([docs](https://docs.openclaw.ai/gateway/heartbeat)).
- Claude Duet sends a morning brief and checks connected apps every few hours. Proactive work counts toward the weekly limit, and briefs and check-ins pause when a usage limit is reached. One control pauses all scheduled work ([help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- Dots schedules capture time zone, end date, what merits a notification and where to deliver it. Event monitoring is an explicit opt-in ([docs](https://learn.chatgpt.com/docs/dots/tasks-and-memory)).
- Grok routines trigger on a schedule, Slack, GitHub, Linear, webhook or email ([design post](https://x.ai/news/designing-grok-bot)).
- MCP has an official Events extension for subscriptions and webhooks. Its proposal, SEP-3415, is Final and the extension is in Beta ([MCP](https://modelcontextprotocol.io/extensions/events/overview)).

### Inferences

- V1 triggers: cron with a time zone, one-off reminders, and GitHub App webhooks. Poll Calendar and Gmail through Google MCP on a schedule. Treat MCP Events as a later adapter while it is in Beta.
- Run a cheap code check first and start a model only if something changed. For scale, a 30-minute heartbeat is 48 runs per bot per day, or 1,440 in a 30-day month.
- Every trigger has quiet hours, a daily run cap, a cooldown, a notify rule and an end date. Save a cursor and a unique event key so retries do not repeat work.
- A run may finish with "nothing to report". Record it in activity without a chat message or push.
- Default a missed local schedule to one catch-up run, with "skip" as an option. Never replay every missed run.
- Start proactive runs read-only and turn any proposed write into an approval.

### Gaps

- Model cost per check was not measured; it depends on the model, cache and context size.

## What data model and protocol can both modes share?

### Takeaway

Make cloud containers and local computers two kinds of the same `runtime`. The server owns product state; the runtime runs a harness and streams ordered events.

### Cited Findings

- This model is a recommendation, not a published standard. OpenClaw offers precedent for immediate spawn acknowledgement, pushed completion and explicit unknown state after a crash ([announce](https://docs.openclaw.ai/tools/subagents/announce), [operations](https://docs.openclaw.ai/tools/subagents/operations)).

### Inferences

**Tables**

| Table         | Key fields                                                                            |
| ------------- | ------------------------------------------------------------------------------------- |
| `users`       | id, time_zone, quiet_hours                                                            |
| `runtimes`    | id, user_id, kind (`cloud`/`local`), status, last_seen_at, available_harnesses        |
| `bots`        | id, user_id, runtime_id, harness, instructions, main_thread_id                        |
| `threads`     | id, bot_id, parent_id, title, status, brief, workspace, native_session_id, checkpoint |
| `runs`        | id, thread_id, trigger, status, budget, usage, started_at, ended_at                   |
| `events`      | id, thread_id, run_id, seq, type, payload, created_at                                 |
| `approvals`   | id, run_id, tool, arguments, arguments_hash, status, expires_at, decided_at           |
| `memories`    | id, user_id, bot_id, kind (`rule`/`fact`/`log`), text, source_event_id, expires_at    |
| `connections` | id, user_id, plugin_id, account_label, scopes, encrypted_credentials, status          |
| `grants`      | bot_id, connection_id, resources, read_policy, write_policy                           |
| `schedules`   | id, bot_id, trigger, prompt, time_zone, cursor, next_run_at, notify_rule, enabled     |
| `tool_calls`  | id, run_id, connection_id, tool, decision, arguments_hash, outcome                    |

- `plugins` can start as a catalogue in code, not a table. A child is an ordinary thread with `parent_id`.

**Protocol**

- The runtime opens one outbound WebSocket. Local mode therefore needs no inbound port or public tunnel.
- Server to runtime: `run.start`, `run.steer`, `run.stop`, `approval.decide`.
- Runtime to server: `run.started`, `message.delta`, `message.completed`, `tool.started`, `tool.completed`, `approval.requested`, `run.completed`, `run.failed`.
- Commands carry an ID and are safe to receive twice. Events carry a per-thread sequence number. The runtime keeps unacknowledged events on disk and resends them after reconnecting.
- Persist completed messages and tool events; treat text deltas as disposable.
- One active run per thread. Extra messages steer it or wait in order. A lease prevents two runtimes from running the same thread.
- If the computer is offline, keep the message queued and say so. Do not silently move a local bot to the cloud, because its files and logins differ.

### Gaps

- Message formats need checking against the installed Codex and Claude Code SDK versions. Nothing here was prototyped.

## How should approvals work when the user is away?

### Takeaway

Save every approval as a durable record, pause only the affected thread, notify once, and expire it safely. An approval authorises one exact action, not a retry with different content.

### Cited Findings

- If the user cannot approve right away, Claude Duet finishes other parts of the task and brings the approval back later. Its card shows a recommendation with "Allow once", and users can set standing rules, though higher-risk actions still ask ([help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- Grok offers Allow once, Always allow and Deny. Deny stops retries until the user's next message, and Ask-first wins when rules conflict ([approvals](https://docs.grok.com/grok-bot/security/approvals-and-auto-review)).
- Codex rejects or fails approval requests that a non-interactive run cannot surface ([subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)).

### Inferences

- States: `pending`, `approved`, `denied`, `expired`, `used`. Store the decision before acting and allow each approval to be used once.
- The card shows account, recipient or resource, exact content, reason, requesting thread and expiry. Editing creates a new hash.
- Plugin action: return `approval_pending`, let the bot finish other work, end the run, and wake the thread after the decision. No process has to stay open overnight.
- Harness shell action: hold the live request briefly. If the process ends, resume the thread later and ask again, because the old native request may be invalid.
- Defaults: 24 hours for plugin actions, or before the event if sooner; 1 hour for shell commands. Expiry means no.
- Before executing, recheck the grant, connection and target state. Send one push, at most one reminder, and respect quiet hours.

### Gaps

- Expiry periods are product judgements. No vendor-documented expiry was found.
- Whether each harness can resume an old approval after a restart was not tested.
