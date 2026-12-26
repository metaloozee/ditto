# Ditto codebase: cloud dependencies and seams for a Local mode

Evidence labels: **[ran]** = executed on 2026-12-26 in a throwaway copy of the repo; **[code]** = read in source or installed packages; **[doc]** = read in repo docs. Everything under "Inferences" is reasoning, not observation. Paths are relative to `/home/user/ditto`; line numbers are from the working tree on that date. Owner constraints folded in: Ditto is not verified by OpenAI, so the ChatGPT plan import cannot serve other users; own-subscription use is for Local mode only; Cloud users bring an API key.

## 1. Which Cloudflare primitives does each module use?

### Takeaway

Three Durable Objects hold nearly all product logic and lean on DO storage, alarms, hibernating sockets and RPC. Every primitive except Workers AI/AI Gateway has a local emulation that Ditto's own dev command already uses.

### Cited Findings

- `alchemy.run.ts` declares all infrastructure: D1 `auth-db`, R2 `files`, the Worker, the `Workspace` container class, the `Bot` and `Credentials` objects, and optional Workers AI + AI Gateway when `INCLUDED_MODEL=on`. [code]
- The Worker entry is 21 lines: it exports `ContainerProxy`, `Credentials`, `Bot`, `Workspace` and tries the workspace, model-access and apps gateways before TanStack. [code: `apps/app/src/worker.ts`]
- **Bot** (`apps/app/src/bot.ts`, 3,779 lines): async KV, sync KV, SQL, `transactionSync`; lifecycle jobs on the alarm via `agents/lifecycle` (1016-1067); hibernating WebSockets (2450-2451, 1811, 2490); D1 membership lookup (2512); stubs to Credentials (2411) and Workspace (2505). [code]
- **Workspace** (`apps/app/src/workspace.ts`, 5,050 lines): extends `Container` (1123), whose library owns the alarm through `schedule`; raw container ports; R2 for published files, screenshots and home backups; D1 bot-list projection (2603); a WebSocket relay for VNC (239). [code]
- **Credentials** (`apps/app/src/credentials.ts`, 923 lines): async KV, one alarm (678, 753), AES-GCM sealing under `CREDENTIALS_ENCRYPTION_KEY` (171-194), Workers AI binding (487). [code]
- Many helpers take narrow storage types, not a whole DO, e.g. `TransactionalKv = Pick<DurableObjectStorage,"kv"|"transactionSync">` (`apps/app/src/timeline.ts:18`). Tasks and threads already run outside workerd in `apps/app/tests/tasks.test.ts` and `threads.test.ts`. [code]
- Full-text search uses SQLite FTS5 trigram tables (`apps/app/src/conversation.ts:1235,1259`; `memory-files.ts:52`). [code]
- Email is Resend over plain fetch (`apps/app/src/lib/email.ts`), not Cloudflare email. Logs are `console` only. [code]

| Primitive                  | Local status                                                               |
| -------------------------- | -------------------------------------------------------------------------- |
| Durable Objects and D1, R2 | Created "(local)" by the dev command [ran]                                 |
| Containers                 | Local Docker engine; image built locally [ran]; fence problem in section 4 |
| Workers AI + AI Gateway    | Remote only; optional, off by default [code]                               |

### Inferences

- Keeping workerd as the local runtime avoids porting; leaving it means re-implementing DO semantics (section 8).

### Gaps

- DO alarms, hibernation and sockets across laptop sleep were not tested.

## 2. Where is the model call made, and could a vendor harness (Codex, Claude Code) replace the Pi loop?

### Takeaway

A raw model endpoint fits today's `Transport` seam with small changes. A vendor harness that owns its loop fits only behind a new interface at the `Conversation` class, with Ditto's tools served over MCP and several guarantees (pause, transcript eviction, compaction, steering placement) rebuilt.

### Cited Findings

**How it works now**

