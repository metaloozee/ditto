# Subscription access for a Ditto Local mode (as of 2026-12-26)

Reading guide: "Allowed" means the vendor's own text covers the case. "Unclear" means vendor texts pull in different directions. This is a reading of public terms, not legal advice. Nothing below was run against a live subscription; code claims come from reading source on 2026-12-26.

## Which subscriptions may Ditto Local use, and how?

### Takeaway

OpenAI is the clean one: its Sign in with ChatGPT (SIWC) plan-usage flow is written for open-source and locally hosted apps, needs no partner key, and keeps Ditto's own agent loop. Claude plans are the risky one: they work and bill to the plan today, but Anthropic's docs say third-party products may not offer Claude.ai login or plan limits without prior approval.

### Cited Findings

| Plan                 | Verdict for Ditto Local                                                                                                                                        | Route                                       | Fit with Ditto's own loop and tools                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------- |
| ChatGPT              | **Allowed** (open source / locally hosted). Hosted or paid needs OpenAI access                                                                                 | SIWC token to `api.openai.com/v1/responses` | Best. Existing Pi loop stays                               |
| Claude Pro/Max/Ultra | Raw OAuth: **prohibited**. Agent SDK or `claude -p` on a plan in a shipped product: **unclear, not safe to ship without Anthropic approval**. API key: allowed | Claude Agent SDK                            | Good technically; Claude Code runs the loop                |
| GitHub Copilot       | **Allowed via vendor SDK/CLI**                                                                                                                                 | Copilot SDK                                 | Good; vendor loop                                          |
| Google Antigravity   | **Allowed only through the unmodified harness**; raw token or model proxy prohibited                                                                           | `agy` through ACP/headless                  | Weak: cannot feed Ditto's loop                             |
| Cursor / Grok Build  | **Technically supported via vendor SDK**; third-party-app terms not found                                                                                      | Cursor (Grok Build) SDK, local agent        | Good tools, no interactive approval                        |
| OpenCode Go          | **Allowed for coding-agent-type traffic**                                                                                                                      | API key, raw endpoint                       | Raw loop works; Ditto's general-bot traffic is a grey area |
| Kimi Code            | **Unclear**: third-party dev tools yes, "your own product" sent to the paid platform                                                                           | API key, raw endpoint                       | Works technically                                          |
| GLM Coding Plan      | **Prohibited unless Ditto is on the supported-tools list**                                                                                                     | API key                                     | Do not offer                                               |
| MiniMax M Plan       | **Allowed for individual interactive use**                                                                                                                     | API key, raw endpoint                       | Works technically                                          |

Copilot

