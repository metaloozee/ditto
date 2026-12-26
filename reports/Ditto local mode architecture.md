# Run Ditto locally without a rewrite

**Yes, Ditto can have a Local mode, and most of the code stays.** Run the same Worker on the user's machine under `workerd` (Cloudflare's open-source runtime). Wrap it in a `ditto` CLI, put a local computer behind the existing `Instance` interface, and reach it from other devices through a tunnel with device pairing. Three findings shape the plan:

- **ChatGPT plans can work in Local without OpenAI verifying you.** Verification applies to paid or remotely hosted apps. OpenAI documents a separate flow for open-source and locally hosted apps, and Ditto already implements it.
- **Claude plans are not safe to ship yet.** They work and draw on the plan today, but Anthropic does not let third-party products offer plan login or limits without prior approval. Ship Claude with an API key first.
- **The computer is the biggest risk.** A bot shell on the host can read the user's files unless it is sandboxed. Start with Ditto's Docker image, then make host Chrome plus a sandboxed shell the default.

The main unknown is the runtime: **Ditto's own build has not been run on plain `workerd`.** That is the first spike.

Evidence labels: **[T]** tested on one Linux x86-64 machine, **[C]** read in code, **[D]** read in documentation, **[I]** inferred. Product terms were read on 26 December 2026. This is a reading of public terms, not legal advice.

## Recommended design: one codebase, two modes

|                         | Cloud                      | Local                                                      |
| ----------------------- | -------------------------- | ---------------------------------------------------------- |
| Runs on                 | Cloudflare                 | `workerd`, supervised by the `ditto` CLI                   |
| Model access            | API key or included model  | The user's ChatGPT plan, or an API key                     |
| Computer                | Cloudflare Container       | Docker image first, then host Chrome and a sandboxed shell |
| Sign-in                 | GitHub, Google, email code | Device pairing                                             |
| Other devices           | Public URL                 | Tailscale first, then a Cloudflare Tunnel per machine      |
| When the machine sleeps | Not affected               | Offline; overdue work runs on return                       |

```mermaid
flowchart LR
  P[Phone or other browser] -->|HTTPS| T[Tailscale or Cloudflare Tunnel]
  B[Browser on this machine] -->|localhost| W
  T --> W
  H[Hosted Ditto: machine list, tunnel setup] -.->|no chats, no plan tokens| CLI
  subgraph M[User's machine]
    CLI[ditto CLI: start, pair, supervise, back up] --> W
    W[workerd: same Worker, Bot, Workspace, Credentials] -->|external binding| D[Computer service]
    D --> K[Docker image, or Chrome + sandboxed shell]
  end
  W -->|user's own credential| O[OpenAI or another model API]
```