- `apps/app/src/conversation.ts` registers Pi's `openai`, `opencode` and `cloudflare-workers-ai` providers, routed through `Transport {provider, model, credential?, fetch, baseUrl?}` (51-57, 744-746), and builds a `PiHarness` over pi-durable (747). Packages: `@earendil-works/pi-ai`, `pi-durable`, `chord`, `pi-schema` 1.6.0; `agents` 0.34.0. [code: `apps/app/package.json`]
- `bot.ts:3498` `#transport()` turns a grant from Credentials into that object; `bot.ts:3550` `#run()` drives the turn. [code]
- Adding a raw provider touches `lib/model-access.ts`, `credentials.ts`, `credentials-rpc.ts`, `lib/model-access-gateway.server.ts` (its route regex allows only `opencode|chatgpt`), `conversation.ts`, `bot.ts`, `lib/provider-fault.ts` and `components/model-access.tsx`. [code]
- Pi already ships subscription providers in `apps/app/node_modules/@earendil-works/pi-ai/dist/providers/`: `anthropic.js` ("Claude Pro/Max"), `openai-codex.js` ("ChatGPT Plus/Pro", `chatgpt.com/backend-api`), `github-copilot.js`. Their sign-in flows need Node (`node:http` callback). Whether vendors permit this use is not a code question. [code]

**The `Conversation` surface Bot depends on** (`conversation.ts` 607-1190): `open`, `run`, `steer`, `read`, `withdraw`, `ask` (one-shot, used by the memory tidy-up), `beside` (one-shot during a turn, used by the action reviewer), `keepCutOff`, `transcript`, `toolAnswer`, `usage`, `images`, `heldCredentials`. [code]

**What the loop guarantees today, and what a vendor loop would do to it** (middle column [code]; right column inferred)

| Guarantee                         | Today                                                                                                                                                                              | With a vendor harness                                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Tool-round cap                    | 30 (`conversation.ts:68,764`); at the cap, `run` uninstalls the tools and makes the model answer                                                                                   | Count calls in the MCP server, then make a final tool-less call                                               |
| Approvals, pause                  | A tool returns `control: {terminate: pause}` (`conversation.ts:128,666`; `app-tools.ts:145,355`); `#finish` in `bot.ts` marks the turn `paused`                                    | An MCP result cannot end the loop. Interrupt the process after the result, or hold the call open              |
| Resume                            | The owner's answer re-enters the same turn as a new operation with a note (`bot.ts` `#answerBack`, `#carryOnPaused`; `run` accepts `operation`)                                    | Start a new vendor run with that note                                                                         |
| Action review                     | A separate model call on the same transport (`bot.ts:2901` calls `beside`), then `Workspace.gated` (`workspace.ts:2895`)                                                           | Keep in Ditto's tool handler; `beside` and `ask` need a one-shot vendor call                                  |
| Work status                       | `stepIn` (`conversation.ts:214`) gives thinks/writes/calls-tool; `workOf` (`bot.ts:570`) maps tool names                                                                           | Map from vendor stream events                                                                                 |
| Reply text                        | Text said before a tool call is replaced by later text, and cards move (`spoken`, `conversation.ts:202`; `#run`)                                                                   | Rebuild it from the event stream                                                                              |
| Transcript                        | Pi entries in DO storage, plus a separate `MessageLog` (`conversation.ts:1213`)                                                                                                    | `MessageLog` can stay; vendor sessions are files in the vendor's home directory                               |
| Untrusted and app-result eviction | On entering a new turn, `changingTurns` (357) writes edits that omit earlier turns' untrusted content (`LEFT_OUT_ENTRY`, 338); `#recalling` puts the plain reply back in its place | Ditto does not own the vendor's session. Start a fresh session per turn and render history from Ditto's store |
| Old screenshots                   | Dropped before each request (`withoutEarlierScreenshots`, 280)                                                                                                                     | No control within a turn                                                                                      |
| Compaction                        | A hook replaces the summary so unverified text does not leak into it (`beforeCompact`, 695)                                                                                        | The vendor compacts its own context. Fresh sessions limit a leak to one turn                                  |
| Steering                          | `submit(whenBusy:"steer")` with a data entry records exactly where the message was read (`steer`, `read`, `withdraw`)                                                              | Needs streaming input; "was it read yet?" and withdraw need vendor support                                    |
| Cancellation                      | `session.abort`, keeping the partial reply (`#keepLastReplySoFar`, `keepCutOff`)                                                                                                   | Interrupt or kill the process; keep the text streamed so far                                                  |
| Crash recovery                    | pi-durable; each tool declares `replay: safe` or `unsafe`                                                                                                                          | Resume by vendor session ID, or restart the turn with a note                                                  |
| Provider faults                   | Pi retries off (757); errors sorted into limit, outage or credential (`lib/provider-fault.ts`), then probed                                                                        | New classifier; probes spend subscription usage                                                               |

