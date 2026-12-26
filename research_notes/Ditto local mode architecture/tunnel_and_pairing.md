# Remote access and pairing for a locally served Ditto

## 1. What are the tunnel and relay options, with current limits, cost and terms?

### Takeaway

Use one named Cloudflare Tunnel per machine, provisioned by Ditto's hosted Worker, as the default. Use Tailscale Serve as the private fallback and a quick tunnel only for a no-account trial (all limits as read on 2026-12-26).

### Cited Findings

**Summary**

| Option                                        | Account the owner needs   | Stable URL          | Main limit                                                                             | Cost                             | Fit                     |
| --------------------------------------------- | ------------------------- | ------------------- | -------------------------------------------------------------------------------------- | -------------------------------- | ----------------------- |
| Named Cloudflare Tunnel, provisioned by Ditto | Ditto only                | Yes                 | 1,000 tunnels free per Cloudflare account, idle ones count; large-file and video terms | $4.50 per extra tunnel per month | Default                 |
| Named tunnel on the owner's own domain        | Cloudflare and a domain   | Yes                 | Same terms                                                                             | Free at this scale               | Self-hosters            |
| Cloudflare quick tunnel                       | None                      | No                  | 200 in-flight requests, no SSE, testing only                                           | Free                             | Trial                   |
| Tailscale Serve                               | Tailscale on every device | Yes                 | Tailnet members only                                                                   | Plan not checked                 | Best private fallback   |
| Tailscale Funnel                              | Tailscale on the host     | Yes                 | Public, beta, fixed bandwidth cap                                                      | All plans                        | Opt-in only             |
| ngrok free                                    | ngrok                     | Yes, one dev domain | 1 GB out per month, warning page                                                       | Free, then usage-based           | Poor for a live desktop |
| Pinggy free                                   | None                      | No                  | 60-minute timeout                                                                      | Free; Pro from $2.50 per month   | Trial only              |
| Ditto relay on a Durable Object               | Ditto only                | Yes                 | Every frame crosses one object                                                         | Usage-based                      | Later, for chat traffic |
| LAN address and QR                            | None                      | No                  | Plain HTTP, same network                                                               | Free                             | Opt-in only             |

**Cloudflare quick tunnels**

