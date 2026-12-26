# Local runtime and local computer for Ditto

Evidence current as of 2026-12-26. "Experiment" marks something run for this note on one Linux x86_64 VM (Docker 29.10.2, no `/dev/kvm`). Nothing was run on macOS, Windows or arm64. Repo paths are relative to the repository root.

## Which runtime should serve Ditto on the user's machine?

### Takeaway

Ship a pinned `workerd` binary beside the built Worker and have the `ditto` CLI supervise it. Use a generated `config.capnp`, not a `wrangler.json`, because the Wrangler path refuses the loopback calls Ditto needs to reach a local computer.

### Cited Findings

**Official position**

- Cloudflare's README now says to use workerd "to self-host Workers and Durable Objects—standalone or as an experimental cluster", and has a "Running in production" section. [workerd README](https://github.com/cloudflare/workerd)
- The 2026-12-03 changelog says that until now workerd was "primarily for local development". It now reads `wrangler.json` directly and builds more services into the one binary. [Cloudflare changelog](https://developers.cloudflare.com/changelog/post/2026-12-03-workerd-self-hosted-durable-objects/)
- Cloudflare plans to make self-hosting workerd "a first-class supported way", and is merging celld into it. [Cloudflare blog](https://blog.cloudflare.com/deno-joins-cloudflare)
- The limitations page still says "workerd is experimental". It also says workerd "is not a hardened sandbox" and runs JavaScript on one thread per instance. [workerd limitations](https://workerd.dev/docs/limitations/)

**What it supports**

| Ditto needs                                  | workerd status                                                    |
| -------------------------------------------- | ----------------------------------------------------------------- |
| Workers, Durable Objects, Facets, WebSockets | Yes                                                               |
| D1, R2, static assets, cron                  | Experimental: needs `--experimental`, "can change without notice" |
| Containers, Workers AI                       | No                                                                |

Source: [Cloudflare compatibility](https://workerd.dev/docs/cloudflare-compat/)

- With a Wrangler configuration, `fetch()` and `connect()` reach only public addresses; loopback fails. A `config.capnp` can allow private addresses. [Cloudflare compatibility](https://workerd.dev/docs/cloudflare-compat/#tcp-sockets)
- A Wrangler configuration that has `containers` stops workerd at startup, and it accepts only one Worker. [Cloudflare compatibility](https://workerd.dev/docs/cloudflare-compat/#wrangler-configuration)
- D1 and R2 are also usable from `config.capnp` as bundled modules (`/workerd/d1.js`, `/workerd/r2.js`), marked experimental. [workerd.capnp](https://github.com/cloudflare/workerd/blob/main/src/workerd/server/workerd.capnp)
- Durable Object `localDisk` storage is marked "EXPERIMENTAL; SUBJECT TO BACKWARDS-INCOMPATIBLE CHANGE" in the schema shipped with the repo's own `workerd@1.20261026.1`. [workerd.capnp](https://github.com/cloudflare/workerd/blob/main/src/workerd/server/workerd.capnp)

**Platforms and licence**

- Prebuilt npm binaries: Linux x86-64 and arm64 with glibc 2.35+, macOS 13.5+ on Intel and Apple silicon, Windows x86-64. No musl or Windows arm64 build. Apache-2.0. [workerd README](https://github.com/cloudflare/workerd)

**Shipped precedent**

- Executor installs from npm and "ships as one executable with its runtime, dashboard, Git, and workerd beside it". It supports macOS, glibc Linux and Windows x64. [Executor CLI docs](https://executor.sh/docs/run/cli)
- Its npm package is a small launcher. It downloads the platform archive on first run, checks its SHA-256 and caches it per version. [Executor CLI docs](https://executor.sh/docs/run/cli)
- It keeps a data directory, a lock file against a second server, a loopback port and one-use pairing links that last five minutes. It does not start on boot. [Executor background server](https://executor.sh/docs/run/cli/background-server)
- Its Docker version runs the whole server on one workerd thread, with a supervisor and a stall watchdog. [Executor self-host](https://executor.sh/docs/run/self-host)

**Experiments**

| Test                                            | workerd 2026-12-23                                 | Miniflare 4.20260730.0          |
| ----------------------------------------------- | -------------------------------------------------- | ------------------------------- |
| Start to first answer                           | 84–92 ms                                           | 210–252 ms                      |
| DO SQLite, D1 row and R2 object after `kill -9` | Survived                                           | Survived                        |
| Alarm overdue at restart                        | Fired once, before any request reached that object | Fired about 0.8 s after restart |
| Hibernatable WebSocket after 15 s idle          | Answered                                           | Not tested                      |
| Disk                                            | 148 MB (linux-x64 binary)                          | 183 MB `node_modules`           |
| Memory                                          | 72–74 MB RSS                                       | Not measured                    |

- Loopback experiment: a Worker started from `wrangler.json` failed to fetch `127.0.0.1` ("is not allowed"). Started from `config.capnp`, global `fetch` to loopback was still refused, but an `external` service binding to the same port answered.

**Alternatives**

| Option        | Verdict                      | Evidence                                                                                                                                                                                                  |
| ------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Miniflare     | Fallback or development only | It calls itself a "simulator for developing and testing Cloudflare Workers". [README](https://github.com/cloudflare/workers-sdk/blob/main/packages/miniflare/README.md)                                   |
| `alchemy dev` | Development only             | The repo uses `2.0.0-beta.87`, its local stages need Docker (`README.md`), and its runtime throws `ContainersUnsupportedOnWindows` on Windows (`@alchemy.run/cloudflare-runtime`, `src/core/Runtime.ts`). |
| celld         | Do not pick separately       | It is being merged into workerd. [Cloudflare blog](https://blog.cloudflare.com/deno-joins-cloudflare)                                                                                                     |
| partyserver   | Not a runtime                | It is a library on top of Durable Objects. [README](https://github.com/cloudflare/partykit/blob/main/packages/partyserver/README.md)                                                                      |
| Rivet         | Would be a port              | It has its own Actors model with SQLite and WebSockets, and can run locally. [Rivet](https://github.com/rivet-dev/rivet)                                                                                  |

### Inferences

- workerd wins because it is the engine Ditto already runs on. Rewriting on Node plus SQLite would mean rebuilding alarms, input gates and hibernation, which ADR-0018's careful ordering depends on.
- Use the `external` binding rather than allowing private addresses. It gives the Worker one local door and keeps ordinary `fetch` away from the user's home network.
- Experimental D1 and R2 are the main durability risk. Reduce it by pinning the exact workerd version, copying the data directory before each upgrade and testing upgrades from old data.
- The CLI must supply what workerd does not: a single-instance lock, restart on crash, backup, loopback bind and log rotation.
- Alarms do not fire while the laptop sleeps or the CLI is stopped; overdue ones should run on return. Local mode should say so.
- Local mode also needs its own sign-in: the hosted build requires GitHub, Google and Resend secrets (`alchemy.run.ts`).

### Gaps

- Ditto's own build has not been run on `workerd serve`. This is the first spike to do.
- D1 and R2 were tested through `wrangler.json`, not through a hand-written `config.capnp`.
- The WebSocket test did not prove that the object was evicted from memory.
- Data migration between workerd versions was not tested, and no compatibility promise for the on-disk format was found.
- Miniflare 5 was not run. No official page was found that forbids production use of Miniflare.

## Can the local runtime also run Cloudflare Containers?

### Takeaway

It can through Docker, but do not build the product on it. The local Docker API is marked for development and testing, and Ditto needs more control over the container than Miniflare offers.

### Cited Findings

- Local Containers need a Docker-compatible CLI and engine, such as Docker Desktop or Colima. [Cloudflare local development](https://developers.cloudflare.com/containers/guides/local-dev/)
- workerd's schema says `localDocker` is "Only used for local development and testing purposes". [workerd.capnp](https://github.com/cloudflare/workerd/blob/main/src/workerd/server/workerd.capnp)
- Local and deployed containers differ in capabilities: locally, non-root users have none. [Cloudflare local development](https://developers.cloudflare.com/containers/guides/local-dev/)
- Outbound interception exists for local development too. [Outbound traffic](https://developers.cloudflare.com/containers/configuration/outbound-traffic/)
- Miniflare 5.20261217.1's types accept only an image name or images for a container. They expose no way to add `NET_ADMIN`, which Ditto's network fence needs (package types; `computer/entrypoint.sh`). [Miniflare](https://github.com/cloudflare/workers-sdk/tree/main/packages/miniflare)

**Experiment: raw `config.capnp`, `localDocker` and Ditto's image with `NET_ADMIN`**

| Capability                                    | Result                                                                   |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| Start, `exec`, `snapshotContainer`, `destroy` | Worked                                                                   |
| Ditto's fence                                 | Worked: `filter-user-only`                                               |
| After `kill -9` of workerd                    | The container kept running; the restarted object saw it as running       |
| After `destroy`                               | A `-proxy` sidecar container was left behind                             |
| Outbound interception                         | Worked without the fence. The hostname test with the fence failed on DNS |

### Inferences

- The CLI should own the computer's lifecycle, because it outlives a workerd crash and can clean up what is left.
- Ditto already has the right seam. `apps/app/src/workspace.ts` defines an `Instance` interface with a container version and a synthetic test version. A local version can speak the same HTTP protocol to a daemon in the CLI.

### Gaps

- `setInactivityTimeout` (idle stop) was not tested locally.
- Podman, OrbStack and Colima were not tested with workerd or with Ditto's image.

## Does the machine's own Chromium work instead of a Linux desktop?

### Takeaway

Yes. Chrome on the host with a dedicated Ditto profile covers the browser tools and the live view, and it starts in under a second. It should be the default browser, but it does not isolate the shell, which needs its own sandbox.

### Cited Findings

**Launch options**

| Option                                         | Works?                                           | Use                             |
| ---------------------------------------------- | ------------------------------------------------ | ------------------------------- |
| Installed Chrome or Edge, dedicated profile    | Yes                                              | Default, no download            |
| Chrome for Testing, dedicated profile          | Yes                                              | Fallback when none is installed |
| User's real profile over a debugging port      | No, since Chrome 136                             | None                            |
| User's real profile through `chrome://inspect` | Yes, Chrome 144+, with a prompt for each session | Later opt-in at most            |

- Since Chrome 136, `--remote-debugging-port` and `--remote-debugging-pipe` are ignored for the default data directory. Google recommends Chrome for Testing for automation. [Chrome blog](https://developer.chrome.com/blog/remote-debugging-port)
- Attaching to the real session gives the agent "access to all data in your browser profile", including cookies and open tabs. Google says to use it only with agents you trust. [Chrome docs](https://developer.chrome.com/docs/devtools/agents/use-cases/auto-connect)
- Chrome for Testing now has a linux-arm64 build. [Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/)
- Comparable products separate the two. ChatGPT desktop's built-in browser has its own profile, and a browser extension covers the user's regular profile. [ChatGPT Browser docs](https://learn.chatgpt.com/docs/browser)
- OpenClaw does the same: its managed profile "never touches your personal browser profile", and a different `user` profile attaches to the real session. [OpenClaw browser](https://docs.openclaw.ai/tools/browser)

**Experiment: Chrome for Testing 159, dedicated profile**

| Check                                              | Result                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------ |
| DevTools ready                                     | 520 ms headless, 229 ms headed                                                 |
| `computer/cdp.ts` (`Tab`)                          | Worked unchanged                                                               |
| Click through `Input.dispatchMouseEvent`           | Worked                                                                         |
| Page reading through `Accessibility.getFullAXTree` | Worked                                                                         |
| Live view through `Page.startScreencast`           | About 20 frames/s, averaging 2.8 KB each on a simple page, headless and headed |
| Unapproved site through a local proxy              | Refused: `ERR_TUNNEL_CONNECTION_FAILED`                                        |
| `agent-browser` 0.45.1 with `--cdp`                | Attached; closing it left Chrome running                                       |

- `agent-browser` has native binaries for macOS, Linux and Windows x64, and can install Chrome for Testing. [agent-browser](https://github.com/vercel-labs/agent-browser)

**What happens to each Ditto tool** (from `apps/app/src/conversation.ts`, `apps/app/src/workspace.ts` and `computer/`)

| Today                                                   | On the host                                                                                          |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `use_screen` (navigate, click, type, key, scroll, read) | Survives. It already controls only a browser; reimplement `control.py` over CDP                      |
| `open_page`                                             | Survives over CDP                                                                                    |
| Live screen (noVNC, view only)                          | Replace with a CDP screencast. No VNC server needed                                                  |
| `publish_file` and bot folders                          | Survive as folders in the data directory                                                             |
| `shell`                                                 | Survives with limits: needs a sandbox, and Bash, Git and Python may be absent, especially on Windows |
| Site approval                                           | Needs a port of the Python filter, or CDP request events                                             |
| Isolation probes                                        | Need a local equivalent                                                                              |

### Inferences

- **Headless by default**, with the live view in Ditto and a "show window" option. Headless Chrome identifies itself as `HeadlessChrome`, and `navigator.webdriver` was true in both modes, so some sites will refuse it.
- **Use a pipe or a random loopback port.** A debugging port has no sign-in of its own, so any local process, including a bot's shell, could drive the browser. The shell sandbox must block that port, and bots should reach Chrome through a gate like today's `computer/devtools_gate.py`.
- **The browser's proxy setting is configuration, not a kernel fence.** It holds only while the bot cannot restart or reconfigure Chrome.
- **Drop Chrome's own background requests quietly.** In the experiment they went through the proxy and would otherwise raise false approval requests.
- **Attaching to the real profile contradicts ADR-0016**, which keeps accounts outside the shared computer and starts a fresh profile. Offering it needs a new ADR.

### Gaps

- Not tested with a branded installed Chrome or Edge, or on macOS or Windows.
- Screencast bandwidth on busy pages and over a phone connection was not measured.
- Telling a page load from a subresource, which Ditto's approvals need, was not prototyped outside mitmproxy.

## What isolates the bot's shell and files on the host?

### Takeaway

Never run the shell without a sandbox by default. Anthropic's sandbox-runtime fits macOS and Linux; its Windows support is alpha, so Windows should use Docker or WSL2 for the shell at first.

### Cited Findings

| Option                                                                   | macOS    | Linux      | Windows                          | Network control                       | Status                       |
| ------------------------------------------------------------------------ | -------- | ---------- | -------------------------------- | ------------------------------------- | ---------------------------- |
| [sandbox-runtime](https://github.com/anthropics/sandbox-runtime)         | Seatbelt | bubblewrap | Alpha; one-time elevated install | HTTP and SOCKS proxy with domain list | Research preview, Apache-2.0 |
| [Codex sandbox](https://developers.openai.com/codex/concepts/sandboxing) | Seatbelt | bubblewrap | Native sandbox                   | Optional proxy with domain rules      | Shipped with Codex           |
| Full host access                                                         | Yes      | Yes        | Yes                              | None                                  | Unsafe default               |

- sandbox-runtime allows reads everywhere by default, so secrets need a deny list. Writes are denied by default. [sandbox-runtime](https://github.com/anthropics/sandbox-runtime)
- On Linux it removes the network namespace and routes traffic through proxies. It accepts an external HTTP proxy port and a `filterRequest` hook. [sandbox-runtime](https://github.com/anthropics/sandbox-runtime)
- On macOS, `allowLocalBinding` also lets the command connect to any localhost port. [sandbox-runtime](https://github.com/anthropics/sandbox-runtime)
- Codex also has `danger-full-access`, which removes the sandbox. [Codex sandboxing](https://developers.openai.com/codex/concepts/sandboxing)

### Inferences

- Give each bot write access to its own folder only. Deny reads of the home directory except folders the owner adds, and leave `allowLocalBinding` off so the shell cannot reach Chrome's port or Ditto.
- One host-side filter can serve both the browser and the shell, so one approved-sites list still governs both.
- If a bot turn runs inside Codex or Claude Code, that tool's own shell and sandbox are also in play. Decide whether Ditto disables those tools or routes them to its own shell; otherwise there are two policies.
- This is weaker than a container: the bot shares the kernel and user account, and sandbox bugs expose the host.

### Gaps

- sandbox-runtime was not run: bubblewrap and socat were missing on the test machine.
- Whether Codex's sandbox can be reused on its own by another product was not established.

## How do containers and microVMs compare as the isolated option?

### Takeaway

Offer Ditto's existing image in Docker as the optional isolated mode. The fence works locally when the CLI grants `NET_ADMIN`. MicroVMs are promising but are too new or too limited to be the first choice.

### Cited Findings

| Option                                                             | Platforms                                                       | Burden                              | Fit                                                              |
| ------------------------------------------------------------------ | --------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------- |
| Docker Desktop, Engine, Podman, OrbStack, Colima                   | macOS, Windows, Linux (varies)                                  | A separate install                  | Best reuse of the current image                                  |
| [Apple container](https://github.com/apple/container)              | Apple silicon, macOS 26+                                        | A separate install                  | Runs OCI images, one platform only                               |
| [Docker Sandboxes](https://docs.docker.com/sandboxes-cli/install/) | macOS 14+ Apple silicon, Windows 11 x64, Ubuntu 24.04+ with KVM | `sbx` CLI, no Docker Desktop needed | MicroVMs with a host-side network policy, aimed at coding agents |
| [microsandbox](https://github.com/superradcompany/microsandbox)    | Apple silicon, Linux with KVM, Windows with WHP                 | Small CLI or SDK                    | Embeddable, Apache-2.0; its README warns it is beta              |

- Docker Desktop is free for personal use, education, non-commercial open source, and companies with fewer than 250 employees and under $10M revenue. Others must pay. [Docker licence](https://docs.docker.com/subscription-billing/desktop-license/)

**Experiment: Ditto's image in Docker** (built from a scratch copy with only the test network's proxy certificate added)

|                                        | Default `docker run` | With `--cap-add NET_ADMIN` |
| -------------------------------------- | -------------------- | -------------------------- |
| Ready                                  | 2.4 s                | 2.7 s                      |
| Isolation report                       | `none`               | `filter-user-only`         |
| Direct internet from browser and shell | Connected            | Refused                    |

- The image used 1.71 GB on disk and about 337 MiB of memory. Chrome fell back to `--no-sandbox` in both runs.
- `computer/Dockerfile` hard-codes the linux-x64 `agent-browser` binary, so the image is amd64-only today. On Apple silicon it needs emulation or an arm64 build.

### Inferences

- An arm64 image is now practical, because `agent-browser` ships a Linux arm64 binary and Debian has its own Chromium package. Do this before promoting Docker mode on Macs.
- Mount only named folders, never the user's home directory.

### Gaps

- Lima, Firecracker and raw libkrun were not researched.
- Pull time, emulation speed and Docker mode on macOS or Windows were not measured.

## What do other local agent apps do?

### Takeaway

Most keep the agent on the host and separate its risky parts: a dedicated browser profile, a sandboxed shell or a VM. Control of the whole desktop is a separate, permissioned feature.

### Cited Findings

- **Claude Cowork** runs its harness in a Linux VM with network controls and mounted folders, according to an Anthropic engineer. [Hacker News](https://news.ycombinator.com/item?id=47220118) A July 2026 escape abused a shared host folder. [CSA research note](https://labs.cloudsecurityalliance.org/research/csa-research-note-claude-cowork-sharedroot-sandbox-escape-20/)
- **Codex** uses operating-system sandboxes for commands. [Codex sandboxing](https://developers.openai.com/codex/concepts/sandboxing)
- **ChatGPT desktop** has a built-in browser with a separate profile and per-site permissions. [Browser docs](https://learn.chatgpt.com/docs/browser)
- **OpenClaw** leaves sandboxing off by default and offers Docker, Podman, SSH and other backends. [OpenClaw sandboxing](https://docs.openclaw.ai/gateway/sandboxing)
- **Native desktop control** in ChatGPT covers macOS and Windows. It needs Screen Recording and Accessibility permission on macOS, asks for approval per app, and needs the target app visible on Windows. [Computer Use docs](https://learn.chatgpt.com/docs/computer-use)
- **Cua Driver** is an MIT-licensed driver for native desktop automation on all three systems. [cua](https://github.com/trycua/cua)

### Inferences

- Leave native desktop control out of the first version. It exposes every signed-in app and cannot be limited by a site list. If added later, make it opt-in, per app, with a visible stop control.

### Gaps

- Cowork's current per-platform design was not confirmed from a primary Anthropic page.

## How should site approval work without Cloudflare?

### Takeaway

Keep Ditto's existing policy protocol and run the filter in the CLI. Cloudflare's outbound interception is not needed, because the repo already does its own filtering.

### Cited Findings

- Cloudflare's version handles outbound requests in Worker code, can change policy at run time, and needs its CA certificate trusted for HTTPS. [Outbound traffic](https://developers.cloudflare.com/containers/configuration/outbound-traffic/)
- Ditto's filter is a mitmproxy add-on that matches exact hosts, separates `navigation` from `subresource` and numbers its refusals (`computer/filter/egress_filter.py`). `workspace.ts` talks to it over HTTP.

### Inferences

- A plain CONNECT proxy sees only the host name. That is enough to allow or refuse a site, but not to tell a page load from a subresource. Chrome's CDP network events can supply that, which avoids intercepting the browser's HTTPS.
- Shell commands do not need the distinction, so a host-level proxy is enough for them.
- Ditto should state the active protection honestly: "Isolated" for Docker with the fence verified, and a weaker label for host mode.

### Gaps

- No filter port was built, so the CDP approach is a design, not a result.
- Whether mitmproxy could be bundled for macOS and Windows was not checked.

## Is a cloud app with a local computer a good hybrid?

### Takeaway

It is a proven pattern and a good second step, but not the first Local mode. It keeps the control plane and conversations in the cloud, while the goal is to run Ditto from the user's machine.

### Cited Findings

- **Cursor** workers open an outbound connection from the user's network, and tool calls run there while Cursor keeps orchestration. [Cursor blog](https://cursor.com/blog/self-hosted-cloud-agents)
- **Claude Managed Agents** can run tools in a self-hosted sandbox through a worker holding an environment key, while the agent runs on Anthropic's servers. [Claude docs](https://platform.claude.com/docs/en/managed-agents/self-hosted-sandboxes)
- **Cloudflare's Sandbox bridge** goes the other way: an HTTP API to sandboxes hosted on Cloudflare. [Sandbox bridge](https://developers.cloudflare.com/sandbox/sdk/bridge/)

### Inferences

- If the CLI's computer daemon speaks the same protocol as the container, a later connector can expose that daemon to the hosted app over one outbound WebSocket.
- In the hybrid, the hosted service could direct commands on the user's machine. It therefore needs device pairing, revocation and local limits the cloud cannot raise.

### Gaps

- No connector was prototyped. Whether subscription terms allow a hosted app to drive a local subscription belongs to the subscription notes.

## What should Ditto pick?

### Takeaway

**Runtime:** pinned workerd, supervised by the CLI. **Computer:** host Chrome with a dedicated profile plus a sandboxed shell by default, with the Docker image as the optional isolated mode.

### Cited Findings

|                         | Host browser and sandboxed shell                                                       | Docker image                                         |
| ----------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Install                 | Nothing, or a Chrome for Testing download                                              | Docker and a 1.7 GB image (experiment)               |
| Start                   | Under 1 s for the browser (experiment)                                                 | 2.4–2.7 s once the image exists (experiment)         |
| Isolation               | [OS sandbox](https://github.com/anthropics/sandbox-runtime); shared kernel and account | Container with a verified network fence (experiment) |
| Windows shell           | [Alpha](https://github.com/anthropics/sandbox-runtime)                                 | Linux shell through Docker's VM                      |
| Same behaviour as Cloud | Close                                                                                  | Closest                                              |
| Apple silicon           | [Native Chrome](https://googlechromelabs.github.io/chrome-for-testing/)                | amd64 image today (`computer/Dockerfile`)            |

### Inferences

- Build in this order:
  1. Run Ditto's build on workerd from a generated `config.capnp`, with D1, R2, assets and a restart test.
  2. Add a local `Instance` that calls a CLI daemon through an `external` binding.
  3. Back the daemon with Docker first: it reuses everything and proves the seam.
  4. Add host Chrome, the screencast and the sandboxed shell, then make that the default on macOS and Linux.
  5. On Windows, use the host browser but keep the shell in Docker or WSL2 until a native sandbox is stable.
- If the sandbox cannot start, turn the shell off and say so. Do not fall back to an unsandboxed shell.
- Recommend Docker mode for unfamiliar repositories or files.

### Gaps

- The recommendation rests on Linux tests. A macOS spike of steps 1 and 4 should come before committing to the default.