**Tools: the context each one needs** [code]

| Tools                                                                                                               | Executes in                                                         | Needs                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `current_time`                                                                                                      | anywhere                                                            | nothing                                                                                                                          |
| `history_search`, `remember`, `write_memory_file`, `memory_search`, `share_with_team`, `used_shared_preference`     | Bot (`bot.ts` 735-783)                                              | running turn ID, the bot's memory and log, source marking                                                                        |
| `open_page`, `use_screen`, `shell`, `publish_file`                                                                  | Bot, then Workspace RPC (`bot.ts` 2630-2780)                        | bot ID, turn ID, abort signal, reviewer; they write approvals, publications and "what was read" onto the turn and broadcast them |
| `list_team`, `create_bot`, `offer_bot`, `assign_task`, `retry_task`, `propose_result`, reading and checking results | Bot, then Workspace (`team.ts` 271-417)                             | the current turn's assignment, result or thread; the set is rebuilt every turn                                                   |
| `find_app_action`, `run_app_action`, `reopen_app_result`, `missing_app`                                             | Bot, Workspace, Credentials, then Composio (`app-tools.ts` 298-379) | turn ID, apps on for this bot, whether the turn has read an app                                                                  |

- `create_bot`, `assign_task` and `run_app_action` use the tool call's `api.callId` as an idempotency key (`team.ts:309,340`; `app-tools.ts:350`). [code]

**Existing building blocks for vendor harnesses**

- `agents` 0.34.0 ships an experimental `agents/harness/container` with `claudeCode()` and `codex()` presets. They run `claude -p --output-format stream-json --verbose --include-partial-messages --dangerously-skip-permissions` with `--resume <session>`, and `codex exec [resume <thread>] --json --dangerously-bypass-approvals-and-sandbox`. [code: `apps/app/node_modules/agents/dist/harness/container/runtime/index.js` 870-1010]
- Those presets have no custom-tool option; Codex takes arbitrary `-c` config strings, and MCP calls appear in its event parser (`mcp_tool_call`). They expect a container on the DO, which Bot lacks. [code, same file]
- `agents/mcp/server` is exported by the installed package, and `@modelcontextprotocol/server` 2.4.0 is in the pnpm store. [code]
- The Claude Code CLI in this sandbox lists `--tools ""` (built-in tools off), `--strict-mcp-config`, `--mcp-config`, `--system-prompt`, `--setting-sources`, `--input-format stream-json` and `--permission-prompts host`. Its help says `--bare` never reads OAuth or the keychain, so **`--bare` cannot use a subscription sign-in**. [ran: `claude --help`]

### Inferences

- **The owner's harness design is feasible in this shape:** extract an interface from `Conversation`, keep Pi as the Cloud implementation, and add a vendor implementation for Local. A Durable Object cannot spawn a process, so it calls a small Node harness service in the CLI over loopback, and the harness calls back to an MCP endpoint backed by Bot.
- Give that endpoint a short-lived token bound to account, bot and turn. The tool closures read Bot's private state, so handlers stay in Bot; the CLI only runs the vendor process.
- Prefer a **fresh vendor session per turn** with history rendered from Ditto's store. It preserves untrusted-content eviction and switching between pairs. It costs prompt-cache reuse and the harness's memory of earlier tool traces.
- Turn off the harness's own shell, file and web tools. Otherwise it acts outside ADR-0009 and ADR-0015 review and the site list.
- A raw model endpoint keeps every row above unchanged, so it is the lower-effort route wherever vendor terms allow it.
- MCP request IDs may change across a harness retry, so idempotency needs a deliberate substitute (e.g. turn + tool + argument digest).

### Gaps