- The SDK can use the credentials stored by the `copilot` CLI, or a token from the app's own GitHub OAuth App; docs list desktop apps and "SaaS applications building on top of Copilot" as uses — [GitHub Docs](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate)
- "Copilot usage is billed to each user's subscription" — [copilot-sdk OAuth guide](https://github.com/github/copilot-sdk/blob/main/docs/setup/github-oauth.md)
- The CLI licence allows redistributing unmodified copies inside an app with material functionality of its own — [Copilot CLI licence](https://github.com/github/copilot-cli/blob/main/LICENSE.md)
- SDK supports replacing the system message, an empty or restricted tool list, custom tools, streaming, resume and image attachments — [Node README](https://github.com/github/copilot-sdk/blob/main/nodejs/README.md)

Google Antigravity

- Clause 6 forbids "using entitlements or credentials (such as OAuth tokens) ... directly within third-party software ... outside the official Antigravity runtime", "repurposing the Antigravity harness to act as a raw model proxy for an external agent loop", and "sharing, pooling, or reselling individual entitlements across multiple users" — [Antigravity terms](https://antigravity.google/terms/)
- The same clause permits "running the unmodified Antigravity harness through its supported interfaces", including a third-party UI over ACP, headless CLI, MCP servers and custom agents — [Antigravity terms](https://antigravity.google/terms/)
- Earlier 2026 reporting described a flat third-party ban with account suspensions; the current text is narrower — [Gemini CLI discussion #20632](https://github.com/google-gemini/gemini-cli/discussions/20632) (read through search summary only)

Cursor / Grok Build

- Cursor's SDK docs now appear as the "Grok Build TypeScript SDK". It takes user API keys, or browser login that mints one; user keys "bill to that user's plan" — [SDK docs](https://docs.grok.com/build/agents-window/sdk/typescript)
- Local agents support `systemPrompt` replacement, `customTools` (returning text or base64 images), a `tools` allowlist, `disallowedTools`, image input and resume. There is "no interactive approval in a headless run" — [SDK docs](https://docs.grok.com/build/agents-window/sdk/typescript)
- `tools: []` offers no built-ins "so the model can only respond with text", so custom tools likely need the `mcp` group left on — [SDK docs](https://docs.grok.com/build/agents-window/sdk/typescript)
- T3 Code moved Grok to this SDK and retired its older Grok ACP integration — [T3 Code Grok guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-grok.md)

Key-based plans

- OpenCode Go is for OpenCode "and other coding agents that produce similar types of requests". Clients should "send typical coding agent traffic", use their own user agent and send a stable `x-opencode-session`. Pi is a validated client — [Go docs](https://opencode.ai/docs/console/go/)
- Kimi Code issues keys for "third-party development tools"; altering the User-Agent can suspend membership; to call models "in your own product" it points to the separate Kimi Platform — [Kimi Code docs](https://www.kimi.com/code/docs/en/)
- GLM "may only be used within officially supported tools", and "account sharing or multi-user access is prohibited" — [Z.ai usage policy](https://docs.z.ai/devpack/usage-policy)
- MiniMax: "individual, interactive developer use"; the key works with any tool speaking the OpenAI or Anthropic protocol; pay-as-you-go recommended for production — [M Plan FAQ](https://platform.minimax.io/docs/m-plan/faq)

### Inferences

- Scheduled or unattended bot work strains MiniMax's "interactive" wording and OpenCode Go's "typical coding agent traffic".

### Gaps

- No xAI/Cursor clause found on third-party apps. Secondary sources disagree on which SuperGrok or X plans qualify.
- OpenCode Zen's own terms were not opened. Ditto's current OpenCode key support is recorded in ADR 0003.

## OpenAI: is Ditto blocked because it is "not verified"?

### Takeaway

For the hosted version, yes. For Local, no. OpenAI documents a separate self-registration route for open-source and locally hosted apps, and nothing in it asks for verification, a partner key or a client secret. Ditto's repo already implements it.

### Cited Findings

- "These docs explain ChatGPT plan usage for open-source and locally hosted apps." Paid or remotely hosted apps are sent to an interest form — [SIWC open-source overview](https://developers.openai.com/siwc/token-sharing-open-source)
- First sign-in uses `client_id=dynamic_agent_client`. OpenAI issues a client ID per user and workspace. "This direct flow needs neither a client secret nor a partner API key" — [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- The redirect must be HTTP on `127.0.0.1`; only the port may vary; `localhost` is not accepted — [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- A self-hosted VM is also covered: sign in locally, move the credential file over a secure channel, let the VM refresh it — [Self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)
- Users on commercial apps need Go, Plus, Pro or Business; "supported open-source tools remain available to all ChatGPT users" — [OpenAI Help](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites)
- OpenAI lists OpenClaw, OpenCode, Pi and T3 as open-source integrations — [SIWC user docs](https://learn.chatgpt.com/docs/sign-in-with-chatgpt)
- Usage counts against the user's existing plan allowance, and the user can cap each app weekly — [SIWC user docs](https://learn.chatgpt.com/docs/sign-in-with-chatgpt)
- Using Codex's own ChatGPT login inside another app is a legacy route: a "local or open-source application using Codex app-server authentication" may continue, but OpenAI recommends migrating to SIWC. "App-server authentication has never been permitted for commercial or hosted services" — [App-server docs](https://learn.chatgpt.com/docs/app-server)
- Codex access tokens are an Enterprise-workspace feature for trusted automation, not a consumer route — [Codex auth](https://learn.chatgpt.com/docs/auth)

Plan-usage limits on the Responses route — [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

- `store: false` and `stream: true` required; history resent each call; system-role items rejected (use `instructions` or developer messages).
- Not accepted: `temperature`, `max_output_tokens`, `previous_response_id` over HTTP, and others.
- Function tools must sit in a namespace. Ditto already does this in `/home/user/ditto/apps/app/src/chatgpt-plan-tools.ts`.
- Native computer use, hosted MCP, file search and image generation are unsupported. Image input is supported when the model accepts it.
- The bundled example uses `/v1/responses`; OpenAI says not to point this flow at ChatGPT `backend-api` endpoints — [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)

Ditto repo evidence

- Hosted onboarding is "gated on OpenAI's approval", while the self-hosted route passed on 2026-11-24 — `/home/user/ditto/docs/feasibility/decision-record.md`
- That record names a missing open-source licence as a blocker. `LICENSE` (MIT) was added 2026-12-21, so the blocker looks cleared and the record is out of date.
- Observed token lifetime there: 3600 s access token with rotating refresh token.

### Inferences

- "Not verified" is a hosted-app limit. A user running Ditto from a CLI on their own machine matches OpenAI's description of a locally hosted open-source app.
- The sign-in must finish in a browser on the machine running the CLI. A phone on a tunnel cannot complete a `127.0.0.1` callback.
- Screenshots plus Ditto's own desktop tools fit; the lack of native computer use does not matter to Ditto's custom tools.

### Gaps

- No OpenAI page defines "open source" (licence type, public repo) or says what happens if a paid hosted Ditto exists beside the open-source Local mode. Worth stating in the interest form.
- The pages call this a preview, so terms may move. No SIWC-specific legal terms or numeric rate limits were found.

## Anthropic: what is the current rule, and what changed in 2026?

### Takeaway

Billing and permission are separate questions. Billing: Agent SDK and `claude -p` still draw on plan limits. Permission: Anthropic tells developers to use API keys and does not allow third-party products to offer Claude.ai login or plan limits unless approved.

### Cited Findings

Permission (live docs, read 2026-12-26)

- OAuth "is designed to support ordinary use of Claude Code and other native Anthropic applications" — [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
- "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users." Developers also "may not collect, store, or intermediate Claude.ai credentials or session tokens" — [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
- Agent SDK: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK" — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
- Carve-out: the rules do not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code" — [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
- Running Claude Code inside a product requires the Commercial Terms, an unmodified binary, no restriction of its login methods, each user on their own credential, and no Claude Code branding as your own — [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
- "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK" — [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)

Billing timeline

- 2026-05-13/14 (superseded before taking effect): SDK, `claude -p` and third-party agent use were to move on June 15 to a separate monthly credit of $20 Pro, $100 Max 5x, $200 Max 20x — [Zed](https://zed.dev/blog/anthropic-subscription-changes)
- 2026-06-15: "We've paused the previously-announced changes... Claude Agent SDK, `claude -p`, and third-party app usage still draw from your subscription limits" — [Claude Help](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
- 2026-10-07: Max, Ultra and Team gained monthly API credits, usable by the SDK or `claude -p` with an API key from a linked Console organisation. Plan-login use is unchanged — [Claude Help](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)

What T3 Code relies on

- It "drives your Claude Code installation, login, skills, and plugins". Sign-in is Claude Code's own flow at claude.ai — [T3 Claude guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md)
- It depends on `@anthropic-ai/claude-agent-sdk` and passes the path of the user's Claude binary — [T3 ClaudeAdapter](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts)
- Its FAQ says it "stays within the TOS". That is T3's claim; no public Anthropic approval was found — [T3 FAQ](https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md)

Consumer terms

- Users may not, "Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, ... access the Services through automated or non-human means, whether through a bot, script, or otherwise" — [Consumer terms](https://www.anthropic.com/legal/consumer-terms)

### Inferences

- The help article's words "third-party app usage" describe how usage is billed. They do not grant developers permission.
- Ditto's use is further from the carve-out than T3's: T3 is a UI for Claude Code as a coding agent, while Ditto would replace the prompt and tools and present its own bots.
- `claude -p` does not give better footing than the SDK. Anthropic groups them in the billing text, and the SDK itself runs the `claude` binary.
- Practical order: ship Claude in Local with an API key (Max, Ultra and Team users can apply their monthly API credits), and ask Anthropic for written approval before offering plan login.

### Gaps

- No Anthropic text says whether an open-source local tool that starts the user's own signed-in Claude Code counts as "offering login or rate limits". Only Anthropic can settle this.

## Codex SDK vs app-server vs `codex exec` vs `codex mcp-server`

### Takeaway

If Ditto uses the Codex harness at all, choose `codex app-server`. The Codex SDK, the owner's tentative pick, cannot answer approvals and returns only text from custom tools. For Ditto the better OpenAI route is no Codex harness: SIWC with Ditto's own loop.

### Cited Findings

|                         | app-server                                                                   | Codex SDK (TypeScript)                                       | `codex exec`            | `codex mcp-server` |
| ----------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------- | ------------------ |
| Status                  | Documented for deep product integration                                      | Current; wraps app-server                                    | Current; scripts and CI | **Removed**        |
| Plan access             | SIWC token by documented config; Codex login is legacy for local/open source | Uses Codex auth                                              | Reuses saved CLI login  | n/a                |
| Custom tools            | `dynamicTools` (experimental) or MCP                                         | In-process functions (experimental), **string results only** | MCP only                | n/a                |
| Tool returns screenshot | Yes, `inputImage`                                                            | Not through function tools                                   | Through MCP, untested   | n/a                |
| Approvals               | Client answers server requests                                               | **Cannot grant approvals**                                   | Preset policy           | n/a                |
| Steer / interrupt       | `turn/steer`, `turn/interrupt`                                               | Abort signal only                                            | Kill process            | n/a                |
| Streaming               | Text deltas and item events                                                  | Structured events                                            | JSONL with `--json`     | n/a                |
| Image input             | Yes                                                                          | Local image paths                                            | Not checked             | n/a                |
| Resume                  | `thread/resume`                                                              | `resumeThread`                                               | `exec resume`           | n/a                |
| Process model           | Many threads per server                                                      | New app-server process per turn                              | One process per run     | n/a                |

- OpenAI's own split: SDK for automation and CI; app-server for "custom clients that handle authentication, conversation history, approvals, and streamed agent events". `codex mcp-server` "has been removed" — [Codex SDK docs](https://learn.chatgpt.com/docs/codex-sdk)
- SDK starts app-server "for each turn... then closes the process" — [SDK README](https://github.com/openai/codex/blob/main/sdk/typescript/README.md)
- SDK source: "This non-interactive SDK cannot grant approvals or answer user input" — [appServer.ts](https://github.com/openai/codex/blob/main/sdk/typescript/src/appServer.ts)
- SDK function tools return `string` or `Promise<string>` — [functionTools.ts](https://github.com/openai/codex/blob/main/sdk/typescript/src/functionTools.ts)
- App-server dynamic tools accept text, image and audio results — [item.rs](https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/src/protocol/v2/item.rs)
- `thread/start` accepts `baseInstructions` and `developerInstructions` — [thread.rs](https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/src/protocol/v2/thread.rs)
- `dynamicTools` needs `experimentalApi: true` and is persisted for resume — [App-server docs](https://learn.chatgpt.com/docs/app-server)
- Built-in tools: `environments: []` "disables environment access" (experimental), and `shell_tool` is a feature flag. `isolatedDynamicTools` removes MCP and built-ins, but those threads must be ephemeral and cannot resume — [thread.rs](https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/src/protocol/v2/thread.rs), [app-server README](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md)
- WebSocket transport is "experimental and unsupported"; stdio is the normal transport — [App-server docs](https://learn.chatgpt.com/docs/app-server)
- With a SIWC token, app-server must be restarted with the new token at each renewal, then resume the thread — [SIWC with app-server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)
- `codex exec` reuses the saved CLI login; API keys are "the right default for automation" — [Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)

### Inferences

- With one-hour tokens, the SIWC app-server setup implies restarts about hourly for long-running bots.
- Several bots map to several threads on one app-server. No documented concurrency cap was found; plan limits still apply.

### Gaps

- No clean, resumable "only my tools" switch for app-server was confirmed. `environments: []` plus feature flags needs a test.

## `claude -p` vs Claude Agent SDK

### Takeaway

There is no `--non-interactive` flag in the CLI reference; the flag is `-p` / `--print`. Choose the Agent SDK: same binary and billing, with in-process tools, an approval callback and interrupt built in.

### Cited Findings

|                      | `claude -p`                                              | Claude Agent SDK                                   |
| -------------------- | -------------------------------------------------------- | -------------------------------------------------- |
| Custom tools         | MCP servers through `--mcp-config`                       | In-process MCP server through `createSdkMcpServer` |
| Disable built-ins    | `--tools ""`                                             | `tools: []`; MCP tools stay                        |
| Own system prompt    | `--system-prompt`                                        | `systemPrompt` string                              |
| Ignore user's config | `--strict-mcp-config`, `--setting-sources`               | `strictMcpConfig`, `settingSources: []`            |
| Approvals            | `--permission-prompt-tool` (an MCP tool)                 | `canUseTool` callback                              |
| Streaming            | `--output-format stream-json --include-partial-messages` | `includePartialMessages`                           |
| Follow-up messages   | `--input-format stream-json`                             | Streaming input                                    |
| Interrupt            | Control protocol over stdin, by hand                     | `interrupt()`                                      |
| Images               | Stream-json input (inferred)                             | User messages and tool results                     |
| Resume               | `--resume <id>`                                          | `resume`                                           |

- CLI flags — [CLI reference](https://code.claude.com/docs/en/cli-reference); SDK options — [TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript)
- `tools: []`: "All built-ins are removed. Claude can only use your MCP tools." Tools can return base64 images — [Custom tools](https://code.claude.com/docs/en/agent-sdk/custom-tools)
- `canUseTool` is skipped for calls already approved by `allowedTools` or allow rules — [TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript)
- `--bare` "doesn't use your subscription login" and "will become the default for `-p` in a future release" — [Headless docs](https://code.claude.com/docs/en/headless)
- "One agent session maps to one subprocess." Suggested start: 1 GiB RAM, 5 GiB disk, 1 CPU per agent — [Hosting](https://code.claude.com/docs/en/agent-sdk/hosting)
- `ANTHROPIC_API_KEY` takes precedence over a plan login once approved, so the active source must be shown to the user — [Authentication](https://code.claude.com/docs/en/authentication)

### Inferences

- The planned `--bare` default is a specific risk for the owner's `claude -p` idea: a future release may stop using the plan login by default.
- Memory is the limit for several Claude bots on a laptop: about 1 GiB each as a starting estimate.

### Gaps

- Neither route was run here with Ditto's tools.

## Shape A (Ditto's loop) or Shape B (vendor harness)?

### Takeaway

Use both behind one interface. Shape A for ChatGPT, OpenCode, MiniMax and all API keys; Shape B only where the vendor requires its harness.

### Cited Findings

| Need                    | A: raw endpoint                           | B: vendor harness                                                 |
| ----------------------- | ----------------------------------------- | ----------------------------------------------------------------- |
| Who offers it on a plan | OpenAI (SIWC), OpenCode Go, Kimi, MiniMax | Claude, Copilot, Antigravity, Grok Build                          |
| Own prompt              | Full control                              | Claude, Codex, Copilot, Grok Build: yes                           |
| Built-in tools off      | None exist                                | Claude: clean. Codex: partial. Copilot: tool list                 |
| Approvals               | Ditto's own                               | Claude callback, Codex requests, Copilot handler; Grok Build none |
| Resume                  | Ditto's own history                       | Vendor session files                                              |
| Several bots            | HTTP requests                             | Processes or threads per bot                                      |

- Sources are those cited in each vendor section above.

### Inferences

- Shape B needs a second source of truth for conversation history, so Ditto's Bot object would need a session ID mapping and an event translator.
- Recommendation per vendor: OpenAI, SIWC with the Pi loop (app-server as fallback). Anthropic, Agent SDK with an API key now and plan login only after approval. Copilot, its SDK.

### Gaps

- Whether Ditto's approval rules (ADR 0015) map onto each vendor's approval timing was not tested.

## What does ACP offer as a single adapter?

### Takeaway

ACP is a good way to add many agents cheaply, but a poor main path for Ditto, because tool control and prompt control depend on each agent.

### Cited Findings

- It standardises sessions, streamed updates, permission requests, cancellation and image content where the agent advertises it — [ACP repo docs](https://github.com/agentclientprotocol/agent-client-protocol/tree/main/docs/protocol/v1)
- Client tools arrive as MCP servers. Agents must support stdio MCP; HTTP is optional — [Session setup](https://agentclientprotocol.com/protocol/v1/session-setup)
- Client-provided system prompts were stabilised 2026-11-06, as an optional agent capability; full override is a further sub-capability — [RFD updates](https://agentclientprotocol.com/rfds/updates), [RFD](https://agentclientprotocol.com/rfds/client-system-prompt)
- Serving MCP over the ACP connection itself is still a Draft, as is a standard for quotas — [MCP-over-ACP RFD](https://agentclientprotocol.com/rfds/mcp-over-acp), [quotas RFD](https://agentclientprotocol.com/rfds/quotas-and-limits)
- Auth status was stabilised 2026-12-07 and session options 2026-12-15. ACP v2 has been in Preview since 2026-11-20 — [ACP updates](https://agentclientprotocol.com/updates)
- The Claude ACP adapter runs the Claude CLI — [claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp)

### Inferences

- ACP does not change vendor terms: Claude through ACP carries the same permission question as the Agent SDK.
- No standard ACP way to turn off an agent's built-in tools was found, which matters for Ditto's approval model.

### Gaps

- Per-agent support for the system prompt capability was not surveyed.

## Do tunnels or shared workspaces change the terms?

### Takeaway

The same person using their own machine from their phone looks fine. Letting other people drive bots on that person's plan is the problem.

### Cited Findings

- Anthropic: "You may not share your Account login information... You also may not make your Account available to anyone else" — [Consumer terms, effective 2025-10-08](https://www.anthropic.com/legal/consumer-terms)
- OpenAI: "You may not share your account credentials or make your account available to anyone else" — [Terms of Use, effective 2026-01-01](https://openai.com/policies/row-terms-of-use/)
- Google and Z.ai ban sharing or multi-user access outright — [Antigravity terms](https://antigravity.google/terms/), [Z.ai usage policy](https://docs.z.ai/devpack/usage-policy)
- T3 Code's guest links hold each guest message until the owner chooses to send it, and guests cannot answer approvals — [T3 guest links](https://github.com/pingdotgg/t3code/blob/main/docs/user/guest-links.md)
- OpenAI expects separate host IDs for separate machines under one user — [SIWC overview](https://developers.openai.com/siwc/token-sharing-open-source)

### Inferences

- No clause found restricts the owner's own remote access, because inference still runs from the owner's machine with the owner's credential.
- A Local workspace with other members, or a public tunnel without login, risks "making the account available". Safe default: plan-backed bots answer the owner only; anyone else needs an API key-backed model.
- A Ditto cloud relay should carry UI traffic only. If it held or forwarded plan tokens, it would move toward the hosted case OpenAI gates and the "intermediate" wording Anthropic bans.

### Gaps

- No vendor text addresses tunnels by name.