The page, API and WebSocket should all come from the machine's own address. A hosted HTTPS page that calls `localhost` is unreliable: Chrome [asks for permission](https://developer.chrome.com/blog/local-network-access), and Safari's [loopback bug](https://bugs.webkit.org/show_bug.cgi?id=171934) is still open. **[D]**

**Why not the alternatives [I]:**

- **A Node rewrite** touches about 13,500 lines. It would also have to rebuild the storage, alarm and ordering behaviour that [ADR-0018](../docs/adr/0018-write-down-what-is-owed-before-acting.md) depends on.
- **Cloud Ditto with a local connector** gives a stable URL, but keeps conversations in the cloud and lets a hosted service command the user's machine. The same interfaces support it later.

## Your ideas, checked

| Your idea                                              | Verdict                                  | What to do                                                       |
| ------------------------------------------------------ | ---------------------------------------- | ---------------------------------------------------------------- |
| A CLI that starts a tunnel                             | **Right**                                | T3 Code and DuskBot are both built this way                      |
| ChatGPT sign-in can't work because you aren't verified | **True for Cloud, not for Local**        | Use OpenAI's local flow (next section)                           |
| Own subscription only through Local or an API key      | **Mostly right**                         | ChatGPT plan in Local. Claude by API key for now                 |
| Local Chromium                                         | **Right for browsing, not enough alone** | Use a separate Ditto profile. The shell needs its own sandbox    |
| OpenAI Codex SDK                                       | **Not this one**                         | Keep Ditto's own loop. If you need Codex, use `codex app-server` |
| Claude through `--non-interactive`                     | **Flag doesn't exist; it is `-p`**       | API key now. After approval, use the Claude Agent SDK            |

**Codex SDK.** It [can't grant approvals](https://github.com/openai/codex/blob/main/sdk/typescript/src/appServer.ts), and its custom tools [return only strings](https://github.com/openai/codex/blob/main/sdk/typescript/src/functionTools.ts), so they can't return a screenshot. `codex app-server` [handles approvals and custom tools](https://learn.chatgpt.com/docs/app-server), though its custom-tool API is experimental. **[C, D]**

**`claude -p`.** The Agent SDK runs the same binary but adds [in-process tools](https://code.claude.com/docs/en/agent-sdk/custom-tools) and an [approval callback](https://code.claude.com/docs/en/agent-sdk/typescript). `claude -p` also has a specific risk: Anthropic plans to make `--bare` the default, and bare mode [doesn't use the subscription login](https://code.claude.com/docs/en/headless). **[D]**

## Subscriptions: ChatGPT is open, Claude needs permission

### Correction: OpenAI verification does not block Local

OpenAI's docs cover plan usage "[for open-source and locally hosted apps](https://developers.openai.com/siwc/token-sharing-open-source)". Paid or remotely hosted apps go to an interest form instead. The local flow registers each user with `client_id=dynamic_agent_client` and "[needs neither a client secret nor a partner API key](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)". **[D]**

Ditto's [sign-in script](../scripts/chatgpt/sign-in.ts) already uses this flow. Your [decision record](../docs/feasibility/decision-record.md) shows it passing locally and on a self-deployed stage in November, without a recorded approval. Those runs used your own account, so **a second person's account is the test that settles it**.

**Conditions:**

- **Sign-in finishes on the machine running Ditto.** The callback must be `http://127.0.0.1:<port>`; [`localhost` is not accepted](https://developers.openai.com/siwc/token-sharing-open-source/sign-in). A phone on the tunnel can't complete it.
- **Ditto must be open source or locally hosted.** The repo now has an [MIT licence](../LICENSE), but [`offersChatGPT()`](../apps/app/src/credentials.ts#L295) also needs `OPEN_SOURCE_LICENSE` set.
- **A paid Ditto Cloud beside a free Local mode is not addressed** in the pages read. Ask through the [interest form](https://openai.com/form/sign-in-with-chatgpt-interest/).
- **It is a preview.** Native computer use and hosted MCP are [not supported](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), but Ditto's own function tools and image input are.
- **Plan limits are real.** Your trial hit a "Subscription Sharing usage limit", and the page showed only "The model stopped answering". Local needs a clear "limit reached" state.

**If the flow turns out not to apply:**

- **Technical failure, or the preview ends:** fall back to `codex app-server` with Codex's own login. OpenAI says existing local or open-source apps [can continue using it](https://learn.chatgpt.com/docs/app-server) but recommends migrating away. That is weak footing for a new app.
- **OpenAI treats Ditto as commercial or hosted:** app-server doesn't help. That login has "[never been permitted for commercial or hosted services](https://learn.chatgpt.com/docs/app-server)". Use API keys until OpenAI approves Ditto.

### Claude: billing and permission are separate questions

- **Billing works today.** Since 15 June 2026, a planned change is paused, and the Agent SDK, `claude -p` and third-party app usage [still draw from subscription limits](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan). The 7 October update kept that for plan sign-in. **[D]**
- **Permission is not given.** "[Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products](https://code.claude.com/docs/en/agent-sdk/overview)", including Agent SDK products. Developers also may not [route requests through plan credentials or store them](https://code.claude.com/docs/en/legal-and-compliance) for users.
- **The exception does not clearly cover Ditto.** A user may sign in to the [unmodified Claude Code binary](https://code.claude.com/docs/en/legal-and-compliance) with their own plan. Ditto would put its own bots, prompts and tools on top. T3 Code doing something similar is precedent, not permission.

**Recommendation:** add Anthropic API keys through Ditto's existing loop; the installed Pi library already has that provider. Max, Ultra and Team subscribers can claim [monthly API credits](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans): $100 for Max, $200 for Ultra, and $20 or $100 per Team seat, pooled up to $500. Pro gets none. Ask Anthropic in writing before offering plan login.

### By vendor

| Plan                | In Local?                                                                            | Route                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| ChatGPT             | **Yes, first**                                                                       | Sign in with ChatGPT, Ditto's own loop                                                                           |
| Claude              | **API key now**; plan only after approval                                            | Anthropic API, later the Agent SDK                                                                               |
| OpenCode Go         | Works, but terms expect [coding-agent traffic](https://opencode.ai/docs/console/go/) | Existing key route                                                                                               |
| GitHub Copilot      | Yes, later                                                                           | [Copilot SDK](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate), which runs its own loop |
| Grok Build (Cursor) | Possible; third-party terms not found                                                | [Vendor SDK](https://docs.grok.com/build/agents-window/sdk/typescript), no interactive approvals                 |
| Google Antigravity  | Poor fit                                                                             | Only its [unmodified harness](https://antigravity.google/terms/) is allowed                                      |
| Kimi Code           | Unclear                                                                              | [Its docs](https://www.kimi.com/code/docs/en/) send "your own product" to the paid platform                      |
| MiniMax M           | Individual interactive use only                                                      | [API key](https://platform.minimax.io/docs/m-plan/faq); scheduled bots strain that wording                       |
| GLM Coding Plan     | No                                                                                   | Limited to [supported tools](https://docs.z.ai/devpack/usage-policy)                                             |

**Remote use:** no clause was found against owners reaching their own machine remotely. Letting other people use the plan is different: [OpenAI](https://openai.com/policies/row-terms-of-use/) and [Anthropic](https://www.anthropic.com/legal/consumer-terms) both forbid making an account available to others. Plan-backed bots should answer only the owner.

## What to copy from T3 Code, Linear and DuskBot

| Product                                              | How it works                                                                                                                                                                                                           | Copy                                                                                      | Avoid                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [T3 Code](https://github.com/pingdotgg/t3code) (MIT) | One server per machine drives vendor CLIs. Its cloud [gives each machine a Cloudflare Tunnel](https://github.com/pingdotgg/t3code/blob/main/docs/internals/06_t3-connect.md); app traffic goes straight to the machine | Pairing, tunnel broker, background service, per-provider adapters                         | [Full access by default](https://github.com/pingdotgg/t3code/blob/main/docs/user/permission-modes.md); a separate adapter for every vendor on day one                                                                                                                                                                                                                                                                                         |
| [Linear](https://linear.app/docs/workbench)          | "Linear Code" is its cloud agent, billed in credits. **You probably mean Workbench local agents**, which run Codex or Claude Code on a connected computer with the user's plan                                         | Clear Cloud and Devices split; pause on sleep, resume on wake                             | Copying its transport: it is closed source and undocumented                                                                                                                                                                                                                                                                                                                                                                                   |
| [DuskBot](https://github.com/DuskBotAI/duskbot)      | Closest match: one local server, bots as contacts, optional container desktop                                                                                                                                          | Separate entry point for tunnel traffic, hashed and revocable sessions, resumable streams | Its code ([noncommercial licence](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/LICENSING.md)); [trusting every local program](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/self-hosting.md); [renewing Claude tokens itself](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/plan-usage-renewal.ts#L449-L453) |

DuskBot also shows the cost of running a tunnel service: its hosted one is [currently switched off](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/tunnel.ts#L121-L128). None of these products was run for this report.

## Three design choices

### Runtime: ship pinned `workerd`, not `alchemy dev`

`alchemy dev` started Ditto with no Cloudflare account, and the sign-in page loaded **[T]**. It is still a development server, so use it for spikes only.

For users, ship one exact `workerd` version with a generated `config.capnp`. A Wrangler configuration [can't reach loopback addresses](https://workerd.dev/docs/cloudflare-compat/), which Ditto needs to talk to a local computer. An `external` binding from `config.capnp` did reach one **[T]**.

- **In its favour:** a small test Worker kept its Durable Object, D1 and R2 data after a forced kill, and ran an overdue alarm on restart **[T]**.
- **Main risk:** D1, R2 and static assets are [marked experimental](https://workerd.dev/docs/cloudflare-compat/). Back up the data folder before every upgrade.
- **Known blocker:** `Workspace` extends Cloudflare's `Container` class, whose constructor throws when no container is attached **[C]**. Local needs a different base for scheduling and idle stop.

### Computer: build Docker first, make host Chrome the default later

|               | Ditto's Docker image              | Host Chrome + sandboxed shell                |
| ------------- | --------------------------------- | -------------------------------------------- |
| Reuse         | Almost everything                 | New browser service, live view and shell     |
| Isolation     | Verified network fence **[T]**    | Weaker: shares the user's kernel and account |
| Install       | Docker and a 1.7 GB image **[T]** | Nothing, or a Chrome download                |
| Apple silicon | Image is x86-64 only **[C]**      | Native                                       |

1. **Docker first.** The CLI must start it with `NET_ADMIN`. With that, Ditto's fence came up; without it, the browser and shell had direct internet **[T]**. Alchemy's local runtime doesn't grant it, so [`#readyForWork`](../apps/app/src/workspace.ts#L4340) refuses computer work **[C]**.
2. **Host Chrome second.** Chrome with a dedicated profile started in about half a second, and clicks, page reading and a live screencast all worked **[T]**. Attaching to the user's real profile would conflict with [ADR-0016](../docs/adr/0016-keep-accounts-outside-the-shared-computer.md).
3. **Sandbox the shell with [sandbox-runtime](https://github.com/anthropics/sandbox-runtime).** It covers macOS and Linux, but allows file reads by default, so Ditto must deny the home folder. Windows support is alpha; keep the Windows shell in Docker or WSL2.

**End state:** host Chrome plus a sandboxed shell on macOS and Linux, with Docker as the "Isolated" option for unfamiliar code. If the macOS spike fails, Docker stays the default. If no sandbox can start, turn the shell off.

### Remote access: Tailscale first, Cloudflare Tunnel later

| Phase         | Route                                                                                          | Why                                                                                                                                                                                 |
| ------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First         | [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)                         | Private, stable HTTPS address, nothing for you to operate. Each device needs Tailscale                                                                                              |
| Trial only    | [Cloudflare quick tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) | No account, but the address changes each time, so devices must pair again. No uptime guarantee                                                                                      |
| Default later | Named Cloudflare Tunnel per machine, set up by Ditto's Worker                                  | Stable URL, only a Ditto account needed. [1,000 tunnels free, then $4.50 each per month](https://developers.cloudflare.com/tunnel/features/tunnels-for-platforms/); idle ones count |

Two caveats before the named tunnel ships:

- **Live view may break Cloudflare's terms.** On Free, Pro and Business plans, Cloudflare may redirect or act on apps that appear to serve [video or a disproportionate amount of large files](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/delivering-videos-with-cloudflare/). Whether a remote desktop counts is unclear. Ask first; until then, keep live view on Tailscale.
- **Cloudflare can technically read the traffic**, because its edge ends the TLS connection. Say so in the product. Tailscale Serve is the private option.

## Code cuts in Ditto

| Change                                                                    | Where                                                                                                                                                                                                                         | Size [I]         |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Separate `Workspace` from `Container`: scheduling, idle stop, stop notice | [`workspace.ts:1123`](../apps/app/src/workspace.ts#L1123), `:1214`, `:3787`, `:3795`                                                                                                                                          | Medium           |
| Add a local `Instance` and select it by configuration                     | Interface [`:197`](../apps/app/src/workspace.ts#L197), selection `:1342`; `SyntheticInstance` at `:477` is a second example                                                                                                   | Small to medium  |
| Accept a named local isolation level, not a false "fenced" report         | [`:4340`](../apps/app/src/workspace.ts#L4340) and `checkIsolation`                                                                                                                                                            | Medium           |
| Pairing sign-in; make GitHub, Google and Resend optional                  | [`auth.ts:78`](../apps/app/src/lib/auth.ts#L78), [`alchemy.run.ts`](../alchemy.run.ts)                                                                                                                                        | Medium           |
| Allow the machine's own addresses for cookies and WebSockets              | [`workspace-gateway.server.ts:81`](../apps/app/src/lib/workspace-gateway.server.ts#L81), `auth.ts:80`                                                                                                                         | Small            |
| Start ChatGPT sign-in from the CLI                                        | [`scripts/chatgpt/`](../scripts/chatgpt/import.ts)                                                                                                                                                                            | Small            |
| Add Anthropic API keys                                                    | `Transport` at [`conversation.ts:51`](../apps/app/src/conversation.ts#L51), [`credentials.ts`](../apps/app/src/credentials.ts), [`model-access-gateway.server.ts:12`](../apps/app/src/lib/model-access-gateway.server.ts#L12) | Small            |
| Host Chrome service and new viewer                                        | Speak the protocols in `computer/image/`; replace noVNC in `live-screen.tsx`                                                                                                                                                  | Medium           |
| Vendor-run loop (Claude, Copilot)                                         | Extract an interface from `Conversation`, [`conversation.ts:607`](../apps/app/src/conversation.ts#L607)                                                                                                                       | **Large; defer** |

Defer the last row because Ditto's loop owns approvals, pausing, removal of untrusted content and compaction. A vendor loop would need each rebuilt **[C, I]**. If you do build it, start a fresh vendor session per turn, turn off the vendor's own shell, file and web tools, and serve Ditto's tools over MCP.

Composio apps can work locally, but each user needs their own key. Never ship yours in the CLI.

## Security rules that must ship in v1

OpenCode shipped [an unauthenticated local server](https://github.com/advisories/GHSA-vxw4-wv6m-9hhh) that let websites run commands. OpenClaw [exempted localhost from password limits](https://www.oasis.security/blog/openclaw-vulnerability). These rules prevent the same mistakes:

1. **Never trust localhost.** Tunnel traffic also arrives from localhost, and so does a bot's shell.
2. **Listen only on `127.0.0.1`.** Accept only known Host values, and an exact Origin on WebSockets and every state change.
3. **A URL never grants access by itself.** Use a one-time pairing secret in the URL fragment, valid for five minutes, then approve the device in the terminal.
4. **Give each device its own session.** Store only its hash, list devices, and close open sockets on revocation.
5. **Limit pairing attempts globally**, not only per address.
6. **No unsandboxed shell.** Give each bot write access to its own folder. Block the home folder, Ditto's data, vendor logins and Chrome's debugging port.
7. **Lock down the computer service.** The image's ports have no authentication today, so add a token and bind to loopback.
8. **Keep plan tokens on the machine.** Hosted Ditto never receives or relays them.
9. **Keep existing approvals.** [ADR-0009](../docs/adr/0009-bind-approval-to-the-reviewed-action.md), [ADR-0014](../docs/adr/0014-ask-the-owner-before-the-shared-computer-reaches-a-site.md) and [ADR-0015](../docs/adr/0015-review-bot-actions-before-they-run.md) apply in Local too.
10. **Show the real protection level**, and include one command that closes the tunnel and signs out every device.

## Build plan

Run spikes 1 to 4 before committing to the product work. Spike 2 can start now under `alchemy dev`.

| Spike                                                 | Pass                                                                                                   | If it fails                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| **1. Ditto on `workerd`** with `config.capnp`         | Migrations run, a bot answers, data survives a forced kill, an overdue alarm fires                     | Try Miniflare with the same bundle. Don't start a Node rewrite  |
| **2. ChatGPT with someone else's account**            | Sign-in works with no approval; a turn with a tool call and screenshot completes; the token refreshes  | Technical failure: `codex app-server`. Policy refusal: API keys |
| **3. Docker computer** through a local `Instance`     | Fence verified; shell, browser and live view work; restart leaves no stray containers                  | Fix the interface before starting host mode                     |
| **4. Phone access** over Tailscale and a quick tunnel | Pair, chat and watch the screen; reconnect after sleep with no lost messages; bandwidth measured       | Chat-only remote access first                                   |
| **5. macOS host mode**                                | Chrome works; the shell can't read a test secret or reach Chrome's port; an unapproved site is blocked | Docker stays the default                                        |

Then build in this order:

1. **Local alpha:** `ditto start`, ChatGPT plan and API keys, Docker computer, this machine only.
2. **Remote beta:** `ditto pair`, device list, Tailscale, "computer offline" state, optional background service.
3. **Easy install:** host Chrome and sandboxed shell by default; an arm64 Docker image.
4. **Ditto tunnel:** named tunnels from the hosted Worker, released when the CLI stops, on a separate domain from the hosted app.
5. **Later, if wanted:** Claude plan after approval, Copilot, a cloud-to-local connector.

## Decisions to record

**New ADRs**

- **Local mode:** what runs where, the runtime, and who can see what.
- **The local computer:** protection levels, sandbox rules, and no use of the real browser profile.
- **Remote access and pairing:** tunnel choice, sessions, and what Cloudflare can read.

**ADRs to amend**

- [ADR-0003](../docs/adr/0003-use-owner-supplied-model-access.md): ChatGPT plan for Local and self-deployed; Cloud needs OpenAI's approval.
- [ADR-0011](../docs/adr/0011-let-the-operator-include-a-model.md): add Local as a third way to run Ditto. Your "Cloud" covers its existing self-deployed and hosted modes.
- [ADR-0013](../docs/adr/0013-run-the-shared-computer-on-cloudflare-containers.md): the computer may be a local container or host Chrome.
- [ADR-0014](../docs/adr/0014-ask-the-owner-before-the-shared-computer-reaches-a-site.md): define what counts as proof of site blocking in host mode.
- [ADR-0016](../docs/adr/0016-keep-accounts-outside-the-shared-computer.md): the main conflict. In host mode, the user's real accounts sit on the same disk as the bot's shell.

Also update "Shared computer" in [`GLOSSARY.md`](../GLOSSARY.md), and the licence note in the decision record, which predates the MIT licence.

**Questions only you can answer**

1. **Will Ditto Cloud be paid?** If so, ask OpenAI whether free, open-source Local still qualifies.
2. **Will you ask Anthropic for approval?** I would, but I would not hold the launch for it.
3. **Is Tailscale acceptable for the first remote version?** I recommend yes; the alternative is running a tunnel service from day one.
4. **Which platform comes first?** I suggest macOS and Linux, with Windows limited to Docker for the shell.
5. **Is a weaker sandbox acceptable as the default?** If not, keep Docker as the default and accept the heavier install.
