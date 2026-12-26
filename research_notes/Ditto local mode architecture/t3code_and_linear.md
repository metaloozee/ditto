# T3 Code and Linear Code

## How is T3 Code installed, split and run, and how does it keep state?

### Takeaway

T3 Code is one Node server per host that owns the agent processes, terminals, Git and a SQLite database; web, desktop and mobile apps are thin clients over one authenticated WebSocket. The browser can close or drop without stopping work, because the server commits every command and event before acting.

### Cited Findings

- All T3 Code citations are at commit `d79492653acde68d23e3949cd38c5c22fe6ec84d` (2026-12-26). The code was read, not run. "(Docs)" marks a claim taken from the repo's docs; "(Code)" marks something seen in source. [commit](https://github.com/pingdotgg/t3code/tree/d79492653acde68d23e3949cd38c5c22fe6ec84d)
- (Docs) Install with `curl -fsSL https://t3.codes/install.sh | sh`, or try it with `npx t3@latest`. `t3` starts the server and opens the web app, `t3 serve` skips the browser, `t3 up` sets up remote access and the background service. [install.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/install.md#L9-L33), [cli.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/cli.md#L9-L26)
- (Code) The server package is `t3`, MIT, and depends on `@anthropic-ai/claude-agent-sdk`, `@cursor/sdk`, `node-pty`, `playwright-core` and Effect. [package.json](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/package.json)
- (Docs) Execution stays in the environment that owns the workspace; clients control it over authenticated RPC. [01_architecture.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/01_architecture.md#L3-L18)
- (Docs) A command is serialized, decided without I/O, then events, projections, the receipt and pending side effects commit in one database transaction. Side effects run after the commit. Acknowledgement means "intent committed", not "work done". [01_architecture.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/01_architecture.md#L30-L57)
- (Docs) It is not pure event sourcing: projections are persisted and cannot be rebuilt from the log, which keeps only a bounded replay window. [01_architecture.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/01_architecture.md#L30-L57)
- (Code) Storage is SQLite in WAL mode. [Sqlite.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/persistence/Sqlite.ts#L82), [config.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/config.ts#L162)
- (Code) Clients use Effect RPC over a WebSocket at `/ws`. A protocol version mismatch returns 426, and each RPC checks scopes. [ws.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/ws.ts#L5186-L5262)
- (Code) The server sends a heartbeat after 20 s idle. [socketHeartbeat.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/socketHeartbeat.ts#L8-L11)
- (Docs) One client supervisor owns all retries, with jittered capped backoff. Returning to the foreground probes the socket before replacing it. The replay cursor is a sequence number plus an event log ID; an unknown pair gets a fresh snapshot. Cached state stays readable offline. [09_connection-runtime.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/09_connection-runtime.md#L9-L87)

### Inferences

- Ditto's rule "write down what is owed before acting" (its ADR 0018) matches T3's outbox, so local mode could keep that contract on SQLite.

### Gaps

- No runtime behaviour was tested.

## How does T3 Code use the user's subscriptions, provider by provider?

### Takeaway

T3 drives each vendor's own CLI or SDK on the host, and that tool keeps its own login. There are two exceptions: an official OpenAI token-sharing sign-in where T3 stores the tokens, and an opt-in Claude usage feature that reads Claude's saved token.

### Cited Findings

**Claude**

- (Code) T3 calls the Claude Agent SDK `query()` and points `pathToClaudeCodeExecutable` at the user's installed `claude`, with `canUseTool`, partial messages, `resume`/`sessionId` and `mcpServers`. [ClaudeAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L3190-L3262)
- (Code) To detect login, it starts the SDK with a prompt that never yields, so no model request is made, then reads account, subscription type, models and usage from the initialization result. [ClaudeProvider.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/ClaudeProvider.ts#L666-L754)
- (Code) Sign-in runs the unmodified `claude auth login`, passes the pasted one-time code to stdin, and confirms with `claude auth status --json`. A source comment says T3 never reads, stores or sends Claude's credentials. [ClaudeAuth.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/ClaudeAuth.ts#L21-L57)
- (Code, conflicts with that comment) `claudeResetCredits.ts` reads the OAuth access token from `.credentials.json` (not on macOS) and calls Anthropic's usage and reset endpoints. [claudeResetCredits.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/claudeResetCredits.ts#L196-L300) The driver calls it only when the per-instance `usageAccess` setting is allowed, and that defaults to false. [ClaudeDriver.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/Drivers/ClaudeDriver.ts#L300-L400) It is not used for inference.
- (Code) Multiple accounts use `CLAUDE_CONFIG_DIR`. [ClaudeHome.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/Drivers/ClaudeHome.ts#L48-L89)

**Codex**

- (Code) T3 spawns `codex app-server` and speaks its JSON-RPC: `thread/start`, `thread/resume`, `turn/start`, `turn/steer`, `turn/interrupt`, plus streamed notifications. [codexLaunchArgs.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/codexLaunchArgs.ts#L27), [CodexAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L6352-L6508)
- (Code) Sign-in uses `account/login/start`: `chatgpt` with a localhost callback on the same machine, or `chatgptDeviceCode` when the user is remote. Codex keeps owning `auth.json`. [CodexCliAuth.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/CodexCliAuth.ts#L31-L146)
- (Code) A second path uses OpenAI's token sharing: T3 runs the OAuth flow, stores the tokens, and gives Codex a custom Responses provider at `api.openai.com/v1`. [CodexChatGptAuth.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/CodexChatGptAuth.ts#L80), [CodexManagedRuntime.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/CodexManagedRuntime.ts#L25-L99)

**Others (Docs)**

- Grok Build runs through the bundled Cursor SDK with its own login or `CURSOR_API_KEY`. [providers-grok.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/providers-grok.md#L3-L21)
- OpenCode runs as a managed local server or an external server URL. [providers-opencode.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/providers-opencode.md)
- Copilot uses its CLI login or a `gh` login. [providers-copilot.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/providers-copilot.md)
- Any ACP Registry agent works, with credentials left in the agent's own store. [providers-acp.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/providers-acp.md)

**Vendor rules**

- Anthropic, 30 October 2026: when signed in with a Claude plan, the Agent SDK and `claude -p` still draw from subscription limits; the June split into a separate credit is paused. [Claude Help Center](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
- Anthropic's legal page says developers building products, including on the Agent SDK, should use API keys, may not offer Claude.ai login in their own app or route requests through plan credentials for users, and may not collect, store or intermediate Claude credentials. It also says this does not prevent an end user signing in to the unmodified Claude Code binary with their own subscription. [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance)
- The same page says products that preinstall or run Claude Code must accept the Commercial Terms, leave the binary and its login methods unmodified, and not pay for or resell usage. [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance)
- OpenAI documents ChatGPT plan use for open-source and locally hosted apps. Paid or remotely hosted apps must submit an interest form. [OpenAI token sharing](https://developers.openai.com/siwc/token-sharing-open-source)
- OpenAI documents running `codex app-server` with such a token. [OpenAI app-server guide](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)

### Inferences

- The safest Claude design for Ditto is to run the user's own installed `claude` with its own login, never show a "Sign in with Claude" of Ditto's own, and never read the token file.
- The Anthropic page pulls both ways for SDK-driven apps on a subscription. T3 doing it is precedent, not permission; ask Anthropic before a commercial launch.
- OpenAI is the clearer case while Ditto local mode is open source or locally hosted.

### Gaps

- Whether Anthropic treats an Agent SDK wrapper around the user's own binary as "routing requests through plan credentials" is not stated.
- Grok, Copilot, OpenCode, Kiro and Antigravity terms were not checked.

## What is the adapter interface, and how would custom tools be added?

### Takeaway

Each provider is a driver that turns native messages into one shared event union and declares its capabilities. T3 gives agents its own tools through an authenticated MCP server on the host, which is the obvious place for Ditto's computer tools.

### Cited Findings

- (Code) `ProviderDriver` has a config schema and a `create` that returns an instance with a status snapshot, an orchestration adapter, text generation, and optional auth and model refresh. [driver.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/packages/provider-core/src/server/driver.ts#L48-L155)
- (Code) Eleven drivers are built in: Codex, Claude, Cursor/Grok Build, fx, OpenCode, Copilot, Antigravity, Kiro, Pi, Muse and ACP Registry. [builtInDrivers.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/builtInDrivers.ts#L33-L45)
- (Code) The event union covers sessions, turns, messages, turn items, command output, approval requests, plans, subagents and a terminal event. The terminal event can carry a rate limit flag and a reset time. [ProviderAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/packages/provider-core/src/server/ProviderAdapter.ts#L155-L334)
- (Code) An approval reply is `{requestId, decision, feedback, answers}` for every provider. [ProviderAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/packages/provider-core/src/server/ProviderAdapter.ts#L757-L761) Codex raises approvals as server requests such as `item/commandExecution/requestApproval`. [CodexAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L7489-L8011)
- (Code) Capabilities are declared per provider. Claude has native resume, steering and fork, but its pending requests do not survive a restart. [ClaudeAdapterSupport.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterSupport.ts#L52-L150)
- (Docs) Orchestration reads capabilities, never provider names, and never fakes a missing permission mode. Model lists come from a bundled plus remote manifest. Tests replay fixtures recorded from real providers. [03_providers.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/03_providers.md#L3-L114)
- (Code) Claude receives T3's tools as an HTTP MCP server with an authorization header per thread. [ClaudeAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L3387-L3411) Codex receives them as `mcp_servers.t3-code` config when the thread starts. [CodexAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L1976-L2008)
- (Docs) The agent browser is headless Chromium on the host, streamed to clients. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L82-L101)

### Inferences

- Ditto could expose chat, task and desktop tools through one loopback MCP server with a token per bot. That works with Claude and Codex without changing either.
- Start with two adapters, Claude and Codex. T3's largest cost is adapter code; its Claude adapter alone is about 20,000 lines.

### Gaps

- T3 does not provide a full shared desktop, so Ditto's Linux computer has no direct counterpart here.

## How does remote access work, step by step?

### Takeaway

T3's managed path gives each host its own Cloudflare named tunnel. A small cloud relay only introduces devices to hosts; the app traffic goes straight to the host's tunnel address, and the host issues its own sessions.

### Cited Findings

**Routes**

- (Docs) Direct LAN, Tailscale, SSH and T3 Connect change only the route, not how work runs. [05_remote.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/05_remote.md#L3-L18)
- (Docs) The hosted web app at `app.t3.codes` keeps its host list in the browser and connects directly to the host. [05_remote.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/05_remote.md#L48-L53)
- (Docs) The hosted app needs an HTTPS host, through T3 Connect or Tailscale HTTPS. On a plain-HTTP LAN, the user opens the host's own page or uses a native app. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L49)
- (Docs) Tailscale is `t3 serve --tailscale-serve` or `t3 pair --tailscale`. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L58-L63) The desktop app can install and start the server over SSH and forward its port. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L73-L80)

**Pairing without an account**

1. (Docs) `t3 up --lan` or `t3 serve --lan`, then `t3 pair`, prints a QR code and URL. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L48)
2. (Code) The one-time secret sits in the URL fragment, so it is not sent in the page request. [hostedPairing.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/web/src/hostedPairing.ts#L51-L65) It lasts 5 minutes. [PairingGrantStore.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/auth/PairingGrantStore.ts#L326)
3. (Code) A browser swaps it for a cookie at `/api/auth/browser-session`; other clients get a bearer or DPoP token at `/oauth/token`. [environmentHttp.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/packages/contracts/src/environmentHttp.ts#L543-L587)
4. (Code) The client gets a 5-minute WebSocket ticket and opens `/ws`. Sessions last 30 days. [SessionStore.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/auth/SessionStore.ts#L496-L497) (Docs) Tickets keep long-lived tokens out of socket URLs. [04_environment-auth.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/04_environment-auth.md#L35-L38)

**T3 Connect**

1. (Docs) `t3 up` or `t3 connect` prints a sign-in link that can be completed on any device. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L10)
2. (Docs) The host links to the account and pins the relay's signing key. [06_t3-connect.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/06_t3-connect.md#L14-L36)
3. (Code) The relay allocates a Cloudflare tunnel and DNS name whose ingress sends that hostname to the host's local server and everything else to 404. [ManagedEndpointProvider.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/infra/relay/src/environments/ManagedEndpointProvider.ts#L892-L894)
4. (Code) The host runs `cloudflared` with the tunnel token in its environment, falls back to HTTP/2 when QUIC fails, and checks readiness. [ManagedEndpointRuntime.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/cloud/ManagedEndpointRuntime.ts#L1108-L1141)
5. (Docs) A second device signs in to the same account and sees its hosts. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L11)
6. (Code) The relay sends the host a signed request, valid for 2 minutes, to mint a one-time credential bound to that device's key, and verifies the signed reply. [EnvironmentConnector.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/infra/relay/src/environments/EnvironmentConnector.ts#L585-L695)
7. (Docs) The device redeems the credential directly with the host. The relay never sees session tokens. [06_t3-connect.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/06_t3-connect.md#L16-L26)
8. (Docs) These sessions last an hour and renew only through the relay, so unlinking cuts a device off. [06_t3-connect.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/06_t3-connect.md#L87-L93)

**Limits**

- (Docs) Confidentiality is TLS per network hop; Connect has no key exchange of its own. [06_t3-connect.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/06_t3-connect.md#L75-L79)
- (Docs) Tunnels are cleaned up after 5–10 minutes offline. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L156) Free accounts get 3 hosts; paid plans get 10 or 100. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L43)
- (Docs) Webhooks are the one kind of traffic the relay forwards. [06_t3-connect.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/06_t3-connect.md#L7-L12)

### Inferences

- This fits Ditto well: it already runs on Cloudflare, so its Worker can be the broker and allocate a tunnel per machine.
- Serve the Ditto UI from the tunnel hostname itself. Page, API and WebSocket then share one HTTPS origin, which avoids mixed content and most cross-origin work.
- Cloudflare can technically see this traffic because TLS ends at its edge. If Ditto wants to promise otherwise, it needs Paseo- or Happy-style end-to-end encryption.

### Gaps

- Cloudflare's tunnel limits and cost at Ditto's scale were not checked.

## How does it stay running, update and prevent sleep?

### Takeaway

T3 installs a per-user service, updates with rollback, and keeps the machine awake only while work runs. A sleeping host is still unreachable.

### Cited Findings

- (Docs) It uses a systemd user service with linger, a macOS LaunchAgent, or Windows Task Scheduler, and never root. [background-service.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/background-service.md#L47-L90)
- (Docs) A stable launcher installs immutable versions, snapshots the database, tries the new version, then commits or rolls back. Interrupted threads recover with crash caps. [07_server-updates.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/07_server-updates.md#L3-L83)
- (Code) Keep-awake uses `caffeinate`, `systemd-inhibit` or the Windows API, only while work runs plus 60 s. [KeepAwake.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/background/KeepAwake.ts#L25-L116)
- (Docs) The host must stay awake and running. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L3)

### Inferences

- Ditto's local mode needs a clear "your computer is offline" state, and scheduled bot work will be missed while the machine sleeps.

### Gaps

- None material.

## What is its security posture?

### Takeaway

T3 is not a sandbox. A paired device has, by default, the same power as a shell on the host, and new threads default to Full access.

### Cited Findings

- (Docs) SECURITY.md says the environment is not a sandbox, a full-scope session equals a shell as the OS user, and full scope is the default grant. [SECURITY.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/SECURITY.md#L14-L37)
- (Docs) Modes are Supervised, Auto-accept edits, Auto and Full access. Full access is the default. [permission-modes.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/permission-modes.md#L5-L12)
- (Code) Claude modes map to `default`, `acceptEdits`, `auto` and `bypassPermissions`. [ClaudeAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L4467-L4476) Codex modes map to approval policy plus read-only, workspace-write or full-access sandboxes. [CodexAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L867-L915)
- (Docs) By default any device signed in to the account can connect. Hosts can require a short code for new devices. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L39)
- (Docs) Pairing links can carry narrower scopes. [remote-access.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/remote-access.md#L155)

### Inferences

- Ditto's bots act more freely than a coding agent, so running the existing Linux computer image in a local container is safer than handing them the host desktop. Make new-device approval the default.
- An agent CLI running outside that container can still act on the host, so its built-in shell and file tools need restricting or the CLI must run inside.

### Gaps

- No security audit was attempted.

## What is "Linear Code"?

### Takeaway

Linear Code is real: it is Linear's cloud coding agent, and it does not use the user's subscription. The user most likely means Linear Workbench's local agents, which run Codex or Claude Code on the user's computer with their existing subscription.

### Cited Findings

- "Linear Code is the cloud coding agent built into Linear." It runs in Linear's managed sandboxes and is billed in Linear credits. [Linear docs](https://linear.app/docs/linear-cloud-coding-agent), [Linear Code](https://linear.app/code)
- Workbench is an opt-in beta. Its menu lists **Linear code** under **Cloud**, and **Add device…** under **Devices** for local coding. [Workbench docs](https://linear.app/docs/workbench)
- Local agents need the Linear desktop app on that computer, a connected device, a sign-in per agent and chosen folders. They use the subscription the user already pays for, not Linear credits, and subscriptions do not apply to cloud coding. [Workbench docs](https://linear.app/docs/workbench)
- A local session can be started or continued from Linear's mobile app while the agent runs on the connected computer. It pauses on sleep and reconnects on wake. [Workbench docs](https://linear.app/docs/workbench)
- Linear announced it as running local agents with the subscriptions you already have. [Linear on X](https://x.com/linear/status/2131410699670962434)

### Inferences

- High confidence on what the product is. Moderate-to-high confidence that the user means Workbench local agents, since only that part matches "use the user's subscription".

### Gaps

- Linear is closed source. Its transport, relay, encryption and credential handling are undocumented in the pages read.

## Which comparable products matter?

### Takeaway

There are three remote patterns: a vendor or private relay that carries traffic, an end-to-end encrypted relay, and a direct tunnel or tailnet. Products that use subscriptions almost all run the vendor's own CLI.

### Cited Findings

- **Claude Code Remote Control:** outbound HTTPS only, no inbound port. Traffic goes through Anthropic's API, and transcripts are stored there while connected. Subscription login only. [Docs](https://code.claude.com/docs/en/remote-control)
- **Paseo:** a local daemon plus an untrusted relay with Noise end-to-end encryption. The daemon's public key travels in the pairing link's fragment. [Relay encryption](https://paseo.sh/docs/security/relay-encryption) It never extracts, stores or transmits provider credentials. [Security](https://paseo.sh/docs/security)
- **Happy (original CLI):** a CLI wraps Claude Code and sends encrypted blobs through a store-and-forward relay that cannot read them. [How it works](https://happy.engineering/docs/how-it-works/) The page's metadata says Happy is now a desktop app with its own runtime.
- **OpenCode:** the server serves its own web UI. `opencode pair` prints a one-use, 5-minute link, and `--remote` uses the OpenTunnel relay, described as end-to-end encrypted. [Web docs](https://opencode.ai/docs/web/)
- **OpenClaw:** a loopback gateway reached through Tailscale Serve, SSH or a trusted bind. [Remote access](https://docs.openclaw.ai/gateway/remote)
- **Conductor:** a Mac app with an iOS remote; traffic is end-to-end encrypted, and the Mac must be awake with the app open. [Remote control](https://www.conductor.build/docs/reference/remote-control) It accepts Claude and Codex subscriptions. [Providers](https://www.conductor.build/docs/guides/providers)
- **Omnara:** its launch post described local Claude Code and Codex sessions on the user's subscription, shown in web and mobile apps, with a hosted sandbox when the machine goes offline. [Launch HN](https://news.ycombinator.com/item?id=46991591) Its main repo now describes a managed cloud agent platform. [GitHub](https://github.com/omnara-ai/omnara)

### Inferences

- OpenCode's "server serves its own UI, one-time link, optional tunnel" is the smallest version of what Ditto wants. T3 Connect is the fuller version with accounts.

### Gaps

- Conductor's and Omnara's relay designs were not found in the pages read.
- OpenClaw's subscription handling was not checked.
