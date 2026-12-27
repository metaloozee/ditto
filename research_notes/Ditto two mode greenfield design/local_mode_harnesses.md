# Ditto Local mode: harnesses, relay, permissions and terms

Read 2026-12-27. T3 Code citations are source code at commit `d794926`, read but not run. Everything else is vendor documentation unless marked. Nothing here was built or tested. It builds on the notes in `../Ditto local mode architecture/`.

## 1. How does T3 Code drive the user's installed Codex and Claude Code?

### Takeaway

T3 runs the user's own `codex` and `claude` binaries, asks each one whether it is signed in, and stores the vendor's thread ID next to its own thread. Copy this design, but not its default of Full access.

### Cited Findings

**Finding the binary**

- Code: the setting defaults to the command names `codex` and `claude`, with an optional full path. [settings.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/packages/contracts/src/settings.ts#L737-L743)
- Code: T3 reads `PATH` from the user's login shell, because a background service does not inherit it. It has fallbacks for macOS and Windows. [shell.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/packages/shared/src/shell.ts#L596-L650)
- Code: on Windows it resolves `.cmd` and `.ps1` shims to the real Claude executable. [ClaudeExecutable.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/Drivers/ClaudeExecutable.ts#L10-L122)

**Version and login**

- Code: a manifest marks versions supported, degraded, unsupported or broken. At this commit Codex 0.156.0+ and Claude 2.1.280+ are supported. [model-manifest.json](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/model-manifest.json#L5-L34), [providerCompatibility.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/providerCompatibility.ts#L72-L122)
- Code, Codex: it starts `codex app-server`, then calls `account/read`, `model/list` and `account/rateLimits/read`. No account while OpenAI auth is required means signed out. [CodexProvider.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/CodexProvider.ts#L700-L752)
- Code, Claude: it opens an SDK query that never sends a prompt and reads the account, plan, token source and models from initialization. Plan usage comes from a method named `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`. [ClaudeProvider.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/provider/ClaudeProvider.ts#L660-L760)

**Sessions**

| Step      | Codex (app-server)                                                                                                                                                                                  | Claude (Agent SDK)                                                                                                                                                                                                          |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start     | [`thread/start`](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L10229-L10274)                         | [`query()` with the user's binary path and a session ID T3 picks](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L3126-L3300) |
| Resume    | [`thread/resume`](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L10285-L10350)                        | [`resume: <session id>`](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L3126-L3128)                                          |
| Steer     | [`turn/steer` with the expected turn ID](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L10595-L10634) | [message pushed into the open stream, priority `next`](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L18255-L18272)          |
| Interrupt | [`turn/interrupt`](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L8520)                               | [`interrupt()`](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L2665)                                                         |

- Code: vendor thread IDs live in a SQLite table. [migration 055](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/persistence/Migrations/055_OrchestrationV2.ts#L143)
- Code: an idle vendor process is released after 2 minutes if it can be resumed. Background work can hold it for up to 4 hours. [ProviderSessionManager.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/ProviderSessionManager.ts#L111-L117)
- Code: pending approvals do not survive a restart, for either vendor. [Claude](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterSupport.ts#L52-L150), [Codex](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapterSupport.ts#L41-L123)
- Code: if Claude says "No conversation found", T3 starts a new session and gives it the thread history. [ClaudeAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L927-L936)
- Code: an interrupted Codex turn can leave commands running. [CodexAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L11633)
- Code: a usage limit is stored with its reset time, and T3 can optionally continue after it. [usageLimitRecovery.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/usageLimitRecovery.ts#L8-L77)

### Inferences

- Ditto needs one small adapter per vendor: `probe`, `start`, `resume`, `send`, `steer`, `interrupt`, `answerApproval`, and an event stream.
- Fetch models from the machine at runtime. A list held in the cloud would be wrong for some plans.
- Show "Claude usage" only when available, because its source is marked unstable.

### Gaps

- T3's behaviour was read, not run.
- The npm versions today (Codex 0.180.0, Agent SDK 0.3.358, t3 0.1.18, from `npm view`) are newer than those this commit was built for.

## 2. How should the hosted web app reach the user's computer?

### Takeaway

Pick an outbound WebSocket from the CLI to Ditto's cloud, with one Durable Object per machine. It keeps one web app and one API for both modes, and needs no tunnel. The cost is that conversation text passes through Ditto's servers.

### Cited Findings

**Who does this**

- Cursor's My Machines (docs now served from docs.grok.com): "A worker on your machine opens an outbound connection... No inbound ports or firewall changes are required." The user picks the machine in the web app. The agent loop runs in the vendor's cloud, unlike Ditto's plan. [My machines](https://docs.grok.com/build/agents-window/cloud-agent/self-hosted/my-machines)
- Claude Code Remote Control uses outbound HTTPS only, runs locally, and stores the transcript on Anthropic's servers while connected. [Remote Control](https://code.claude.com/docs/en/remote-control)
- Codex remote connections use "a secure relay layer" so machines are not exposed to the internet. The host must stay awake and online. [Remote connections](https://learn.chatgpt.com/docs/remote-connections)
- Capy is the closest product match. One **Machine** menu picks cloud or this computer, and threads can be followed from any browser. A thread waits up to 24 hours for an offline computer, then continues on reconnect. Servers use a CLI called Dock. [Capy desktop](https://docs.capy.ai/desktop) (modified 2026-11-15)
- T3 Connect instead gives each host its own Cloudflare tunnel. See `t3code_and_linear.md` and `tunnel_and_pairing.md`.

**Comparison**

|                    | 1. Outbound WebSocket relay   | 2. Tunnel per machine                                                                                                                        | 3. Browser to localhost                                                                                                                      |
| ------------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Works from a phone | Yes                           | Yes                                                                                                                                          | No                                                                                                                                           |
| Same API as Cloud  | Yes                           | No: second origin and login                                                                                                                  | No                                                                                                                                           |
| Offline state      | Cloud knows and keeps history | Page cannot reach the host                                                                                                                   | Same                                                                                                                                         |
| Privacy            | Ditto can read traffic        | Traffic can bypass Ditto's app servers                                                                                                       | Stays on the machine                                                                                                                         |
| Latency            | One extra hop                 | One edge hop                                                                                                                                 | Lowest                                                                                                                                       |
| Fixed cost         | Very low while idle           | First 1,000 tunnels free, then [$4.50 a month each, idle included](https://developers.cloudflare.com/tunnel/features/tunnels-for-platforms/) | None                                                                                                                                         |
| Blocker            | None found                    | More parts to run                                                                                                                            | [Safari blocks it](https://bugs.webkit.org/show_bug.cgi?id=171934), [Chrome prompts](https://developer.chrome.com/blog/local-network-access) |

**Limits and cost**

- Messages can be up to 32 MiB, with a soft limit of 1,000 requests per second per object. [Limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- Incoming messages bill at 20:1, outgoing messages are free, and hibernation stops duration charges. [Pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Hibernation works only when the object is the WebSocket server, so the CLI must dial out to it. [WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)

**CLI login**

- Better Auth has a device authorization plugin based on RFC 8628. It covers CLIs, and the approving page must warn about codes received in phishing messages. Its first-party path returns a normal session token; the OAuth Provider path returns a scoped token. [Better Auth](https://better-auth.com/docs/plugins/device-authorization)
- Claude's Remote Control has trusted-device enrolment with immediate revocation and an email on enrolment. [Remote Control](https://code.claude.com/docs/en/remote-control)

### Inferences

**Flow**

1. `ditto login` shows a short code. The user approves it in the web app while signed in.
2. The CLI creates a key pair and registers its public key, name and OS. The cloud stores a machine record.
3. `ditto serve` signs a challenge, gets a short-lived connection token, and opens the WebSocket.
4. The web app sends commands to the cloud API as it does for Cloud mode. The machine's object forwards them.
5. The CLI writes each event to a local outbox with a sequence number, sends it, and removes it after an acknowledgement.
6. Revoking a machine deletes its key and closes its socket.

**Rules**

- Use a machine-scoped credential, not a full user session token.
- The relay carries prompts, events and approvals. It never carries vendor logins or tokens.
- Commands need an ID and an expiry, so a stale "delete this" does not run a day later. Show queued messages as waiting, with a cancel button.
- State plainly in the UI that chat text is stored by Ditto. End-to-end encryption can come later, but then the cloud cannot search, notify with content, or show history on a new device without key sharing.

**Live browser view.** Send JPEG frames over the same socket only while someone watches. At 5 frames a second and about 25 KB a frame, that is about 450 MB an hour and 900 billed requests an hour. Move to a direct path only if this proves too slow.

### Gaps

- Relay latency and the live view were not measured.
- No source states whether Capy encrypts relay traffic end to end.

## 3. What do Codex and Claude expose today?

### Takeaway

Use `codex app-server`, not the Codex SDK. Use the Claude Agent SDK, pointed at the user's installed `claude`. Both give persistent sessions, streaming, interruption and approval callbacks.

### Cited Findings

**Codex**

- OpenAI's own split: the SDK is for automating tasks and CI; app-server is for "custom clients that handle authentication, conversation history, approvals, and streamed agent events". [Codex SDK](https://learn.chatgpt.com/docs/codex-sdk)
- app-server has thread start, resume, fork, archive and delete, manual compaction, steer and interrupt. Client-supplied `dynamicTools` are experimental. Stdio is the default transport, and WebSocket is experimental. [App server](https://learn.chatgpt.com/docs/app-server)
- Approvals arrive as requests from the server for commands, file changes, extra permissions and MCP questions. Answers include accept, accept for session, decline and cancel. [App server](https://learn.chatgpt.com/docs/app-server)
- Two controls work together: the sandbox (what is possible) and the approval policy (when to ask). [Approvals](https://learn.chatgpt.com/docs/agent-approvals-security)
- **Changed:** `approval_policy = "untrusted"` is retired and "can prevent either client from starting". The replacement for read-only use is `read-only` plus `on-request`. [Approvals](https://learn.chatgpt.com/docs/agent-approvals-security). **Conflict:** T3 still sends `untrusted` in its Supervised mode at this commit. [CodexAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L867-L915)
- **Important for `git` and `gh`:** in `workspace-write`, network is off by default. `.git` is read-only, including the real Git directory behind a worktree. [Approvals](https://learn.chatgpt.com/docs/agent-approvals-security)
- The sandbox uses Seatbelt on macOS, `bwrap` and `seccomp` on Linux, and MXC or older fallbacks on Windows. [Approvals](https://learn.chatgpt.com/docs/agent-approvals-security)

**Claude**

- Sessions are JSONL files under `~/.claude/projects`, and can be resumed or forked on the same machine. [SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
- Checks run in this order: hooks, deny rules, ask rules, mode, allow rules, then `canUseTool`. [Permissions](https://code.claude.com/docs/en/agent-sdk/permissions)
- Default options load the user's and project's settings files, so the user's own allow and deny rules apply. [Permissions](https://code.claude.com/docs/en/agent-sdk/permissions)

| Mode                | What it means for Ditto                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| `default`           | Unapproved tools reach `canUseTool`                                                                        |
| `acceptEdits`       | File edits and filesystem commands pass; [MCP tools do not](https://code.claude.com/docs/en/agent-sdk/mcp) |
| `plan`              | Plans without editing                                                                                      |
| `auto`              | A classifier model decides                                                                                 |
| `dontAsk`           | Denies instead of asking                                                                                   |
| `bypassPermissions` | Skips most prompts; deny rules and hooks still apply                                                       |

- `canUseTool` can wait indefinitely. For long waits, a `PreToolUse` hook can return `defer`, the process can exit, and the session can resume later with the answer. [User input](https://code.claude.com/docs/en/agent-sdk/user-input)
- Subagents run in the background by default, and their report arrives in a later turn. [SDK subagents](https://code.claude.com/docs/en/agent-sdk/subagents)

### Inferences

- The owner's "`--non-interactive`" flag does not exist. The equivalent is `claude -p`, but the Agent SDK is better here because it supports approvals and streaming input. See `subscription_access.md`.
- Start one app-server per machine and run many Codex threads in it. Claude needs one process per active session.
- Do not copy T3's Supervised mapping. Test read-only plus `on-request` instead.

### Gaps

- Whether app-server itself rejects `untrusted`, or only the config file does, was not tested.
- Whether `gh` can read its login from the macOS keychain inside the Codex sandbox was not tested.

## 4. Can the vendors' permission modes be enough on their own?

### Takeaway

Partly. The vendor should decide _when_ to ask, so Ditto needs no policy engine of its own. Ditto must still carry the question to the user, handle silence, and guard the tools it adds.

### Cited Findings

- Auto-approved tools never reach `canUseTool`. [Permissions](https://code.claude.com/docs/en/agent-sdk/permissions)
- Claude `Edit` deny rules do not stop a script from changing the same file; that needs the Bash sandbox. [Permissions](https://code.claude.com/docs/en/agent-sdk/permissions)
- The Codex network proxy does not filter MCP connections, web search or browser activity. [Approvals](https://learn.chatgpt.com/docs/agent-approvals-security)
- Codex always asks before an MCP tool that marks itself destructive, unless it also marks itself read-only. [Approvals](https://learn.chatgpt.com/docs/agent-approvals-security)
- Claude has an equivalent marker that forces user interaction for an MCP tool. [Permissions](https://code.claude.com/docs/en/agent-sdk/permissions)
- T3 defaults to Full access, and a delegated child can never exceed its parent. [permission-modes.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/permission-modes.md), [subagents.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/subagents.md#L20)
- T3's rule is never to emulate a mode a vendor lacks. [03_providers.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/internals/03_providers.md#L42-L51)

### Inferences

**One setting per bot**

| Ditto setting                   | Codex                                       | Claude              |
| ------------------------------- | ------------------------------------------- | ------------------- |
| Ask first                       | read-only, `on-request`, user reviews       | `default`           |
| Edit freely (suggested default) | workspace-write, `on-request`, user reviews | `acceptEdits`       |
| Auto                            | same, with `auto_review`                    | `auto`              |
| Full access                     | no sandbox, no approvals                    | `bypassPermissions` |

These rows are similar, not identical. Codex uses an OS sandbox; Claude's modes are rules about tool calls. The UI should not promise the same protection.

**What Ditto must build**

1. **Approval cards.** Save each request locally and in the cloud with an ID, the exact command and the folder. The first valid answer wins, and the card closes everywhere.
2. **Silence.** Never approve on a timeout. Notify, wait, then park the turn: use `defer` for Claude, and decline with "no answer" for Codex. Offer to continue later.
3. **Restart.** Mark open requests expired, because neither vendor keeps them.
4. **"Always allow".** Use the vendor's own rules or session grant. Say that it may also apply when the user runs the agent themselves.
5. **Its own tools.** Browser, Plugin and `spawn_thread` calls are checked in the daemon and again in the cloud for Plugins, not only by the vendor mode. Reads can pass; sending, deleting, paying and publishing need approval in every mode except an explicit grant.
6. **Limits.** Full access is off by default, set per bot, and confirmed on the computer itself. A child never gets more than its parent.

**Honest limit.** The bot runs as the user in the user's shell. It can use whatever `git`, `gh`, SSH keys and cloud CLIs can reach. A separate working folder is organisation, not isolation. Prompt injection from a web page or email can reach that shell.

### Gaps

- How Codex handles an approval left open for hours was not tested.
- The minimum plan for Claude `auto` was not checked.

## 5. Can one bot session live for months?

### Takeaway

The bot can; a vendor session should not have to. Ditto should keep its own transcript as the record and treat each vendor session as replaceable.

### Cited Findings

- Claude deletes transcripts, including subagent transcripts, once they are older than `cleanupPeriodDays`. The default is 30 days. [Claude directory](https://code.claude.com/docs/en/claude-directory#cleaned-up-automatically)
- Auto memory files are not deleted by that sweep. [Claude directory](https://code.claude.com/docs/en/claude-directory#cleaned-up-automatically)
- Transcripts are plain text, and can contain secrets that a tool printed. [Claude directory](https://code.claude.com/docs/en/claude-directory#plaintext-storage)
- The transcript format is internal and changes between versions. Running one session in two processes can lose messages. [Sessions](https://code.claude.com/docs/en/sessions)
- Anthropic says saving results as app state and starting a fresh session is often more robust than moving transcript files. [SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
- Codex keeps threads as JSONL until archived or deleted, and can compact on request. Resuming with another model warns and adds a one-time instruction; a different model provider needs a fork. [App server](https://learn.chatgpt.com/docs/app-server)
- T3 switches vendor by starting a new session with a budgeted history, 16,000 tokens by default, and lets the agent read older messages through a tool. [portable-handoffs.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/portable-handoffs.md)

### Inferences

- **Stored by Ditto:** messages, results, approvals, files made, child threads, and a short bot memory (goals, preferences, open work).
- **Rotate the vendor session** when the user switches vendor, the session is missing, the CLI version breaks resume, or compaction starts losing quality. Rotate between turns.
- **A new session receives:** bot instructions, bot memory, open work, recent turns, and a `read_history` tool.
- Do not change the user's global `cleanupPeriodDays`. It would also change their own Claude Code. Rebuilding from Ditto's transcript removes the need.
- Switching Codex to Claude is a handoff, never a true resume. Tell the user that hidden context is lost.

### Gaps

- No documented automatic age limit for Codex rollouts was found. That is not proof that none exists.
- No measurement of quality after many compactions was found. Set the rotation threshold by testing.

## 6. Child threads: vendor subagents or Ditto's own sessions?

### Takeaway

Use Ditto-owned child sessions for heavy code work, each with its own vendor session and Git worktree. Leave vendor subagents on for small work inside a turn.

### Cited Findings

- T3 has both kinds. Delegated threads can use another vendor and their own worktree; native ones are read-only in its UI. [subagents.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/subagents.md#L5-L22)
- Capy starts a new worktree by default for each local thread. [Capy desktop](https://docs.capy.ai/desktop)
- Codex subagents inherit the parent's sandbox and approval settings. A request that cannot be shown fails and is reported to the parent. [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)
- Claude allows up to 64 subagents at once and three levels by default, both configurable. [SDK subagents](https://code.claude.com/docs/en/agent-sdk/subagents)
- Resuming a Claude session does not restore background commands, and only notes unfinished subagents. [Sessions](https://code.claude.com/docs/en/sessions)
- Anthropic suggests starting at 1 GiB of RAM per agent. [Hosting](https://code.claude.com/docs/en/agent-sdk/hosting)
- Codex `turn/start` can deliver a client tool result and queue it if a turn is active. [App server](https://learn.chatgpt.com/docs/app-server)

### Inferences

**Tools given to the parent:** `spawn_thread(task, repo, vendor?, mode?)`, `message_thread`, `list_threads`, `stop_thread`.

**Flow**

1. The daemon checks the limits, creates a branch and worktree, and starts a new vendor session.
2. `spawn_thread` returns at once with an ID, so the parent stays free to chat.
3. The child finishes. The daemon saves its summary, branch, changed files and test result.
4. The daemon notifies the parent once: through the queue above for Codex, or a `next` message for Claude. If the parent is idle, this starts a turn.
5. The user can open any child, read it, and reply to it.

- Start with three active children per machine, and no grandchildren.
- Because Codex keeps `.git` read-only, let the daemon commit the child's work, or ask for approval. Do not give full access just to commit.
- Keep worktrees with uncommitted work. Never delete them silently.
- A child's report is data, not a user instruction. It cannot approve anything.

### Gaps

- The limit of three is a starting guess, not a measured value.
- Tasks that are not in a Git repository need a plain folder, so two children must not share one.

## 7. How should a bot use the installed Chrome?

### Takeaway

The daemon should start the installed Chrome headless with a separate profile for each bot, and offer the browser as a Ditto MCP server. Use `agent-browser` underneath for a first version, because it already streams the view and accepts input.

### Cited Findings

| Tool (npm, 2026-12-27)                                                              | Useful                                                                                         | Watch for                                                                          |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [agent-browser 0.45.1](https://github.com/vercel-labs/agent-browser)                | A daemon and browser per session; `--cdp` attach; MCP server; Apache-2.0                       | Defaults to downloading Chrome for Testing; labs product                           |
| [chrome-devtools-mcp 1.17.0](https://github.com/ChromeDevTools/chrome-devtools-mcp) | Made by Chrome's team; `--headless`, `--isolated`, `--executablePath`; small `--slim` tool set | Google usage statistics on by default; supports only Chrome and Chrome for Testing |
| [@playwright/mcp 0.0.88](https://github.com/microsoft/playwright-mcp)               | `--browser chrome`, `--cdp-endpoint`, `--user-data-dir`, `--isolated`                          | States it is "**not** a security boundary"; one browser per profile                |

- agent-browser streams JPEG frames over a loopback WebSocket, and accepts mouse, keyboard and touch input. A frame costs about 25 KB at 1280x720 quality 20, or 9 KB at 640x360. It can send only the newest frame and wait for an acknowledgement. [Streaming](https://agent-browser.dev/streaming)
- Since Chrome 136, remote debugging is ignored for the default profile, so a separate data directory is required. [Chrome blog](https://developer.chrome.com/blog/remote-debugging-port)
- T3 uses a headless browser on the host, streams it, and has a "Take control" button. [browser.md](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/docs/user/browser.md)

### Inferences

- **Find Chrome:** user setting first, then the standard Chrome, Edge and Chromium locations per OS. If none is found, offer to download Chrome for Testing. Do not download silently.
- **Profile:** `~/.ditto/bots/<id>/chrome`. Never the user's own profile. The bot starts signed out, which matches the wish to use Plugins for Gmail.
- **Several bots:** one Chrome process and profile per bot. Children use temporary profiles. Close Chrome when idle.
- **Debug connection:** use a pipe where the tool allows it, otherwise a random loopback port. Any local program can use an open debugging port.
- **Live view:** the daemon reads the local stream and forwards frames only while someone watches. Pass the viewer's acknowledgements all the way back.
- Wrap the tool in Ditto's MCP server so both vendors see the same few tools, and the engine can change later.

### Gaps

- agent-browser with the user's installed Chrome, one profile per bot, was not tested on macOS or Windows.
- Some sites will block headless Chrome. How many was not measured.

## 8. How do Gmail, Calendar and GitHub work in Local?

### Takeaway

Keep Plugin connections in Ditto's cloud and offer them to the local agent as MCP tools through the daemon. Also let the agent use local CLIs such as `gh`. Gmail then works without signing in inside the bot's browser.

### Cited Findings

- Claude accepts HTTP MCP servers with custom headers. The SDK does not run an interactive OAuth flow. [SDK MCP](https://code.claude.com/docs/en/agent-sdk/mcp)
- Codex accepts HTTP MCP servers with a bearer token from the environment, static headers, or a helper command. Helper headers are refreshed once after a `401` or `403`. It also has per-tool allow lists and approval modes. [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp)
- Codex's default MCP tool timeout is 60 seconds. [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp)
- T3 gives each vendor session a local MCP server with an authorization header, and pre-approves only its own tools. [ClaudeAdapter.ts](https://github.com/pingdotgg/t3code/blob/d79492653acde68d23e3949cd38c5c22fe6ec84d/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L3373-L3412)

### Inferences

**Path:** vendor agent → daemon's MCP server on loopback → relay → Ditto cloud → Gmail.

- The vendor process holds only a random per-session loopback token. The daemon holds the machine credential, and Google tokens stay in the cloud. This also avoids refreshing headers inside a long session.
- The cloud checks user, machine, bot and Plugin grant on every call.

| Request                           | Route                                                        |
| --------------------------------- | ------------------------------------------------------------ |
| "How many open issues in repo X?" | `gh` if installed and signed in; otherwise the GitHub Plugin |
| "Summarize my top 5 emails"       | Gmail Plugin. If not connected, show a Connect card          |
| "Push this branch"                | Local `git` and the user's own login                         |

- Tell the agent at session start which Plugins are connected and which CLIs are present.
- `gh` needs network. Under Codex's default sandbox it will ask first.
- `gh` acts with the user's full login, while the Plugin can be limited. Show which one was used.
- MCP servers the user already set up in Codex or Claude may also load. Decide whether bots inherit them, and show the list.

### Gaps

- Gmail scope review and Google verification were not covered here.
- Set a longer tool timeout for calls that wait for approval. The right value needs testing.

## 9. What do the vendors allow?

### Takeaway

This is **not settled**, and it is the main risk to Local. OpenAI's text says app-server sign-in was never permitted for commercial or hosted services. Anthropic's text permits users to sign in to an unmodified Claude Code, but also says products may not offer Claude.ai login or plan limits without approval. Get written answers before launch.

### Cited Findings

None of these three pages shows a date. All were read on 2026-12-27.

**OpenAI**, [App server, Auth endpoints](https://learn.chatgpt.com/docs/app-server):

> "If you've built a local or open-source application using Codex app-server authentication, you can continue using it, though we recommend migrating to Sign in with ChatGPT..."

> "App-server authentication has never been permitted for commercial or hosted services. We launched Sign in with ChatGPT to support these use cases..."

**Anthropic**, [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance):

> "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users."

> "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code..."

- The same page says running Claude Code in a product requires agreeing to the Commercial Terms. The binary must not be modified, and a product may not collect, store or pass on Claude credentials. [Legal](https://code.claude.com/docs/en/legal-and-compliance)

**Anthropic**, [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview):

> "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK."

- Agent SDK and `claude -p` use still draws on plan limits, per a notice of 2026-06-15. That is about billing; it does not grant permission. [Claude Help](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)

### Inferences

| Case                                                   | Status                                                                  |
| ------------------------------------------------------ | ----------------------------------------------------------------------- |
| User's own API key, in either mode                     | The clear route in both vendors' documents                              |
| Free or open-source Ditto, fully local, Codex plan     | Existing local apps may continue. A _new_ app is not clearly covered    |
| Paid Ditto or hosted web UI, Codex plan                | On the plain wording, not permitted. OpenAI would have to say otherwise |
| User signed in to unmodified `claude`, driven by Ditto | Unresolved. The two Anthropic pages point in different directions       |
| Ditto collects, stores or relays a vendor login        | Not allowed by Anthropic. Do not build it                               |
| Naming the product after Claude Code                   | Not allowed. Plain text saying it runs Claude Code is allowed           |

- T3 Code, Capy and others doing something similar is not permission for Ditto.
- **Recommendation:** build Local so that it works with API keys. Turn on each subscription only after that vendor agrees in writing.

**Questions to send**

1. OpenAI: may a hosted web app control a local CLI that runs `codex app-server` with the user's existing login? Does the answer change if Ditto is paid or open source?
2. Anthropic: may a product drive the user's unmodified, already signed-in `claude` through the Agent SDK, with prompts typed in a hosted web app?

### Gaps

- No public answer from either vendor to this exact case was found.
- This is a reading of public documents, not legal advice.

## 10. How should the CLI be packaged?

### Takeaway

Ship a TypeScript CLI on npm first: `npx`-style trial, `ditto login`, `ditto serve`, and an optional background service. Add a single binary later if installing Node proves to be a barrier.

### Cited Findings

- The Agent SDK for TypeScript is an npm package. The Codex app-server speaks JSON over stdio, so any language works for it. [SDK overview](https://code.claude.com/docs/en/agent-sdk/overview), [App server](https://learn.chatgpt.com/docs/app-server)
- Cursor's worker has the same shape: install, `login`, `worker start`, then choose the machine on the web. It runs until stopped. [My machines](https://docs.grok.com/build/agents-window/cloud-agent/self-hosted/my-machines)
- Capy has a per-device "Keep awake while agents are running" setting. [Capy desktop](https://docs.capy.ai/desktop)
- Codex remote stops when the computer sleeps. [Remote connections](https://learn.chatgpt.com/docs/remote-connections)
- T3's service, update and keep-awake design is in `../Ditto local mode architecture/t3code_and_linear.md`: user-level service, never root, versioned installs with rollback.

### Inferences

- **Commands:** `login`, `serve`, `status`, `doctor`, `service install`, `logout`. `doctor` checks agents, login, Chrome, Git and the relay.
- **Files:** `~/.ditto/` holds the SQLite database, outbox, bot folders, worktrees and Chrome profiles. Put the machine key in the OS keychain where possible.
- **Runtime:** agent-browser needs Node 22 or later, so set Node 22 as the minimum.
- **Service:** LaunchAgent on macOS, systemd user unit on Linux, Task Scheduler on Windows. Opt-in.
- **Updates:** update Ditto only when idle, keep the previous version, and check a minimum protocol version on connect. Never update the user's Codex or Claude without asking.
- **Sleep:** hold a wake lock only during active work. On wake, reconnect and send the outbox. If a turn was cut, mark it interrupted; do not rerun it.

**Verdict on each part of the owner's idea**

| Idea                                            | Verdict                                                                                |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- |
| Lightweight CLI that authenticates and serves   | **Confirmed**                                                                          |
| Same web app, switch between Cloud and Local    | **Confirmed.** Choose it per bot, as a machine                                         |
| Starts a tunnel                                 | **Corrected.** Outbound WebSocket instead                                              |
| Uses installed, signed-in Codex and Claude Code | **Works technically. Permission is unsettled**                                         |
| No Sign in with ChatGPT                         | **Confirmed**, but it is the route OpenAI names for commercial and hosted services     |
| Codex SDK                                       | **Corrected.** Use app-server                                                          |
| Claude `--non-interactive`                      | **Corrected.** Use the Agent SDK                                                       |
| Own working directory                           | **Confirmed**, but it does not isolate anything                                        |
| Installed Chromium, headless, over CDP          | **Confirmed**, with a separate profile per bot                                         |
| Same shell, so `git` and `gh` work              | **Corrected.** Codex's default sandbox blocks network and `.git` writes until approved |
| Permissions handled by the SDK                  | **Partly.** Ditto must still deliver approvals, handle silence and guard its own tools |
| One long session per bot                        | **Corrected.** One long _bot_, over replaceable vendor sessions                        |
| Child threads for heavy code                    | **Confirmed**, as Ditto-owned sessions in worktrees                                    |

**Build order**

1. CLI login, relay, one Codex or Claude chat with streaming and interrupt, using an API key.
2. Approval cards, resume after restart, offline state, revocation.
3. Plugins through the daemon.
4. Child threads in worktrees.
5. Browser with live view.
6. Second vendor, handoff, background service.

### Gaps

- Nothing was packaged or run on macOS, Windows or Linux.
- Whether a single-file binary works well with the Agent SDK was not checked.
