# DuskBot: architecture from source

Read at commit `22d8c42936340d5cfbed8c0bb7cefa6f88be34fa` (v0.2.49), 2026-12-26. The code was read, never run. "Code" and "Docs claim" mark which kind of evidence a finding rests on.

## 1. What is it, how is it installed and started, and how mature is it?

### Takeaway

DuskBot is the closest existing product to Ditto's Local mode: one Node server on the user's machine, with web, desktop and phone clients. Its licence forbids commercial use, so copy ideas, not code.

### Cited Findings

- Docs claim: a "free Grok bot alternative that runs on your own models", where bots are contacts in a desktop app — [README](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/README.md#L5-L27)
- The licence is PolyForm Noncommercial 1.0.0. The repo says it is "source-available, not open source" and commercial use needs a separate licence. The original OpenMausBot code it was forked from stays Apache 2.0 — [LICENSING.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/LICENSING.md)
- **Conflict:** its Product Hunt listing calls it "100% free and open source" (seen in a search excerpt only) — [Product Hunt](https://www.producthunt.com/products/dusk-bot)
- It is young and active: created 2026-11-05, 918 stars, 137 forks, 92 open issues and PRs, last push 2026-12-26 (GitHub data read on that date) — [repository](https://github.com/DuskBotAI/duskbot)
- The latest release is v0.2.49 (2026-12-22), with Mac, Windows, Linux, Android, npm-tarball and Docker builds — [release](https://github.com/DuskBotAI/duskbot/releases/tag/v0.2.49)
- Stack: TypeScript, Node 24 or newer, pnpm, Electron — [package.json](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/package.json)
- CLI install is a tarball from GitHub releases, not the npm registry. `duskbot` or `duskbot start` runs guided setup and then the server — [cli-onboarding.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/cli-onboarding.md)
- Code: commands include `setup`, `start`, `serve`, `pair`, `sessions`, `status`, `login`, `access` and `service`. Access flags are `--local`, `--tunnel`, `--tailscale`, `--domain` and `--public-url` — [cli.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/cli.ts#L45-L154)
- Docs claim: first launch picks AI access, signs in, picks a model, then optionally sets up a phone; the workspace opens at a local address — [cli-onboarding.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/cli-onboarding.md)

### Inferences

- The start flow (AI first, remote access optional and last) suits Ditto's CLI.
- OpenMausBot's Apache 2.0 code is the only part of this lineage that is safer to reuse, and it must come from the original project.

### Gaps

- The clone was shallow, so the total commit count is unknown.
- dusk.bot's own docs pages were not read, only search excerpts.

## 2. How does it use the user's subscriptions?

### Takeaway

It mostly runs the vendor's own CLI as a child process and lets that CLI own the login. ChatGPT also has an official direct route. One part breaks this pattern: the usage meter reads and renews Claude tokens itself, using a client ID and user agent that present it as Claude Code. Ditto should not copy that.

### Cited Findings

**Providers**

- Docs claim: plan sign-in for Claude Code, Codex, Gemini, Grok, Copilot, Cursor, Kimi, Qwen, OpenCode and others, plus API keys, Ollama, LM Studio and custom ACP agents. Sign-in engines run their own tool loop and get DuskBot's tools through an MCP server mounted for each turn — [README](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/README.md#L147-L154)
- Code: most other CLIs are driven through the Agent Client Protocol (ACP) over stdio — [server/drivers/acp](https://github.com/DuskBotAI/duskbot/tree/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/acp)
- Docs claim: any stdio ACP command can be added by config, and its permission requests become approval cards — [custom-engines.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/custom-engines.md)

**Claude**

- Code: drives `claude` with stream-json in both directions, keeping one CLI process per thread — [claude.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/claude.ts#L1-L2)
- Code: isolates the CLI with `--strict-mcp-config` and `--setting-sources project`, and sets a permission mode — [claude.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/claude.ts#L976-L1018)
- Code: sends permission prompts to its own MCP tool — [claude.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/claude.ts#L1101-L1112). It resumes by session ID — [claude.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/claude.ts#L1296-L1297)
- Code: removes an inherited `ANTHROPIC_API_KEY`, because it "would flip a subscription login to pay-as-you-go" — [claude.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/claude.ts#L146-L147)
- Code: login runs the unmodified `claude auth login`, shows its link, relays the pasted code, and confirms with `claude auth status --json` — [claude-login-auth.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/claude-login-auth.ts#L1-L21)
- Code: a cross-process lock lets only one CLI renew a login at a time, because refresh tokens rotate — [login-renewal.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/login-renewal.ts#L1-L8)

**Conflict: the login comment and the usage meter**

- The login file says there is "no OAuth client code in this repository" — [claude-login-auth.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/claude-login-auth.ts#L1-L6)
- The usage meter does contain some. It hard-codes a Claude client ID and a `claude-cli/…` user agent — [plan-usage-renewal.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/plan-usage-renewal.ts#L43-L45). It then posts the refresh token to Anthropic's token endpoint — [plan-usage-renewal.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/plan-usage-renewal.ts#L449-L453)
- It reads tokens from the CLI's credentials file or the macOS Keychain — [plan-usage-credentials.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/plan-usage-credentials.ts#L162-L190)
- It calls provider usage endpoints directly, including `api.anthropic.com/api/oauth/usage` and `chatgpt.com/backend-api/wham/usage` — [plan-usage.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/plan-usage.ts#L81-L89)

**Codex and ChatGPT**

- Code: drives `codex app-server` with JSON-RPC over stdio — [codex.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/codex.ts#L8). Before starting a turn it checks that the sandbox Codex reports matches the one requested — [codex.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/codex.ts#L203-L212)
- Code: a second route uses "Sign in with ChatGPT": PKCE, a loopback callback and the scope `chatgpt.tokens.use.direct` — [chatgpt-plan-auth.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/chatgpt-plan-auth.ts#L10-L17). It passes the token to Codex as a custom model provider at `api.openai.com/v1` — [codex.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/codex.ts#L104-L112)
- OpenAI documents this plan usage "for open-source and locally hosted apps". Paid or remotely hosted apps must complete an interest form — [OpenAI](https://developers.openai.com/siwc/token-sharing-open-source)

**Provider terms**

- Anthropic does not permit third-party developers to offer Claude.ai login in their apps, to route requests through plan credentials for their users, or to collect, store or intermediate credentials or session tokens. It does not prevent an end user signing in to the unmodified Claude Code binary with their own subscription — [Anthropic](https://code.claude.com/docs/en/legal-and-compliance)
- Anthropic also says developers building products, including with the Agent SDK, "should use API key authentication" — [Anthropic](https://code.claude.com/docs/en/legal-and-compliance)
- DuskBot's own proposal says Google forbids third-party use of its consumer CLI logins and suspends accounts. This is DuskBot's reading; Google's terms were not checked — [providers-unified.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/providers-unified.md)

**Limits**

- Code: reads Claude's rate-limit events and separates engine, model and credit limits — [claude-limits.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/claude-limits.ts#L16-L66)
- Code: can fail over to a different engine, but never to another login of the same subscription, because "rotating accounts to get past a provider's usage limit breaks its terms" — [limit-failover.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/limit-failover.ts#L18-L25)

### Inferences

- The best route for Ditto is the unmodified `claude` and `codex app-server` on the user's machine, with vendor-owned login and API keys stripped from the child environment.
- Reading or renewing Claude tokens, as DuskBot's usage meter does, sits badly with Anthropic's rule on collecting or intermediating tokens. Use the CLI's own limit events instead.
- Whether a commercial Ditto that drives the user's local Claude Code is allowed is a judgement about the terms, not something they state directly.

### Gaps

- No written confirmation from Anthropic for this product shape was found.
- Whether a free, source-available or paid Ditto qualifies for OpenAI's local-app route was not established.

## 3. How does remote access work?

### Takeaway

The server stays on loopback, and remote traffic enters through a separate path that always needs a paired session. The hosted `--tunnel` command does not work today. The working options are Tailscale, your own domain or proxy, and a one-line server installer that uses a relay or a Cloudflare quick tunnel.

### Cited Findings

**Tunnels**

- Code: tunnelled requests arrive on a private IPC listener, "so request-auth always demands a paired session" — [tunnel.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/tunnel.ts#L1)
- Code: `--tunnel` is designed as an account login, then a Cloudflare named tunnel, with a pinned `cloudflared` downloaded once — [tunnel.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/tunnel.ts#L199-L275)
- Code: the tunnel token is not passed in argv, the environment or logs — [managed-companion-tunnel.mjs](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/electron/managed-companion-tunnel.mjs#L208-L231). The public address's identity is checked before it is reported ready — [managed-companion-tunnel.mjs](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/electron/managed-companion-tunnel.mjs#L264-L284)
- **The hosted service is off.** Code says dusk.bot "does not run the secure access service behind `duskbot login` and `--tunnel` right now" — [tunnel.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/tunnel.ts#L121-L128). The self-hosting guide agrees — [self-hosting.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/self-hosting.md#L157-L160)
- **Conflict:** the iOS guide still describes managed HTTPS as the desktop default — [ios-companion.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/ios-companion.md)
- Docs claim: the server installer recommends a Cloudflare quick tunnel (`*.trycloudflare.com`, no account). Its name changes on restart, and the link agent tells the app the new one — [self-hosting.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/self-hosting.md#L50)
- Code: linked servers also keep a quick tunnel as a backup path, carrying frames already sealed end to end — [agent.mjs](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/apps/link-service/agent.mjs#L1298-L1330)
- Code: `--tailscale` uses Tailscale Serve — [cli.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/cli.ts#L724-L732)
- Docs claim: `--domain` downloads Caddy and gets a certificate from Let's Encrypt — [self-hosting.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/self-hosting.md)

**End-to-end encryption**

- Docs claim: the app-to-server link seals frames with AES-256-GCM and falls back across SSH, WebSocket, WebRTC, a Cloudflare relay and its own relay — [link-service README](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/apps/link-service/README.md)
- Docs claim: the relay is a Worker with one Durable Object per tunnel and hibernating WebSockets, and it holds no key. DuskBot estimates about $680 a month per 1,000 normal users — [link-relay README](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/apps/cloudflare/link-relay/README.md)
- With the managed HTTPS address, Cloudflare terminates TLS, so that path is not end to end — [ios-companion.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/ios-companion.md)

**Pairing and sessions**

- Code: a 12-letter, single-use code lasts 5 minutes. Only hashes of codes and session tokens are stored. Sessions last 30 days and renew, up to 180 days — [sessions.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/sessions.ts#L13-L41)
- Code: the pairing link puts the code in the URL fragment (`/pair#code=…`), which browsers do not send to the server — [cli.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/cli.ts#L294-L295)
- **Conflict:** the README and self-hosting guide say five wrong codes lock an address for 10 minutes — [README](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/README.md#L254). The pairing code uses 10 failures in 60 seconds, then a 60-second lock — [sessions.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/sessions.ts#L35)
- Code: cookies are HttpOnly, SameSite=Lax and Secure on HTTPS, and their name includes the port and workspace ID — [request-auth.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/request-auth.ts#L297-L310). Changes must prove same origin — [request-auth.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/request-auth.ts#L675-L682)
- Code: any forwarding header or IPC peer removes local trust — [request-auth.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/request-auth.ts#L219-L229)
- Code: client sessions are limited by a default-deny route list — [request-auth.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/request-auth.ts#L316-L490)
- Docs claim: a proxy must forward the real `Host`, set `X-Forwarded-Proto`, support WebSocket upgrades and not buffer events — [self-hosting.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/self-hosting.md)

**Sleep and background running**

- Docs claim: a sleeping computer runs nothing, and "Keep this computer awake" is off by default — [ios-companion.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/ios-companion.md)
- Code: `duskbot service install` sets up systemd or launchd with restarts — [service-unit.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/service-unit.ts#L35-L135). Windows is not supported — [service-cli.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/service-cli.ts#L53)

### Inferences

- Copy the separate ingress path. It avoids mistaking tunnel traffic from local `cloudflared` for the owner.
- Any browser needs a stable origin to keep its cookie. A quick tunnel's name changes on restart, so a plain browser would need the new link and a new pairing. DuskBot's app avoids this through its link agent.
- Its end-to-end link ends in its own app. A plain browser client cannot get the same guarantee simply by using the tunnel.
- A named tunnel or relay for browsers needs a service someone operates. DuskBot's own hosted version being off shows that cost.

### Gaps

- No tunnel was tested, and the hosted service's live status was not probed. "Off" rests on the code and docs at this commit.
- No keep-awake handling was found for the headless CLI; the search was not exhaustive.
- Cloudflare's limits for quick tunnels, including event streams, were not checked.

## 4. What computer does the bot get, and how is it sandboxed and shown?

### Takeaway

A bot can use its own browser, a Linux desktop container, a cloud desktop, or the user's real screen by opt-in. The container is well restricted. The engine CLI itself has no DuskBot sandbox by default on a personal machine.

### Cited Findings

- Docs claim: each bot has a browser. A full desktop can be a cloud desktop, a container or the user's own screen, and a person can take control — [README](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/README.md#L90-L94)
- Code: the "Local VM" is a container based on a `trycua` XFCE image, run with Docker, Podman or Apple's container tool — [container-computer.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/container-computer.ts#L29-L51). Apple's tool puts each container in a lightweight VM — [container-computer.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/container-computer.ts#L856-L858)
- Code: limits are 4 GB of memory and 2 CPUs, plus a process cap on Docker and Podman. All capabilities are dropped except SETUID and SETGID, plus SYS_CHROOT on Podman. One workspace folder is mounted, and the viewer port is published on 127.0.0.1 only — [container-computer.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/container-computer.ts#L856-L914)
- Docs claim: remote viewers go through the app's own address and need an admin session. Revoking the session closes them, and VNC ports stay on loopback — [self-hosting.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/self-hosting.md)
- Docs claim: control of the real screen goes through a bundled `cua-driver` with explicit consent — [computer-use-integration.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/computer-use-integration.md)
- Docs claim: real-screen control on Linux works on GNOME Xorg only and is disabled on Wayland — [linux-desktop.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/linux-desktop.md)
- Docs claim: levels are Ask, Auto-accept edits, Approve for me, Full and Custom, with **Full access the default** — [approval-levels.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/approval-levels.md)
- Docs claim: the Linux "bot box" (bubblewrap) is on by default on a cloud home and off elsewhere unless enabled — [bot-box.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/bot-box.md#L42)
- Code: the one-line server installer sets the bot box to `required` — [install.sh](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/apps/link-service/install.sh#L1300). So the README's claim that bots on "your server" are sandboxed holds for that install, not for a plain `duskbot serve`.
- Docs claim: engine subscription logins remain readable inside the bot box — [bot-box.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/bot-box.md)

### Inferences

- The container desktop, loopback noVNC port and authenticated proxy are the best match for Ditto's shared Linux desktop.
- Running the bot's shell inside that container, not on the host, would close DuskBot's largest local gap. The difficulty is keeping the subscription login outside it.

### Gaps

- Container start time, resource use and screen latency were not measured.

## 5. How do processes, state, streaming and scheduling work?

### Takeaway

One long-lived server owns all state in `~/.duskbot`, starts the engine CLIs as children, and streams to clients with resumable server-sent events (SSE).

### Cited Findings

- Code: `serve` starts the server as a child and waits up to 60 seconds for a health reply from that process. It then starts the tunnel, and only then prints pairing — [cli.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/cli.ts#L651-L869)
- Code: checks a workspace ID, so it never attaches to a different running workspace — [cli.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/cli.ts#L216-L224)
- Code: messages are in SQLite with write-ahead logging — [message-db.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/message-db.ts#L43-L44)
- Docs claim: work is recorded before it is acted on, so a restart can recover it — [runtime-contract.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/runtime-contract.md)
- Code: SSE events carry a stream ID and sequence number, with a replay buffer of 500 frames or 8 MB — [sse-replay.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/host/sse-replay.ts#L11-L52). A gap makes the client reload a snapshot, and screen frames are never replayed — [index.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/index.ts#L16096-L16126)
- Docs claim: routines run in the server process, with up to 12 hours of catch-up after downtime — [routine-schedules.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/routine-schedules.md)
- Docs claim: `duskbot start` is a foreground process, so bots work only while the computer and server run — [cli-onboarding.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/cli-onboarding.md)

### Inferences

- "Record before acting" matches Ditto's ADR 0018, so Ditto's current logic should carry over in principle.
- Ditto needs a clear "computer offline" state and a catch-up rule for missed schedules.

### Gaps

- Behaviour across real sleep, crash and network changes was not tested.

## 6. What is its security posture?

### Takeaway

Browser and tunnel handling is careful. The weak point is that any non-browser program on the machine, including a bot's own shell, is the owner by default on a self-hosted server.

### Cited Findings

- Code: the main server binds to 127.0.0.1 only — [index.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/index.ts#L16747)
- Code: "Browsers never get loopback trust: a page a bot opens is a browser on this machine too" — [request-auth.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/request-auth.ts#L1-L2)
- Docs claim: under the default `owner` trust, a local request without a session may "do everything", and every bot's shell is a local caller too — [self-hosting.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/self-hosting.md)
- Docs claim: `DUSK_LOOPBACK_TRUST=service` narrows this, but a bot's shell can still get Full access work through the Slack worker's routes when shared Full access is on, and can read files owned by the server's user — [self-hosting.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/self-hosting.md)
- Code: the desktop app needs a per-launch owner capability for local changes — [request-auth.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/request-auth.ts#L716-L718)
- The repo has a security policy with a reporting address — [SECURITY.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/SECURITY.md). GitHub listed no published advisories on 2026-12-26 — [advisories](https://github.com/DuskBotAI/duskbot/security/advisories)
- Docs claim: telemetry is on by default — [README](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/README.md#L249)
- Users have reported start-up failures — [issue #521](https://github.com/DuskBotAI/duskbot/issues/521)

### Inferences

- Ditto should require a session or capability for every local call, with no owner trust by address.
- Remote access makes Full access by default riskier: one stolen session could run commands on the user's own machine.

### Gaps

- No standalone threat-model document was found; the reasoning is spread across several docs.
- This was a reading of selected files, not a security audit.

## 7. How do cloud and local modes differ?

### Takeaway

DuskBot runs the same server everywhere and changes the trust and sandbox settings. It does not split the product into two codebases.

### Cited Findings

- Docs claim: the same server runs on the user's computer (free, no account, only while awake), on paid Dusk Cloud, or on the user's own server — [README](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/README.md#L190-L194)
- Docs claim: the cloud always uses `service` local trust; self-hosted servers default to `owner` — [self-hosting.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/self-hosting.md)
- Code: the ChatGPT plan route is disabled on its cloud — [codex.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/drivers/codex.ts#L342-L344)
- Docs claim: cloud bots can use the user's Mac without an open port, because the Mac polls for sealed jobs — [cloud-uses-mac.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/cloud-uses-mac.md)

### Inferences

- **Copy:** one server for both modes; a separate ingress for tunnel traffic; pairing with hashed, scoped, revocable sessions; unmodified vendor CLIs; the restricted container desktop; resumable event streams; a health check before showing a link.
- **Avoid:** copying its code; owner trust for local callers; Full access by default; reading or renewing vendor tokens; same-plan account rotation; Google consumer logins; five transports; depending on a hosted tunnel service before deciding to run one.
- Ditto differs in one large way. DuskBot was built on Node and SQLite, while Ditto runs on Workers and Durable Objects. Local mode must either run that runtime locally or put a portable layer under it.
- The "Mac polls for jobs" pattern suggests an alternative: keep Ditto's cloud app and let a local agent supply only the computer and subscription. That gives a stable URL without a tunnel, but data still passes through the cloud, and the provider terms above need checking for it.

### Gaps

- DuskBot's team-cloud and cloud-pro docs, and its code for moving bots between places, were not read in detail.