- Not checked here: whether Codex can fully disable its built-in shell; steering, interrupt and approval callbacks in the Codex app-server or either SDK; MCP timeouts when a call waits (`use_screen` can wait five minutes).
- No vendor harness turn was run. `--max-turns` is used by the installed preset but did not show up in a search of this CLI's `--help`.

## 3. How does the ChatGPT sign-in script work, and can a CLI reuse it?

### Takeaway

It is a reusable Node function, but it depends on Sign in with ChatGPT, which the owner says other users cannot use because Ditto is unverified. Local mode should rely on the vendor CLI's own sign-in.

### Cited Findings

- Flow: PKCE to `auth.openai.com/api/accounts/authorize`, `client_id=dynamic_agent_client`, redirect `http://127.0.0.1:1455/auth/callback`, scope `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`. [code: `scripts/chatgpt/sign-in.ts`; Pi's `auth/oauth/openai-chatgpt.js`]
- `scripts/chatgpt/import.ts` signs in locally, posts the credential to `/api/models/chatgpt` with the owner's session cookie, then deletes the local copy. [code]
- After import the Credentials object refreshes it: 3-minute margin, single flight, persisted before use (`credentials.ts` 813-891). [code]
- Recorded lifetimes: access token 1 hour; refresh token 30 days, renewed on refresh. [doc: `docs/feasibility/decision-record.md`]
- `offersChatGPT()` (`credentials.ts` 295-307) gates the feature on a recorded license, and on OpenAI approval when hosted. The repo now has an MIT `LICENSE`, so the decision record's "no license yet" is stale. [code]
- The alternative Codex backend worked from Node and from local workerd on a home network but returned 403 from Cloudflare: "The Codex backend stays local-only" (`decision-record.md:58`). The same record says OpenAI's docs say not to use that endpoint for plan usage (`:319`). [doc]

### Inferences

- With vendor harnesses Ditto stores no subscription credential; the vendor CLI keeps and refreshes it. "Model connection" and "Grant" then need a kind that carries no secret.

### Gaps

- That import fails for other users is the owner's statement, not tested here.

## 4. How does the Workspace talk to the computer, and what runs on a laptop without a Cloudflare account?

### Takeaway

**The whole app starts on a laptop with no Cloudflare account, and the computer image runs in plain Docker; but computer work is refused under `alchemy dev` because its container lacks `NET_ADMIN`.** `Instance` in `workspace.ts` is the right cut for a local computer, with four pieces of coupling around it to handle.

### Cited Findings

**Running locally**

- `alchemy dev --stage dev --no-input`, with an empty home directory, no Cloudflare credentials and placeholder secrets, created D1, R2, Workspace and the Worker as "(local)". `/sign-in` returned 200 ("Sign in · Ditto") and `/api/auth/ok` returned `{"ok":true}`. The successful run took 2 min 21 s, including the image step; an earlier attempt was cut off by a 90-second limit set for the test. [ran]
- This contradicts the README, which tells developers to add a Cloudflare profile first. An account is needed for deploys and for `INCLUDED_MODEL=on`. [ran; code: `alchemy.run.ts`]
- That command is a Vite dev server. It refused a foreign host name with 403 ("This host … is not allowed … add … to `server.allowedHosts`"), so a tunnel needs a host allowance or a packaged build. [ran]

**The cut point: `interface Instance`** [code: `apps/app/src/workspace.ts`]

Declared at 197; container implementation built in the constructor at 1231-1340; chosen by `get #instance()` at 1342; a second implementation, `SyntheticInstance` (477), already serves tests.

| Member                                 | What an implementation must do                                            |
| -------------------------------------- | ------------------------------------------------------------------------- |
| `running`                              | Synchronous truth about whether the computer is up                        |
| `start(policy)`                        | Start with workspace ID and approved sites; return once port 8081 answers |
| `destroy()`                            | Stop it                                                                   |
| `control(path)`                        | HTTP to `control.py`: `/screens`, `/act`, `/isolation`, `/reach`          |
| `shell(path)`                          | HTTP to `shell.py`: `/jobs`, `/jobs/<id>`, `/files/<bot>`, `/probe`       |
| `policy(policy)`                       | Replace the site list live; the answer is checked as an isolation report  |
| `blocked`, `reached`                   | Read the filter's log from a cursor                                       |
| `busy()`                               | Whether a job is running; keeps the computer awake                        |
| `view(screen)`                         | Return a WebSocket-upgrade `Response` carrying VNC                        |
| `files`, `restoreFiles`, `removeFiles` | Per-bot folder as gzip tar with a SHA-256 fingerprint                     |

Coupling that sits **outside** the interface:

1. **Base class.** `Workspace extends Container`; its `schedule`, `sleepAfter` and `renewActivityTimeout` drive idle stop, lifetime, checkpoints and also task and deletion follow-ups that are not about the computer (1214-1227, 1796, 2390, 4374, 4535, 4997).
2. **Stop notification.** `onStop` (3795) and `onActivityExpired` (3787) come from that base class. A local computer that dies must cause the same call.
3. **Isolation verdict.** `#readyForWork` (4340) and the report judge (about 414-472) demand workspace ID, site list, `filter-user-only` and closed probes.
4. **Selection.** The getter offers only synthetic or container; it needs a third branch from configuration. Direct `ctx.container` use elsewhere is only a diagnostic (4132).

**Plain Docker** [ran, `linux/amd64` on Linux]

|                            | Ready     | Isolation          | Direct internet from browser and shell users |
| -------------------------- | --------- | ------------------ | -------------------------------------------- |
| with `--cap-add NET_ADMIN` | about 3 s | `filter-user-only` | blocked                                      |
| without                    | about 3 s | `none`             | connected                                    |

- In both cases a shell job ran as user `shell` in `/work/b1`. The build needed an extra CA for this sandbox's proxy; nothing else changed. [ran]
- **Blocker:** `#readyForWork` throws unless the fence is verified; the only exception is `TEST_HOOKS === "on"` with reason `fence-absent` (4350-4352). Alchemy's local runtime gives containers only `SYS_ADMIN` and `/dev/fuse` (`@alchemy.run/cloudflare-runtime/src/core/Docker.ts` 98-102). [code]
- Ports are unauthenticated: 8081 control, 8083 policy, 8085 shell, 6081+N view-only VNC (`computer/README.md`; `workspace.ts` 153-179). [code]
- The image is x86-64 only: `agent-browser` is the pinned linux-x64 build, and Alchemy forces `linux/amd64`. Apple Silicon needs emulation. [code: `computer/Dockerfile`]

**Host Chromium instead: what is just CDP or a shell, and what assumes the Linux container** [code]

| Piece                                 | Portable                                                                      | Assumes the container                                                                                                                                                   |
| ------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `use_screen` navigate, read           | CDP: `Page.navigate`, accessibility tree (`computer/image/control.py`, `act`) | the verdict from `/run/egress/decisions.jsonl`                                                                                                                          |
| `use_screen` click, type, key, scroll | the action shapes                                                             | `xdotool` on `DISPLAY=:N` (`control.py:402,483-490`); fixed 1280x800 pixel coordinates                                                                                  |
| Live view                             | -                                                                             | Xvfb, x11vnc, websockify (`screen.sh`); noVNC client (`components/live-screen.tsx:212`)                                                                                 |
| Screens                               | one browser and profile each                                                  | one X display each (`screen.sh`)                                                                                                                                        |
| Shared browser                        | `agent-browser` over CDP                                                      | gate on 9223 and UID rules                                                                                                                                              |
| `open_page`                           | fetch and report                                                              | the filter's proxy and decision log                                                                                                                                     |
| `shell`                               | job API, output limits, timeouts                                              | `setpriv` to user `shell`, `/work/<bot>`, `pwd.getpwnam`, fixed PATH, `killpg`, CA paths (`shell.py` 18-60, 118, 289)                                                   |
| Site list                             | a mitmproxy filter; Chrome takes `--proxy-server` (`chrome.sh`)               | enforcement is iptables by user; a program can ignore proxy variables                                                                                                   |
| Health                                | -                                                                             | `/proc`, cgroups (`control.py` 37-135)                                                                                                                                  |
| Copy and prompts                      | -                                                                             | "untrusted shared Linux computer" (`conversation.ts:121`); `/work/<bot>` on the approval card and in the review prompt (`approval-request.tsx:172`; `bot.ts` 2901-2925) |

### Inferences

- On a normal dev stage the computer starts, but `open_page`, `shell` and `use_screen` fail with the fence error. This follows from the two facts above; no bot turn was run to watch it.
- **Smallest working local computer:** the CLI runs the existing image with `--cap-add NET_ADMIN`, and a new `Instance` forwards to its published loopback ports. All tools and safeguards survive, but Docker is required. The ports need a token or loopback-only binding.
- **Host Chromium behind the same interface:** the lowest-churn route is a local service that speaks the `control.py` and `shell.py` HTTP protocols, so `Workspace` is unchanged except for selection, `view` and the isolation policy. Input becomes CDP events; live view becomes a CDP screencast with a new viewer. Use a dedicated profile, never the owner's.
- **The host shell is the bigger risk, not the browser.** Without a container or OS sandbox, a bot command can read SSH keys and vendor credentials. A sounder split is host Chromium for browsing with a container or OS-sandboxed shell, and no shell when neither exists.
- Host Chromium needs an explicit local isolation policy in `#readyForWork`, not a report that claims a fence it lacks.

### Gaps

- Podman, macOS, Windows/WSL and Apple Silicon were not tested. No packaged (non-dev-server) local build was attempted.

## 5. What does authentication need for a single-owner local instance?

### Takeaway

Auth is bound to one fixed origin and requires OAuth and Resend settings, so Local mode needs a pairing sign-in and a set of allowed origins.

### Cited Findings

- `apps/app/src/lib/auth.ts`: fixed `baseURL` (78), `trustedOrigins: [BETTER_AUTH_URL]` (80), secure cookies only when that URL is https (188), client IP only from `cf-connecting-ip` (189). [code]
- WebSocket upgrades require an origin equal to `BETTER_AUTH_URL`'s (`lib/workspace-gateway.server.ts` 81-85). [code]
- GitHub, Google and Resend settings are required configuration (`alchemy.run.ts`). Placeholders are enough to start the app. [code; ran]
- OAuth callbacks are `<BETTER_AUTH_URL>/api/auth/callback/{github,google}`. [doc: `.env.example`]
- Better Auth 1.7.31 supports a dynamic `baseURL: { allowedHosts, fallback, protocol }` and ships one-time-token, device-authorization, anonymous and magic-link plugins. [code: installed `@better-auth/core` `init-options.d.mts` 104-147]

### Inferences

- The CLI mints a one-time link or QR code that creates the single owner's session; other devices repeat it. Changing tunnel hosts cannot use pre-registered OAuth callbacks, and each new host needs a new cookie, so a stable tunnel name matters.
- Move the WebSocket check to the same allowed-host list. Treat a tunnel URL as public: sign-in is then the barrier in front of a machine that runs commands.

### Gaps

- How Better Auth rate-limits when `cf-connecting-ip` is absent was not checked.

## 6. What does Composio need?

### Takeaway

A project API key and outbound HTTPS; no inbound webhook, so it can work locally if someone supplies the key.

### Cited Findings

- Calls go to Composio REST v3.1 with `COMPOSIO_API_KEY`; the Composio user ID is the Ditto account ID (`apps/app/src/composio.ts` 283-285, 547). [code]
- The callback is a browser redirect to `<BETTER_AUTH_URL>/api/apps/return?owner&attempt` (`app-connections.ts`, about 395). No webhook handler was found. [code]
- Without the key, the Apps page says apps aren't set up. [doc: `.env.example`]
- Ditto does not use Composio's optional callback identity verifier. ADR-0019 line 15 says it "needs a public HTTPS address" and "can't work on a local stage", so Local mode keeps that known gap: someone else could open the return address first. [doc: `docs/adr/0019-let-composio-hold-app-access.md`]

### Inferences

- An operator's shared key must not ship in a CLI, so local users bring their own Composio project or go without apps.

### Gaps

- The connection flow was not run on localhost.

## 7. Which decisions constrain or conflict with Local mode?

### Takeaway

Owner-supplied model access already fits. The conflicts are the two-mode definition, container-specific decisions and, above all, ADR-0016 if bots get the host machine.

### Cited Findings

All from `docs/adr/`, `GLOSSARY.md` and `docs/feasibility/decision-record.md` [doc].

- **ADR-0003, supports:** "Every model request uses access supplied by the workspace owner, including during testing." "Ditto supplies no shared upstream key". It names the ChatGPT plan as a first connection, which needs revising for Cloud.
- **ADR-0009, constrains:** "Approval covers the version shown to the owner", and the bot cannot "carry it out through another channel". A harness's own shell would be such a channel.
- **ADR-0011, amend:** "Ditto runs in two modes: self-deployed, where the owner runs Ditto on their own Cloudflare account, and hosted, where one operator runs Ditto for other people." Local is a third.
- **ADR-0013, amend:** each Workspace owns one Cloudflare Container, viewed over VNC.
- **ADR-0014, constrains:** a workspace starts with no approved sites, and the instance must confirm the policy with probes run as the browser and shell users.
- **ADR-0015, constrains:** an unused Allow once "covers only the same bot, task and exact command". "The Workspace enforces membership, approved sites and exact approvals in code."
- **ADR-0016, the main conflict with a host shell:** "Assume that code can read the shared disk, observe the browser and control the desktop." "The browser starts with a fresh profile."
- **ADR-0018, any port must keep:** "A Durable Object can be reset between any two awaits, and other requests run while one waits."
- **GLOSSARY.md:** _Shared computer_ is an "on-demand Linux computer" with "no authority to use the owner's accounts"; _Model connection_ covers "the holder's own plan or API key"; _Operator_ already covers an owner running Ditto for themselves.
- **Decision record line 61, a precedent:** "Ditto stays local-only, and model turns run under Node from the owner's machine".

### Inferences

- A new ADR should define Local mode, its computer trust boundary and which party runs the agent loop.

### Gaps

- ADR-0012 (rejected) covers a remote CDP browser on Cloudflare; its reasons do not settle host Chromium.

## 8. How much is ported or reused for each architecture?

### Takeaway

Running the same bundle under workerd reuses almost everything; a Node rewrite touches about 13,500 lines; a cloud control plane with a local connector has clean cuts but needs a relay and keeps conversations in the cloud.

### Cited Findings

Counted with `wc -l`: server core about 20,150 lines; server library, auth and email about 2,230; UI about 21,900; `computer/image` and `computer/filter` 1,777. [ran]

| Option                                    | Reused                                                                   | Changed or new                                                                                                                                              | Natural cuts                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| (a) Same Worker under workerd, plus a CLI | Nearly all                                                               | CLI, packaged runtime, pairing, local computer, model route                                                                                                 | `Instance`, `Transport` or `Conversation`, auth configuration                                        |
| (b) Node server                           | UI, tasks/threads/timeline logic, pi-durable (ships Node SQLite storage) | Workspace, Bot, Credentials and Conversation (11,263 lines) plus about 2,230 of server library; shims for DO storage, alarms, sockets, RPC ordering, D1, R2 | the storage types in section 1                                                                       |
| (c) Cloud plane + local connector         | All cloud code, auth, R2, fixed URL                                      | Outbound WebSocket multiplexer, connector CLI, presence, offline faults                                                                                     | `Instance` (`workspace.ts:197`); `Transport.fetch` (`conversation.ts:51`) or a remote `Conversation` |

### Inferences

- **Recommend (a).** It matches the requested "CLI plus tunnel", needs no Cloudflare account to run, and keeps one codebase. Order: packaged workerd launch; pairing and allowed hosts; local computer through `Instance`; then the vendor `Conversation`.
- (c) removes the tunnel and changing-origin problems, but needs a hosted service that sees conversations and can order commands on the user's machine. The same `Instance` and `Conversation` cuts serve (a) and (c), so (a) does not close off (c).
- (b) has no advantage that offsets re-implementing ADR-0018's guarantees; a Node sidecar can host the vendor SDKs beside workerd.
- Relative effort: raw provider small; container `Instance` small to medium; pairing medium; host-Chromium service and viewer medium; vendor-harness `Conversation` large.

### Gaps

- Packaging workerd and the Vite build output into an installable CLI is unproven here. A search of the repo's GitHub issues found none proposing a local mode, tunnel or CLI.