- They need no account or domain, are for testing and development, have no uptime guarantee, allow 200 in-flight requests (then `429`), do not support SSE, and get a new hostname each time. Anyone with the URL can connect. — [Cloudflare quick tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
- Since 2026-10-02, `--allowed-mail` makes visitors enter a one-time email PIN. It needs an interactive browser session. — [Cloudflare changelog](https://developers.cloudflare.com/changelog/post/2026-10-02-protected-quick-tunnels/)

**Cloudflare named tunnels**

- Tunnels for Platforms (announced 2026-10-16) is explicitly for one tunnel per device or end customer, managed by API. The first 1,000 tunnels per account are free, each further one is $4.50 per month, and inactive tunnels count. — [Tunnels for Platforms](https://developers.cloudflare.com/tunnel/features/tunnels-for-platforms/), [changelog](https://developers.cloudflare.com/changelog/post/2026-10-16-tunnels-for-platforms-and-50k-routes/)
- An operator creates the tunnel, its ingress rule and a proxied CNAME by API, then the machine runs it with a token. — [Get started](https://developers.cloudflare.com/tunnel/get-started/)
- Anyone holding the tunnel token can run the tunnel. Tokens can be rotated. — [Tunnel tokens](https://developers.cloudflare.com/tunnel/reference/tunnel-tokens/)
- **Terms risk:** on Free, Pro and Business plans, public hostname routes fall under the CDN terms, which require a paid service "to serve video and other large files". — [Tunnel routing](https://developers.cloudflare.com/tunnel/concepts/routing/)
- Cloudflare may redirect content or act when an application appears to serve video or a disproportionate amount of large files. Private network routes are exempt. — [Delivering videos with Cloudflare](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/delivering-videos-with-cloudflare/)

**Cloudflare Access and Mesh**

- Zero Trust Free includes up to 50 users. — [Cloudflare changelog, 2026-11-25](https://developers.cloudflare.com/changelog/post/2026-11-25-activate-pay-as-you-go-cli-mcp/)
- Mesh allows 50 nodes per account, and client devices must enrol in the same Zero Trust organisation. — [Account limits](https://developers.cloudflare.com/cloudflare-one/account-limits/), [Connect client devices](https://developers.cloudflare.com/mesh/guides/connect-client-devices/)
- A tunnel alone does not validate Access tokens. The origin or `cloudflared` must validate the JWT, and checking that the header exists is not enough. — [Application token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)

**Tailscale**

- Serve is tailnet-only, gives an automatic HTTPS certificate on `device.tailnet.ts.net`, applies access rules, and adds identity headers after stripping spoofed ones. The backend must listen on localhost only. — [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)
- `--bg` persists and resumes after a reboot. — [serve command](https://tailscale.com/docs/reference/tailscale-cli/serve)
- Funnel makes the service public. It is in beta on all plans, limited to ports 443, 8443 and 10000 and `*.ts.net` names, with bandwidth limits that cannot be changed. TLS ends on the device, so the relay cannot decrypt. — [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel)

**Others**

- ngrok free: 1 GB out and 20,000 HTTP requests per month, one stable dev domain, and a warning page on browser HTML requests. Over quota, endpoints return `403` until the next month. — [ngrok free plan limits](https://ngrok.com/docs/pricing-limits/free-plan-limits)
- Pinggy free: 60-minute tunnel timeout and random subdomains. Pro is $2.50 per month billed yearly or $3 monthly, with one persistent subdomain. Pinggy reads HTTP tunnel traffic for its debugger; only TLS tunnels are end-to-end encrypted. — [Pinggy](https://pinggy.io/)
- Microsoft dev tunnels need an Entra ID, Microsoft or GitHub account, and unused tunnels are deleted after 30 days by default. — [Dev tunnels FAQ](https://learn.microsoft.com/en-us/azure/developer/dev-tunnels/faq)

**Relay on Workers and a Durable Object**

- Received WebSocket messages can be up to 32 MiB (1 MiB before 2025-10-31). One object is single-threaded with a soft limit of 1,000 requests per second. — [Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [changelog](https://developers.cloudflare.com/changelog/post/2025-10-31-increased-websocket-message-size-limit/)
- Incoming messages bill as requests at 20:1; outgoing messages and protocol pings are free. Beyond the allowance, requests are $0.15 per million and duration is $12.50 per million GB-s. Hibernation stops duration charges. — [Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Hibernation works only when the object is the WebSocket server, so the CLI must dial out to the object. — [WebSocket best practices](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- Universal SSL covers the apex and one subdomain level. A deeper wildcard needs paid Advanced Certificate Manager. — [Advanced Certificate Manager](https://developers.cloudflare.com/ssl/edge-certificates/advanced-certificate-manager/)

### Inferences

- **Default:** the hosted Worker is the control plane (sign-in, machine directory, offline page) and the tunnel is the data plane. This is the shape T3 Connect uses (section 5).
- Release the tunnel when the CLI stops and keep the hostname reserved. Otherwise every abandoned install uses one of the 1,000 free tunnels.
- Use a single-label hostname on a registrable domain separate from the hosted app, such as `<random>.<machines-domain>`. Universal SSL then covers it, and a compromised machine cannot set cookies for the hosted app. Request a Public Suffix List entry so machines cannot set cookies for each other.
- Keep the Cloudflare API token in the Worker. The machine receives only its own tunnel token.
- **Get Cloudflare's view on the live desktop before launch.** Whether a VNC stream counts as "video" is unclear from the docs. If it does, send the desktop over Tailscale or LAN, or use a paid arrangement.
- A Durable Object relay is workable for chat. For a desktop at an assumed 30 messages per second, one viewer makes about 5,400 billable requests per hour (30 × 3,600 ÷ 20) and keeps the object awake. An object active all month uses about 331,776 GB-s, roughly $4.15 beyond the allowance. That is about the price of a tunnel, plus the work of multiplexing HTTP.
- End-to-end encryption does not protect a web client from a relay that also serves its JavaScript.

### Gaps

- Not researched: bore, localtunnel, and Tailscale plan prices.
- The trycloudflare legal terms and the CDN terms themselves were not read, only the docs that describe them.
- Cloudflare docs were read as search excerpts, not full pages.
- The Tailscale Funnel bandwidth figure is not published on the page read.

## 2. Which options carry WebSockets, streaming, a live desktop and big downloads, and which give a stable URL?

### Takeaway

Named tunnels and Tailscale Serve technically carry all four and give a stable URL. Quick tunnels carry WebSockets but not SSE, and their changing hostname breaks everything tied to an origin.

### Cited Findings

- On quick tunnels, the edge buffers `text/event-stream` so events never arrive, while WebSockets work normally. Named tunnels support SSE. — [Cloudflare tunnels API](https://developers.cloudflare.com/sandbox/sdk/api/tunnels/)
- Cloudflare closes a WebSocket with no traffic for a period, and may end connections when it releases code. It recommends a keepalive. — [Cloudflare WebSockets](https://developers.cloudflare.com/network/websockets/)
- The proxy read timeout is 125 seconds, after which a silent origin returns `524`. — [Connection limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/)
- Upload bodies are capped at 100 MB on Free and Pro and 200 MB on Business. Response bodies have no enforced limit. — [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- ngrok's warning page affects browser HTML requests, not WebSocket connections. — [ngrok free plan limits](https://ngrok.com/docs/pricing-limits/free-plan-limits)

### Inferences

- Send conversations over WebSocket with a heartbeat of about 30 seconds. Every option then works, including quick tunnels.
- Chunk uploads below 100 MB and support range requests for downloads.
- Cookies, passkeys, installed PWAs and OAuth callbacks are bound to an origin or hostname. They need a named tunnel, Tailscale Serve or a paid fixed domain.
- Do provider OAuth on the host machine or through the hosted app, so no callback depends on the tunnel hostname.
- At an assumed 2 Mbit/s, a live desktop uses about 0.9 GB per hour, so ngrok's free 1 GB would last about an hour.

### Gaps

- Ditto's real live-view bandwidth was not measured.
- No option was load-tested.

## 3. What happens when a hosted HTTPS page calls localhost or a LAN address?

### Takeaway

Do not design around it. Safari still blocks it, Chrome prompts for permission, and a LAN address over plain HTTP is not a secure context.

### Cited Findings

- Chrome 142 introduced Local Network Access prompts. — [Chrome blog](https://developer.chrome.com/blog/local-network-access)
- Chrome uses separate `local-network` and `loopback-network` permissions, requires a secure context, and needs `targetAddressSpace` on `fetch` for the mixed-content exemption. CORS still applies, and service workers cannot trigger the prompt. — [Chrome guide](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)
- WebKit's bug on loopback mixed content, reported in 2017, is still marked NEW. In March 2026 a developer reported asking Safari users to switch to Chrome. In August 2026 a commenter said every vendor except Safari ships Local Network Access in stable. — [WebKit bug 171934](https://bugs.webkit.org/show_bug.cgi?id=171934)

### Inferences

- The hosted app should link or redirect to the machine's own origin, never `fetch` it.
- On the host itself, open `http://localhost:<port>` directly. Browsers treat it as a secure context, so no tunnel is needed.
- On a phone, a plain-HTTP LAN page loses service workers, passkeys and secure cookies. Tailscale Serve is the better same-network route.

### Gaps

- The claim about Firefox comes from a bug comment, not Mozilla.
- Not tested in a current Safari, or in an installed iOS PWA.

## 4. Which pairing and session design should Ditto use, and what do real incidents teach?

### Takeaway

The URL must never grant access. Pair each device with a short-lived single-use secret, then give it its own revocable session, and check authentication, Host and Origin on every request, including those from localhost.

### Cited Findings

**Incidents**

| Incident                            | What went wrong                                                           | Rule for Ditto                             |
| ----------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------ |
| OpenCode, CVE-2026-22812            | Unauthenticated local server with wildcard CORS let websites run commands | Authenticate on loopback, no wildcard CORS |
| OpenClaw, CVE-2026-25253            | UI took a gateway URL from the query string and sent it the stored token  | Never take a server address from a URL     |
| ClawJacked, OpenClaw                | Localhost was exempt from rate limits and auto-approved for pairing       | No localhost exemptions                    |
| Clawdbot behind a proxy             | Proxied traffic looked local, so it was trusted                           | A tunnel makes all traffic look local      |
| MCP SDKs, CVE-2025-66414 and others | No DNS rebinding protection by default                                    | Allowlist the Host header                  |

- OpenCode before 1.0.216 started an unauthenticated HTTP server with permissive CORS that exposed shell and file endpoints. `--mdns` bound it to all interfaces. — [GHSA-vxw4-wv6m-9hhh](https://github.com/advisories/GHSA-vxw4-wv6m-9hhh)
- OpenClaw before 2026.1.29 read `gatewayUrl` from the query string, connected automatically and sent the token. — [NVD](https://nvd.nist.gov/vuln/detail/CVE-2026-25253), [The Hacker News](https://thehackernews.com/2026/02/openclaw-bug-enables-one-click-remote.html)
- ClawJacked: a website could guess the gateway password at hundreds of attempts per second, because the limiter exempted localhost. — [Oasis Security](https://www.oasis.security/blog/openclaw-vulnerability)
- Pairing was also auto-approved for local clients. It was patched in v2026.2.25. — [Cloud Security Alliance](https://labs.cloudsecurityalliance.org/research/csa-research-note-clawjacked-websocket-local-agent-hijack-20/)
- Clawdbot treated localhost connections as trusted, so reverse-proxied traffic could bypass authentication. — [OpenClaw issue 2245](https://github.com/openclaw/openclaw/issues/2245)
- The MCP TypeScript, Python and Go SDKs shipped without default DNS rebinding protection for localhost HTTP servers. — [Cloud Security Alliance](https://labs.cloudsecurityalliance.org/research/csa-research-note-mcp-transport-trust-gap-20261109-csa-style/), [GHSA-w48q-cv73-mx4w](https://github.com/advisories/GHSA-w48q-cv73-mx4w)
- Counts of exposed OpenClaw instances conflict, as methods and dates differ: 21,639 on 2026-01-31 ([Censys](https://censys.com/blog/openclaw-in-the-wild-mapping-the-public-exposure-of-a-viral-ai-assistant/)), 40,214 ([SecurityScorecard](https://securityscorecard.com/blog/beyond-the-hype-moltbots-real-risk-is-exposed-infrastructure-not-ai-superintelligence/)) and over 135,000 ([Bitdefender](https://www.bitdefender.com/en-us/blog/hotforsecurity/135k-openclaw-ai-agents-exposed-online)).

**Patterns in use**

- T3 Code puts the pairing token in the URL hash. It is single-use and valid for 5 minutes. — [T3 remote access](https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md)
- T3 Connect binds the bootstrap credential to the client's DPoP key, so the credential is useless without that key. Its sessions last an hour and are re-minted through the relay, so unlinking cuts a device off. — [T3 Connect internals](https://github.com/pingdotgg/t3code/blob/main/docs/internals/06_t3-connect.md)
- Claude Code's optional Trusted Devices uses a per-device credential, requires a recent sign-in to enrol, sends an email alert and supports immediate revocation. — [Remote Control](https://code.claude.com/docs/en/remote-control)

### Inferences

**Pairing**

1. The CLI prints a QR code and URL with a random secret of at least 128 bits in the fragment, valid for 5 minutes and one use.
2. The page removes the fragment from history, shows the machine name, and waits for a click before it sends the secret by POST. Link previews then cannot consume it.
3. The terminal shows the new device and a short matching code, and the owner approves it there.
4. The machine issues a session for that device alone and stores only its hash.

**Sessions**

- Use a host-only `__Host-` cookie with `Secure`, `HttpOnly` and `SameSite=Lax` or stricter. Plain `http://localhost` may need a separate cookie name, so test it per browser.
- Offer a passkey after pairing. It works only on a stable hostname.
- Ask for the passkey again before adding a device, revealing a credential or widening the bot's permissions.
- Provide a device list, per-device revocation, new-device alerts, and one command that revokes everything and closes the tunnel.
- Close open WebSockets when their session is revoked.

**Request checks**

- Bind to `127.0.0.1` only.
- Allow exact Host values: localhost with the port, and the machine's own hostname.
- Require an exact Origin on every WebSocket upgrade and every state-changing request, and reject a missing one from browsers.
- Rate-limit pairing globally as well as per address. Behind a tunnel, every connection arrives from loopback.
- Treat the tunnel as untrusted transport. Never infer identity from it, or from headers unless their signature is verified.

**What this does not cover**

- Cloudflare can read tunnel traffic, because TLS ends at its edge. Tailscale Serve is the option for owners who do not accept that.
- Any process running as the owner can probably read the session store. Pairing does not defend against local malware.
- A bot with shell access on the same account could read Ditto's own secrets. That needs sandboxing, outside these notes.

### Gaps

- The Clawdbot proxy incident rests on an issue excerpt and secondary reports.
- The cookie and Origin rules are standard practice and are not individually sourced here.

## 5. How do comparable products do it?

### Takeaway

All of them have the host connect outward. T3 Connect is the closest match to Ditto and already runs the recommended design.

### Cited Findings

- **T3 Connect:** a Worker manages links, credentials and tunnel allocation, while app traffic goes straight to the machine's tunnel hostname. The relay is a trusted broker, with TLS per hop and no end-to-end encryption. — [T3 Connect internals](https://github.com/pingdotgg/t3code/blob/main/docs/internals/06_t3-connect.md)
- T3 releases its paid tunnel on normal CLI shutdown and keeps the hostname reserved, so the machine shows as offline. — [T3 Connect internals](https://github.com/pingdotgg/t3code/blob/main/docs/internals/06_t3-connect.md)
- **Claude Code Remote Control:** outbound HTTPS only, with no inbound ports. Messages route through Anthropic's API using several short-lived credentials. — [Remote Control](https://code.claude.com/docs/en/remote-control)
- **VS Code Remote Tunnels:** outbound to Microsoft dev tunnels, the same GitHub or Microsoft account on both ends, SSH over the tunnel for end-to-end encryption, and 10 tunnels per account. — [VS Code tunnels](https://code.visualstudio.com/docs/remote/tunnels)
- **Happy:** the relay sees only encrypted blobs. Keys stay on the owner's devices and QR pairing uses a temporary key. — [Happy security](https://happy.engineering/docs/security/)

### Inferences

- Happy's model suits a native app that syncs messages. It does not suit a full web app served from the host with a live desktop.

### Gaps

- Happy's claims were not checked against its source code.

## 6. How should it handle sleep, reconnects, background running and being offline?

### Takeaway

Assume the connection drops daily and the laptop sleeps. Conversations must resume from a cursor, and the hosted app must explain when the machine is offline.

### Cited Findings

- Cloudflare says maintenance, capacity balancing and restarts can end connections, so applications should handle disconnections gracefully. — [TCP connections](https://developers.cloudflare.com/fundamentals/reference/tcp-connections/)
- Idle connections over QUIC can drop on networks that time out UDP quickly. Cloudflare suggests keepalives or `protocol: http2`. — [Common errors](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/troubleshoot-tunnels/common-errors/)
- Claude Code reconnects automatically after sleep or a network drop. — [Remote Control](https://code.claude.com/docs/en/remote-control)
- VS Code offers `code tunnel service install` and `--no-sleep`. — [VS Code tunnels](https://code.visualstudio.com/docs/remote/tunnels)
- `cloudflared` runs as a systemd service on Linux, a launch agent or daemon on macOS, and a Windows service. — [Run as a service](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/as-a-service/)

### Inferences

- Start in the foreground. Offer `ditto service install` as an opt-in user-level service: a launchd agent, or a systemd user unit with lingering.
- Let the Ditto service supervise `cloudflared` as a child process, so stopping Ditto also closes remote access.
- Offer an opt-in setting that prevents sleep during a task. A closed laptop lid may still sleep.
- Number conversation events so a client can reconnect and ask for everything after the last one it saw. Retry with jittered backoff.
- The hosted app should show "Your computer is offline, last seen 14:05". A direct visit to the hostname would otherwise show a Cloudflare error page.

### Gaps

- Not tested: whether a quick tunnel keeps its URL after sleep.
- Sleep behaviour on each operating system was not researched.

## 7. Can the CLI bundle or download cloudflared?

### Takeaway

Yes. It is Apache 2.0 with builds for all main platforms. Download a pinned version on first remote use and verify its checksum.

### Cited Findings

- The licence is Apache 2.0, which permits redistribution with a copy of the licence and grants no trademark rights. — [cloudflared LICENSE](https://raw.githubusercontent.com/cloudflare/cloudflared/master/LICENSE)
- Builds exist for Linux (amd64, 386, arm, arm64), macOS (arm64, amd64) and Windows (32-bit and 64-bit). — [Downloads](https://developers.cloudflare.com/tunnel/downloads/)
- Intel macOS and 32-bit Windows builds are deprecated in 2027, with no new releases after that. — [Cloudflare changelog, 2026-09-18](https://developers.cloudflare.com/changelog/post/2026-09-18-cloudflared-architecture-deprecation/)
- The third-party npm package `cloudflared` 0.9.0 downloads the binary on first run and supports `CLOUDFLARED_VERSION` and `CLOUDFLARED_BIN`. — [npm](https://www.npmjs.com/package/cloudflared)
- T3 Code keeps its own copy at `~/.t3/tools/cloudflared`. — [T3 remote access](https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md)

### Inferences

- Download directly from Cloudflare's releases instead of adding the third-party wrapper. The code is small, and this binary carries remote access to a shell.
- Ship a pinned version and SHA-256 for each platform in the CLI, honour an existing binary through an override, and update the pin with each Ditto release.
- Pass the tunnel token by file or environment variable, not as an argument, because process lists expose arguments.
- Plan for Intel Macs losing updates in 2027. Tailscale Serve can cover them.

### Gaps

- The npm page does not say whether the wrapper verifies checksums, and its source was not read.
- Whether Cloudflare publishes a digest for each release file was not confirmed. The GitHub API call was refused in this session.
