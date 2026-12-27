# Cloud mode runtime: harness, computer, model access, state and cost

## 1. Which operator key should Cloud use, how is it metered, and what does a user cost?

### Takeaway

**Owner's intent:** whoever hosts Ditto supplies an **API key**, and usage draws from it by default. A user may instead bring their own key (BYOK). Others may self-host Ditto with their own operator key. Use **one OpenRouter key by default**, behind a small Ditto model proxy that meters each user and enforces caps. A heavy user costs about **$58/month in models** on the assumptions below; a light user costs **$1–18**.

### Cited Findings

All sources accessed 2026-12-27.

**Which key opens the most models**

| Operator key      | Models                                                | Fee                                                                                       | Per-user cap                                                                                                                          | Self-hosted?                             |
| ----------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| **OpenRouter**    | [800+ models, 100+ providers](https://openrouter.ai/) | [5.5% on card credits, $0.80 minimum; no inference markup](https://openrouter.ai/pricing) | [Limit per key, with daily, weekly or monthly reset; blocks over limit](https://openrouter.ai/blog/insights/governing-team-ai-spend/) | No, but any operator can open an account |
| Vercel AI Gateway | [400+](https://vercel.com/ai-gateway)                 | [No token markup](https://vercel.com/docs/ai-gateway/pricing)                             | [Budget per key; the crossing request can finish](https://vercel.com/docs/ai-gateway/authentication-and-byok/api-keys)                | No; works from any host                  |
| LiteLLM           | Operator adds each provider key                       | No gateway purchase fee when self-hosted                                                  | [Virtual keys and customer budgets](https://docs.litellm.ai/docs/proxy/virtual_keys)                                                  | Yes                                      |
| Direct OpenAI key | OpenAI only                                           | None                                                                                      | Ditto must do it                                                                                                                      | No                                       |

- OpenRouter's own pages disagree on model count: 800+ on the [home page](https://openrouter.ai/), 400+ in a [docs title](https://openrouter.ai/docs/guides/overview/models).
- OpenRouter documents working setups for [Codex](https://openrouter.ai/docs/cookbook/coding-agents/codex-cli) through its Responses API and for [Claude Code](https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration) through an Anthropic-compatible address. Vercel documents [Codex with non-OpenAI models](https://vercel.com/docs/ai-gateway/coding-agents/openai-codex).
- OpenRouter's Management API can [create, update and disable keys](https://openrouter.ai/blog/insights/governing-team-ai-spend/). An exhausted key or account returns [error 402](https://openrouter.ai/docs/api_reference/limits).
- **LiteLLM risk:** two malicious releases in 2026, in March and on October 21. The October one reached PyPI and official Docker images for about two hours. [Datadog](https://securitylabs.datadoghq.com/articles/litellm-compromised-pypi-docker/), [LiteLLM's notice](https://docs.litellm.ai/blog/security-incident-oct-21-2026)

**May an operator key serve end users?**

- **OpenRouter: yes for a product, no for raw resale.** Terms updated 2026-08-31 cover access by "your customers (to the extent you incorporate the Service into your own products and services)". They forbid use "for purposes of reselling API access to Models or otherwise developing a competing service". The operator must make customers follow each model's terms. [Terms](https://openrouter.ai/terms)
- **OpenAI: yes.** Customers may "integrate the Services into Customer Applications and to make Customer Applications available to End Users" (2.2). They may not resell account access (3.1) or transfer API keys with third parties (3.3g). [Services Agreement](https://openai.com/policies/services-agreement/)
- **Anthropic API: yes.** It may "power products and services Customer makes available to its own customers and end users"; resale and competing products need approval. [Commercial Terms](https://www.anthropic.com/legal/commercial-terms)
- **Claude Code is an exception.** When a product hosts Claude Code, "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf. Each end user must authenticate with their own" credential. [Claude Code legal page](https://code.claude.com/docs/en/legal-and-compliance)
- **Source conflict:** the Claude Agent SDK page allows using the SDK "to power products and services that you make available to your own customers and end users", yet the SDK runs the Claude Code binary. [Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)
- Consumer subscriptions are out of scope: the owner means an API key, and those plans may not be shared.

**Prices, $ per million tokens, read 2026-12-27**

| Model                               | Input | Short cache write | Cache read | Output | Source                                                                |
| ----------------------------------- | ----- | ----------------- | ---------- | ------ | --------------------------------------------------------------------- |
| **gpt-6-luna** (cheap pick)         | 0.10  | 0.125             | 0.01       | 0.50   | [OpenAI](https://developers.openai.com/api/docs/pricing)              |
| gpt-6.1-terra                       | 1     | 1.25              | 0.05       | 5      | [OpenAI](https://developers.openai.com/api/docs/pricing)              |
| **gpt-6.2-sol** (strong pick)       | 2     | 2.50              | 0.10       | 10     | [OpenAI](https://developers.openai.com/api/docs/pricing)              |
| gpt-6.3-astra, up to 272k           | 8     | 10                | 0.40       | 40     | [OpenAI](https://developers.openai.com/api/docs/pricing)              |
| Claude Haiku 5.5, up to 100k prompt | 0.10  | 0.125             | 0.01       | 0.50   | [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) |
| Claude Sonnet 5.6                   | 2     | 2.50              | 0.10       | 10     | [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) |
| Claude Opus 5.6                     | 4     | 5                 | 0.20       | 20     | [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) |

- OpenRouter lists Luna and Sol at the same [$0.10/$0.50 and $2/$10](https://openrouter.ai/discover) input/output prices.
- Haiku 5.5 costs five times as much above a 100k prompt. [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing)

### Inferences

**Recommended set-up**

- Operator settings: `MODEL_BASE_URL`, `MODEL_API_KEY`, default cheap and strong models. OpenRouter is the documented default; Vercel, LiteLLM or a direct provider with a compatible API fit the same settings.
- Do not bundle LiteLLM. Ditto needs only a thin streaming proxy plus a ledger; a second service holding every key adds risk. Operators can still point Ditto at their own LiteLLM.
- Ditto's Postgres ledger is the source of truth, so caps work with any provider. OpenRouter child keys per user are an optional second barrier.

**Metering and caps**

1. Identify user, bot and thread from the VM's short-lived token.
2. Reserve an estimated maximum cost in one database transaction; refuse if the balance is too low.
3. Forward with the operator's or user's key. Record tokens and actual cost.
4. Settle the difference. If the connection dies, reconcile later instead of assuming zero cost.

- Use daily and monthly caps per user, a cap per turn, and a whole-deployment cap. Limit parallel calls, since several can pass a check together.
- BYOK use is recorded for display but not charged to operator credit. A failed user key must **never silently fall back** to the operator's key.

**Monthly model cost (my arithmetic; assumptions, not measured use)**

- **Light:** 300 turns × 4 calls × 30k context = 36M input, 90% cached: 32.4M read + 3.6M write + 0.45M output.
- **Heavy:** light plus 40 coding tasks × 60 calls × 80k = 192M input, 95% cached: 182.4M read + 9.6M write + 1.2M output.
- Sol light = 32.4×0.10 + 3.6×2.50 + 0.45×10 = 3.24 + 9.00 + 4.50 = $16.74. Sol coding = 18.24 + 24.00 + 12.00 = $54.24.

| Model                     | Light     | Light, cache cold each turn | Heavy      | Heavy + 5.5% OpenRouter fee |
| ------------------------- | --------- | --------------------------- | ---------- | --------------------------- |
| gpt-6-luna or Haiku 5.5   | $1.00     | $1.62                       | $4.62      | $4.87                       |
| gpt-6.1-terra             | $8.37     | $14.85                      | $35.49     | $37.44                      |
| gpt-6.2-sol or Sonnet 5.6 | $16.74    | $29.70                      | $70.98     | $74.88                      |
| Opus 5.6                  | $33.48    | $59.40                      | $141.96    | $149.77                     |
| **Luna chat + Sol code**  | **$1.00** | $1.62                       | **$55.24** | **$58.28**                  |

- "Cache cold" means each turn rewrites its first 30k prefix, likely for occasional chat.
- Operators should sell a Ditto plan or credits, not tokens or keys. Flat unlimited pricing loses money on heavy coders.

### Gaps

- Vercel's terms for serving end users were not read. Bedrock and Vertex were not compared.
- Whether Claude or open-weight models work _well_ inside Codex is untested; the gateways document only that they connect.
- Not legal advice. Anthropic's Agent SDK and Claude Code pages still conflict.

## 2. How do operator and user keys stay out of the container's shell?

### Takeaway

Neither key ever enters the VM. The harness calls Ditto's model proxy with a short-lived, user-scoped token; the proxy adds the real key outside. A bot could misuse that token, but only within its own user's cap.

### Cited Findings

- Claude Agent SDK documents the same pattern through `ANTHROPIC_BASE_URL`: "The agent never sees the actual credentials". [secure deployment](https://code.claude.com/docs/en/agent-sdk/secure-deployment)
- Codex supports a custom `base_url` and a command that returns a bearer token, so tokens can be refreshed. It speaks only the `responses` protocol. [config reference](https://learn.chatgpt.com/docs/config-file/config-reference)
- A reported Codex bug can send remote compaction to api.openai.com unless top-level `openai_base_url` is also set. [codex #38930](https://github.com/openai/codex/issues/38930)
- Fly offers the same protection for other APIs: "The raw token never lands inside the Sprite where an agent can read it." [Fly Connectors](https://fly.io/connectors/)

### Inferences

- Store user keys encrypted per user with a deployment key held outside Postgres. Show only the last four characters; support replace and delete.
- Make the VM token expire within minutes, renewable by the runner, valid for one user and only for the model proxy.
- Test every harness release by blocking direct provider hosts and confirming that chat, compaction and subthreads all use the proxy.
- Gmail, Calendar and GitHub tokens follow the same rule: keep them outside and expose actions through MCP tools. This works on any provider, so self-hosters do not need Fly Connectors.
- For Claude BYOK, injecting the user's key could be read as "intermediating". Confirm with Anthropic before launch.

### Gaps

- Not tested end to end: Codex → Ditto proxy → OpenRouter with streaming, compaction and web search.

## 3. Which harness, and should Local and Cloud share one runner?

### Takeaway

Yes: one small Ditto runner in both places. For Cloud, start with **Codex app-server pointed at the Ditto proxy**, so one harness and one operator key can reach many models. Add Claude Agent SDK for users' own Claude keys.

### Cited Findings

| Option                | Models                                                                                                           | Fit                                                                                                             | Main catch                                                                                                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Codex app-server**  | OpenAI, or others through a [Responses provider](https://learn.chatgpt.com/docs/config-file/config-reference)    | [Open-source harness](https://github.com/openai/codex), also used in Local                                      | Reported MCP process leak above 9 GB ([#30408](https://github.com/openai/codex/issues/30408))                                                                                       |
| **Claude Agent SDK**  | Claude                                                                                                           | [Resume, fork, subagents, hooks, MCP](https://code.claude.com/docs/en/agent-sdk/hosting)                        | Operator-paid use unclear                                                                                                                                                           |
| **Pi** (fallback)     | [40+ providers, MIT, SDK and RPC](https://pi.dev/)                                                               | Neutral if other models perform poorly in Codex                                                                 | A third behaviour to support                                                                                                                                                        |
| OpenCode              | [Client/server, SDK, plugins](https://opencode.ai/docs/)                                                         | Alternative to Pi                                                                                               | As Pi                                                                                                                                                                               |
| AI SDK `HarnessAgent` | [Wraps Codex, Claude Code, Pi, OpenCode and more](https://ai-sdk.dev/docs/ai-sdk-harnesses/overview)             | Closest ready-made adapter                                                                                      | ["Harness packages are experimental"](https://ai-sdk.dev/providers/ai-sdk-harnesses); [breaking v2 on 2026-12-17](https://vercel.com/changelog/program-agent-harnesses-with-ai-sdk) |
| OpenAI Agents API     | [OpenAI only; public beta since 2026-09-10](https://openai.com/index/introducing-the-agents-api/)                | Hosted Codex harness, no extra harness fee                                                                      | Ties operators to one vendor                                                                                                                                                        |
| Claude Managed Agents | [Claude only; beta; $0.08 per running session-hour](https://platform.claude.com/docs/en/managed-agents/overview) | [Tools can run in your own sandboxes](https://platform.claude.com/docs/en/managed-agents/self-hosted-sandboxes) | Ties operators to one vendor                                                                                                                                                        |

### Inferences

- Treat the cloud VM as "a PC that Ditto owns". The runner dials out in both modes; only its starter and credential source differ.
- Commands: `start`, `resume`, `send`, `interrupt`, `answer approval`, `list models`. Events: text, tool call, approval, child thread, usage, finished.
- Do not write an agent loop or build on `HarnessAgent` while experimental.
- Let the harness handle short helpers. Heavy code work gets a separate Ditto thread with `parent_thread_id`, so it can be seen, stopped and resumed.
- Pin harness versions and run a small contract test for each adapter.

### Gaps

- OpenHands, Mastra, LangGraph deepagents and eve were not compared in depth.
- App-server protocol stability was not verified here.

## 4. Should the agent loop run inside or outside the computer?

### Takeaway

Start with the loop **inside** the user's VM so Local, Cloud and self-hosted installs work alike. Keep messages, events, schedules, credentials and billing **outside**. This accepts some reliability risk; larger vendors have moved the loop out.

### Cited Findings

- Anthropic separates them: the session is "the append-only log of everything that happened", and tokens must be "never reachable from the sandbox". Creating containers only when needed cut time to first token by about 60% at p50 and over 90% at p95. [Anthropic engineering](https://www.anthropic.com/engineering/managed-agents)
- OpenAI: "losing a sandbox container does not mean losing the run." [Agents SDK post](https://openai.com/index/the-next-evolution-of-the-agents-sdk/)
- **Evidence against the simple design:** Cursor's first version, where worker nodes looped agents to completion, "often operated at one 9 of reliability". Moving the loop to Temporal "took us past two 9s". [Cursor, 2026-06-02](https://cursor.com/blog/cloud-agent-lessons)
- Claude's SDK mirrors transcripts on a best-effort basis and does not cover files. [hosting](https://code.claude.com/docs/en/agent-sdk/hosting)

### Inferences

| Question             | Inside VM (start here)            | Outside VM            |
| -------------------- | --------------------------------- | --------------------- |
| Same as Local        | Yes                               | No                    |
| Third party can host | One runner, fewer services        | More services         |
| VM crash             | Turn interrupted, session resumed | Loop survives         |
| Secrets              | Proxy needed                      | Naturally outside     |
| Chat while asleep    | Message saved, VM wakes           | Can answer without VM |

- Turn: save message → wake VM → runner claims turn → stream numbered events → save result → allow sleep.
- After a crash, mark the turn `interrupted` and resume. Never blindly replay tools: an email could be sent twice.
- Move the loop out only if measured failures or wake delay justify it.

### Gaps

- Devin's separate "brain" has only a [secondary source](https://snowmanlabs.com/insights/cognition-devin-enterprise-implementation).
- No failure rate is available for this exact design.

## 5. Which per-user computer provider?

### Takeaway

Make **E2B the default** because the same API runs as a paid cloud or on the operator's own Linux machine. Make **Fly Sprites 2 the backup and cheaper hosted option**. For one large hosted service, Sprites could cut compute from about $30 to $12 per heavy user, but nobody can self-host it.

### Cited Findings

**E2B**

- E2B Embed runs "the whole E2B stack" on one machine: "Same SDK, same API as E2B Cloud. Open source, Apache-2.0." No account or licence key is needed. Installs exist for Docker Compose, Terraform and Kubernetes. [Embed README](https://github.com/e2b-dev/runtime/blob/main/embed/README.md)
- Embed needs Linux with KVM and recommends 12 GiB RAM and 20 GiB free disk. Running sandboxes reserve their full memory. [Compose requirements](https://github.com/e2b-dev/runtime/blob/main/embed/compose/README.md)
- Embed is one machine by design, has no TLS of its own, and sends a daily usage report that can be disabled. [Embed README](https://github.com/e2b-dev/runtime/blob/main/embed/README.md)
- Cloud: $0.0504/vCPU-hour and $0.0162/GiB-hour. Hobby is free with $100 credit, 10 concurrent and 1-hour sessions. Pro is $150/month, 100 concurrent and 24-hour sessions. [pricing](https://e2b.dev/pricing)
- Pause keeps memory, processes and disk indefinitely without compute charges. [persistence](https://docs.e2b.dev/sandbox/persistence)

**Sprites 2**

- $0.0385/CPU-hour used, $0.021875/GB-hour of memory, $0.000683/GB-hour hot storage. [Sprites](https://fly.io/sprites/) Developer plan has no monthly fee and allows 100 running. [Fly pricing](https://fly.io/pricing/)
- Usually suspends with memory, but can go cold and lose processes. Background work needs keep-awake leases. [lifecycle](https://docs.fly.io/sprites/concepts/lifecycle)
- One region (`iad`); not yet covered by Fly's SOC 2 or EU data terms. [overview](https://docs.fly.io/sprites/sprites-2/overview)

**Comparison (prices read 2026-12-27)**

| Provider              | Memory kept when paused                                                       | Operator can self-host                                                                         | Light     | Heavy      | Source                                                                 |
| --------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------- | ---------- | ---------------------------------------------------------------------- |
| **E2B**               | Yes                                                                           | **Yes, same API**                                                                              | $4.97     | $29.81     | [link](https://e2b.dev/pricing)                                        |
| **Sprites 2**         | Usually                                                                       | No                                                                                             | **$2.19** | **$12.15** | [link](https://fly.io/sprites/)                                        |
| Northflank            | Not verified                                                                  | Own cloud account                                                                              | $3.17     | $13.17     | [link](https://northflank.com/pricing)                                 |
| Modal                 | Not verified                                                                  | No option found                                                                                | $2.50     | $15.03     | [link](https://modal.com/pricing)                                      |
| Morph                 | Yes                                                                           | No option found                                                                                | $3.00     | $18.00     | [link](https://cloud.morph.so/web/pricing)                             |
| Cloudflare standard-3 | [No, disk only](https://developers.cloudflare.com/sandbox/concepts/lifetime/) | No option found                                                                                | $3.36     | $20.17     | [link](https://developers.cloudflare.com/containers/platform/pricing/) |
| Vercel Sandbox        | No, files only                                                                | No option found                                                                                | $5.26     | $27.58     | [link](https://vercel.com/docs/sandbox/pricing)                        |
| Daytona               | [VM type only](https://www.daytona.io/docs/en/linux-sandboxes/)               | [Yes, AGPL-3.0](https://www.beam.cloud/blog/how-to-self-host-code-sandbox) (competitor's post) | $5.36     | $30.20     | [link](https://www.daytona.io/pricing)                                 |
| Blaxel                | Yes                                                                           | No option found                                                                                | $7.77     | $32.61     | [link](https://blaxel.ai/pricing)                                      |
| Runloop               | [No, disk only](https://docs.runloop.ai/docs/devboxes/lifecycle)              | Not checked                                                                                    | –         | –          | Price not found                                                        |

### Inferences

- **Arithmetic:** 30 days; light 30 h, heavy 180 h; 2 vCPU/4 GB; platform fees excluded. Providers billing by use assume 0.5 vCPU average; Sprites also assumes 2 GB RAM and 5 GB hot of a 10 GB disk.
- E2B hour = 2×0.0504 + 4×0.0162 = $0.1656. Sprites hour = 0.5×0.0385 + 2×0.021875 + 5×0.000683 = $0.0664, plus $0.20/month cold storage.
- At full 2 vCPU/4 GB load, Sprites costs $5.24 light and $30.42 heavy, about the same as E2B. Its saving depends on idle time.
- E2B Pro's $150 fee adds $15/user at 10 users or $1.50 at 100.
- **Self-host paths:** simplest, paste an E2B key; fully self-run, E2B Embed on a KVM Linux host. Rough example: 20 GiB reserved for sandboxes runs five 4 GiB computers at once; paused ones need disk, not RAM.
- One operator on one personal PC should normally use Local mode instead of Embed.
- Keep the adapter to `create`, `wake`, `exec`, `pause`, `destroy`, `url`. Schedules and chat live outside, so VMs sleep when idle.

**Total variable cost per user per month, OpenRouter fee included**

| User                | Models         | + E2B      | + Sprites |
| ------------------- | -------------- | ---------- | --------- |
| Light, cheap model  | $1.05          | **$6.02**  | $3.24     |
| Light, strong model | $17.66         | **$22.63** | $19.85    |
| Heavy, mixed models | $58.28         | **$88.09** | $70.43    |
| Heavy, BYOK         | $0 to operator | **$29.81** | $12.15    |

Excludes platform fees, app server, database, web search, payment fees and support.

### Gaps

- Nothing was tested hands-on. Trial repeated pause/resume, Docker, Chromium and a 2-hour build on E2B Cloud, Embed and Sprites.
- Embed is single-node; multi-node operation for a large self-hoster is not solved here. Server hire was not priced.

## 6. How do many bots and threads share one container?

### Takeaway

Use one VM per user, a separate Linux account and folder per bot, and a git worktree per coding thread. Start with **two active coding threads on 2 vCPU/4 GB** and four on 4 vCPU/8 GB. Bots of one user are separated for order, not as a hard security boundary.

### Cited Findings

- Anthropic suggests starting at 1 GB RAM, 5 GB disk and 1 CPU per agent, notes that memory grows with session length, and advises recycling subprocesses. [hosting](https://code.claude.com/docs/en/agent-sdk/hosting)
- For several agents together, it advises separate working and config directories and disabling automatic memory. [hosting](https://code.claude.com/docs/en/agent-sdk/hosting)
- E2B Cloud offers up to 8 vCPU/8 GiB on normal plans and up to 32/32 by request on Pro. [pricing](https://e2b.dev/pricing)

### Inferences

- **Sizing:** allow about 2 GB for system, Chromium and dev servers, then 1–1.5 GB per thread; queue the rest.
- The larger E2B size costs 4×0.0504 + 8×0.0162 = $0.3312/hour, or **$59.62** for 180 hours. Charge more for it.
- **Limits:** cgroup caps for memory, CPU and process count per thread.
- **Files:** `/home/bot-a/` per bot, one worktree per coding thread, one explicit shared folder.
- **Ports:** a small range per thread; previews go through authenticated Ditto URLs.
- **Burst:** a second sandbox for untrusted repos or large builds; return a git branch. Defer until needed.
- Tell users plainly that anything on the computer may be visible to all their bots.

### Gaps

- Real memory per Codex thread is unmeasured; the 1 GB figure is Anthropic's for its own SDK.

## 7. What holds state, schedules and live updates?

### Takeaway

Use **one Postgres database and one long-running API server**. This is also the easiest design for others to host: app, Postgres, a model key and an E2B key or Embed machine.

### Cited Findings

- Cursor separates append-only conversation storage from the agent loop and lets clients rewind when a step is retried. [Cursor](https://cursor.com/blog/cloud-agent-lessons)
- Cursor adopted Temporal after nearly rebuilding retries, scheduling and durability itself. [Cursor](https://cursor.com/blog/cloud-agent-lessons)
- DBOS provides durable execution as a library on Postgres. [DBOS, vendor comparison](https://www.dbos.dev/compare/dbos-vs-temporal)

### Inferences

| Option                | For Ditto                                                |
| --------------------- | -------------------------------------------------------- |
| **Postgres only**     | Start here; easy to self-host and back up                |
| DBOS                  | First upgrade, on the same Postgres                      |
| Temporal              | Later, if the loop moves outside at large scale          |
| Inngest / Trigger.dev | Another service for work a table can do                  |
| Durable Objects       | Good per-user ordering, but ties operators to Cloudflare |

- **Tables:** `users`, `provider_keys`, `computers`, `bots`, `threads` (`parent_thread_id`), `messages`, `turns`, `events` (`thread_id`, `seq`), `schedules`, `usage_ledger`, `connections`.
- **Queue:** claim turns with `FOR UPDATE SKIP LOCKED`, a lease and heartbeat; one active turn per thread.
- **Schedules:** poll `next_run_at`; unique (`schedule_id`, `run_time`) makes duplicate firing harmless.
- **Live updates:** server-sent events; reconnect with the last `seq`. Local uses the same route.
- If a Local PC is offline, turns wait or expire with a clear message. Cloud wakes the VM.

### Gaps

- Workflow product and Durable Object prices were not collected; this choice rests on simplicity and self-hosting.

## 8. How is abuse and runaway cost contained?

### Takeaway

An open sign-up spends the operator's key, so self-hosted installs should start **invite-only**. Public services should require a card, check balance before every model call and block direct email.

### Cited Findings

- Fly bans spam and cryptomining and may suspend with or without notice, so one user can endanger the operator's account. [Acceptable use](https://fly.io/legal/acceptable-use-policy/)
- E2B asks some accounts for a one-time $5 card payment to prevent abuse. [pricing](https://e2b.dev/pricing)
- Vercel's key budgets let the crossing request finish; Cloudflare's gateway limits are eventually consistent. [Vercel](https://vercel.com/docs/ai-gateway/authentication-and-byok/api-keys), [Cloudflare](https://developers.cloudflare.com/ai-gateway/features/spend-limits/)
- OpenAI makes the customer responsible for its end users' activity. [Services Agreement](https://openai.com/policies/services-agreement/)

### Inferences

- **Operator defaults:** invite-only, deployment-wide monthly cap, per-user cap, one computer and two active threads per user.
- **Public service:** verified card or $5 deposit and no free cloud compute; Local can be the free tier.
- **Email:** block SMTP; send through connected accounts with rate limits and approval for new recipients.
- **Mining:** flag high CPU with no active turn; cap compute time; one switch stops VM, tokens and schedules.
- Keep user VMs in a separate provider account or machine from the control plane.

| Failure                       | Response                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| VM dies mid-turn              | Mark interrupted, resume session, do not replay actions                                          |
| VM sleeps during a build      | Runner extends its lease while registered work is active                                         |
| VM never sleeps               | Hard time limit; alert when awake with no turn                                                   |
| VM lost                       | Push code to git; back up bot memory outside                                                     |
| Model gateway down            | Queue turns; operator can switch `MODEL_BASE_URL`                                                |
| Operator key leaked or empty  | Rotate in one place; show "operator credit exhausted", not a generic error                       |
| User key rejected             | Ask user to fix it; never use the operator key silently                                          |
| Parallel calls exceed cap     | Reserve before sending; limit concurrency                                                        |
| Prompt injection leaks data   | Keys outside, approval for outside actions, optional host allowlist; readable data stays at risk |
| Harness update breaks routing | Pinned version, contract test, direct provider hosts blocked                                     |

### Gaps

- No public abuse rates were found for comparable products; these limits are starting guesses.
