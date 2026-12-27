# OpenBot and DuskBot: what the source shows, and what Ditto should borrow

## Which OpenBot, and what should Ditto take from it?

### Takeaway

"OpenBot" most likely means **CopilotKit/OpenBot**, but the closest match to Ditto's design is **openbot-hub/openbot** (made by Synthetify Labs): one main chat per bot, parallel side threads, the user's own Codex or Claude Code, and a web client that reaches the user's PC. For code reuse, prefer **OpenMausBot** (Apache 2.0). It carries nearly the same job runtime as the noncommercial DuskBot.

### Cited Findings

**The four names are three projects**

| Name                      | One line                                                                                                                                                                                              | Licence                                                                                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CopilotKit/OpenBot        | Self-hostable "AI coworkers" workspace for companies; laptop, Kubernetes and hosted. **Most likely the one the owner means**                                                                          | Template MIT; its threads/memory service is separate ([README](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/README.md#L103-L119)) |
| openbot-hub/openbot       | Local-first desktop app that drives Codex App Server, Claude Code, Grok and others ([README](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/README.md#L36-L44)) | PolyForm Noncommercial ([LICENSE](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/LICENSE))                                         |
| "Synthetify Labs" OpenBot | **The same project as openbot-hub**: its notice reads "Copyright 2026 Synthetify Labs" ([NOTICE](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/NOTICE))        | Commercial licence sold separately ([NOTICE](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/NOTICE))                               |
| meetopenbot/openbot       | Small local harness; the public repo is a snapshot and newer work is not published there ([README](https://github.com/meetopenbot/openbot/blob/276c20ee2f171ddeb0622d349e59d71a77f086ad/README.md))   | MIT through v0.5.3 ([README](https://github.com/meetopenbot/openbot/blob/276c20ee2f171ddeb0622d349e59d71a77f086ad/README.md))                                            |

**CopilotKit's backend is no longer public source**

- A commit on 2026-11-13 removed `server/`, `worker/`, `supervisor/` and `agent-computer/` ([commit](https://github.com/CopilotKit/OpenBot/commit/f71b0f4bb6223bc1c7aa0026ad0e3bd5ef9233b0)).
- The compose file now pulls a prebuilt server image ([docker-compose.yml](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docker-compose.yml)).
- A user issue calls v1.0.3 the last MIT version and proposes forking it; it was still open when read ([issue 1854](https://github.com/CopilotKit/OpenBot/issues/1854)).

**How to read the rest of these notes**

- "(code)" means read in source. For CopilotKit's server that is the last public commit, [6d1919a3](https://github.com/CopilotKit/OpenBot/tree/6d1919a3b53a0730894258f197f3beb4e8db4f2f), about v1.0.3.
- "(docs)" means the project's own documentation says so.

### Inferences

**Borrow**

| Idea                                                                           | Best source                          |
| ------------------------------------------------------------------------------ | ------------------------------------ |
| One main chat per bot; each side thread has its own provider session and queue | openbot-hub (idea only)              |
| One durable job record, one lifecycle, one way to wake the parent              | OpenMausBot (code reusable)          |
| Resume ID stored per engine; replay the transcript when the engine changes     | OpenMausBot (code reusable)          |
| One computer per person; a folder and browser profile per bot                  | CopilotKit OpenBot (MIT at 6d1919a3) |
| Job queue in the database, with leases and a key that blocks duplicates        | CopilotKit OpenBot (MIT at 6d1919a3) |
| GitHub writes made by the server, so the container holds no GitHub token       | CopilotKit OpenBot (docs only)       |

**Avoid**

- Depending on CopilotKit Intelligence for threads or memory.
- Copying the enterprise surface: Cedar policies, SCIM, group chats, many frameworks.
- Keeping child jobs only in server memory.
- Several delegation systems. DuskBot had to merge two, plus six wake paths.

### Gaps

- Rakazo was not cloned or read.
- openbot-hub was read through its README and architecture docs, not its TypeScript.
- Nothing was built or run, so no behaviour was observed.

## Component map: what runs where?

### Takeaway

CopilotKit OpenBot is a web app, an API server, Postgres, a licensed thread service and a separate computer container. openbot-hub instead keeps everything on the user's machine and uses the cloud only for accounts and connection setup, which is the better model for Ditto Local.

### Cited Findings

**CopilotKit OpenBot (docs)**

| Part                       | Job                                                      |
| -------------------------- | -------------------------------------------------------- |
| App, port 3010             | React client                                             |
| Server, port 3001          | Hono API, agent runtime, sign-in, policy, audit, plugins |
| Agent computer, port 4100  | Chromium and `/workspace`                                |
| Agent engines              | Separate services that speak the AG-UI protocol          |
| Supervisor                 | Creates one computer per person                          |
| PostgreSQL, object storage | Product data, versioned files                            |
| Intelligence               | Threads, memory, realtime gateway                        |

- Source for the table: [architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L12-L31).
- Server copies coordinate through Postgres `LISTEN/NOTIFY`, and a notification is never the record itself ([architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L31)).
- Run events are written to the thread and streamed from there. A reload or second tab replays a running turn from its start ([architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L37-L44)).
- The computer container receives none of the server's settings, so a bot's shell cannot read keys ([architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L29)).

**Where each mode runs (docs)**

- **Laptop:** one user, no sign-in, one shared computer, no supervisor; the desktop app runs Postgres, server and computer ([personal-edition.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/personal-edition.md#L1-L105)).
- **Team:** Helm on Kubernetes ([README](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/README.md#L113-L163)).

**openbot-hub (docs)**

- The host keeps its API on loopback. Other clients connect over WebRTC, directly or through a TURN server, with an end-to-end encrypted WebSocket relay as fallback ([README](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/README.md#L588-L594)).
- Cloudflare stores accounts, memberships and session records, but not chats, files or commands ([README](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/README.md#L592-L594)).
- The browser client reuses the desktop chat components over an authenticated host connection ([web-client.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/web-client.md#L8-L21)).
- Its paid hosted servers run the same host in a cloud sandbox. They ship without any AI subscription, so the owner signs in to a provider ([hosted-servers.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/hosted-servers.md#L43-L56), [providers](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/hosted-servers.md#L344-L355)).

### Inferences

- openbot-hub shows that one host program can serve both modes: on the user's PC, or in a cloud sandbox. Ditto can do the same with one "bot host" behind one web app.
- WebRTC plus a fallback relay is more than a first version needs. An outbound WebSocket from the CLI to Ditto's server is simpler, but Ditto's server then carries the traffic.

### Gaps

- The current CopilotKit server may differ from 6d1919a3; only its docs are public.

## Bot and session model: is there one lifetime thread per bot?

### Takeaway

Not in CopilotKit OpenBot, where every conversation is its own thread. openbot-hub does use a permanent main thread per bot plus side threads. In both designs the product's own transcript is the record, and the Codex or Claude session ID is only a shortcut for resuming.

### Cited Findings

**CopilotKit OpenBot**

- Two conversations with the same bot stay separate (docs, [coworkers.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/coworkers.md#L256-L262)).
- A mapping table links person and channel to a thread ID, with the chosen model and effort (code, [core.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/db/schema/core.ts#L507-L536)).
- **Compaction (code):** only what is _sent_ to the model is summarised. The stored conversation stays whole, and a tool can read details back ([context-summary.ts](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/shared/context-summary.ts#L1-L60)).
- Old tool results are cleared first, from about 150,000 input tokens, and replaced with a preview and a handle (code, [context-room.ts](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/shared/context-room.ts#L1-L60)).
- **Claude resume (code):** the engine sets `options.resume` to the session ID ([replay.py](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/agent-claude-sdk/src/replay.py#L1160-L1165)). Claude's transcript entries are stored with the thread, so another server copy can resume it ([session.py](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/agent-claude-sdk/src/session.py#L19-L45)).

**openbot-hub (docs)**

- A side thread is "a separate execution thread of one agent". The agent keeps one identity, workspace and settings; each side thread has its own provider thread, conversation, queue and result ([agents.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L1841-L1847)).
- The main thread cannot be archived, renamed or deleted ([agents.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L1881)).
- When a provider session ends, the next one gets a handoff of that thread's own transcript ([agents.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L1955-L1956)).
- **Codex trap:** `thread/resume` ignores `developerInstructions`, so memory and other changing context must go with each turn ([providers.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/providers.md#L228-L231)).

**DuskBot and OpenMausBot (code)**

- Each thread holds `resumeCursors`, one per engine account ([OpenMausBot store.ts](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/store.ts#L83-L90)). DuskBot describes a cursor as "provider-native continuation (e.g. a Claude session id)" ([contracts.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/contracts.ts#L109)).
- A changed engine or a missing cursor counts as "fresh" ([turn-context.ts](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/turn-context.ts#L22-L33)). The turn then replays the transcript under a "you are joining mid-thread" note ([turn-context.ts](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/turn-context.ts#L74-L99)).
- Compaction or a changed folder drops the cursors ([resume-plan.ts](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/resume-plan.ts#L22-L31)).
- A session that is behind gets only the messages it has not seen, capped at 12 messages or 4,000 bytes ([delta-context.ts](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/delta-context.ts)).

**Memory (docs)**

- CopilotKit: facts the person adds reach all bots; facts a bot forms stay with that bot ([how-openbot-works.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/how-openbot-works.md#L66-L70)).
- DuskBot: shared memory plus a `MEMORY.md` per bot, captured after two idle minutes or every six turns ([memory.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/memory.md#L3-L90)).

### Inferences

Ditto's rule can be short:

1. Ditto's transcript is the truth.
2. Store one resume ID per thread and engine account.
3. If the ID is missing, refused or belongs to another engine, start a new session from a summary plus recent messages.
4. Send memory and role with each turn, not only at session start.

### Gaps

- No Codex App Server driver was found in CopilotKit OpenBot; its Codex-related desktop code was not examined.

## Background work: how do child threads work?

### Takeaway

Copy the shape used by openbot-hub and DuskBot: a child is a visible thread of the same bot with its own session, and its result comes back to the main chat. None of the four codebases showed a git worktree per child thread, so Ditto must add that for parallel coding.

### Cited Findings

|          | CopilotKit OpenBot                                                                                                                                                                        | openbot-hub (docs)                                                                                                                                                            | DuskBot / OpenMausBot                                                                                                                                                                         |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start    | `run_subagent(task, answer)` ([code](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/agents/subagent.ts#L1-L52))                           | `start_task` ([docs](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L1920))                                 | `start_thread(title, message, report_back…)` ([code](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/drivers/agents-catalog.ts#L280-L303))    |
| Child is | Same bot, fresh hidden run, no view of the parent chat ([code](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/agents/subagent.ts#L1-L23)) | Side thread shown as a tab ([docs](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L1920-L1921))             | Row under the bot; does not see the parent chat ([code](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/drivers/agents-catalog.ts#L280-L303)) |
| At once  | 10 by default ([docs](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/configuration.md#L1461-L1502))                                             | 4 turns per agent by default ([docs](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L1852-L1856))           | About 1 per 2 GB RAM, minimum 3, maximum 16 ([DuskBot code](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/bot-thread-limits.ts))                  |
| Nesting  | None ([code](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/agents/subagent.ts#L1-L52))                                                   | A side thread cannot call `start_task` ([docs](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L1139-L1141)) | A self-opened job cannot open more jobs ([code](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/drivers/agents-catalog.ts#L280-L303))         |
| Files    | Shared computer ([code](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/agents/subagent.ts#L1-L23))                                        | Shared workspace, **no file locks** ([docs](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L2070-L2071))    | Thread folder or a shared project folder ([code](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/bot-cwd.ts#L27-L66))                         |

**How results return**

- **CopilotKit, old (code):** the parent waited for the tool result ([subagent.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/agents/subagent.ts#L204-L208)). **Now (docs):** the start call returns at once and the answer arrives at the bot's next step ([configuration.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/configuration.md#L1461-L1502)).
- **CopilotKit (docs):** a server restart loses a running helper ([configuration.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/configuration.md#L1461-L1502)).
- **CopilotKit (code):** the child thread ID is a hash of tool, parent thread and call ID, so the UI can show the child live before a result exists ([shared/subagent.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/shared/subagent.ts#L72-L116)).
- **CopilotKit (code):** a child never waits for approval. It hands the exact action back to the parent ([subagent.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/agents/subagent.ts#L217-L235)).
- **DuskBot (code):** each background turn ends as one line in the bot's main chat. Approval cards are copied there, and answering the copy answers the original. The line counts as information, never as the person's words ([background-threads.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/background-threads.ts#L1-L6)).

**The job record (DuskBot code and docs; OpenMausBot has nearly the same)**

- SQLite tables `assignments`, `assignment_events` and `inbox` ([store.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/runtime/store.ts#L113-L159)).
- States: `queued → running → waiting / needs_input → completed / failed / cancelled` ([runtime-contract.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/runtime-contract.md#L27-L34)).
- The row and its event are saved in one transaction before the runtime acts ([runtime-contract.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/runtime-contract.md#L25)).
- The parent wakes once, with every settled child's result together, or early if a child asks a question. Progress never wakes it ([runtime-contract.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/runtime-contract.md#L39-L46)).
- **After a restart:** a cut turn reruns at most once, and never if it had already sent, posted, pushed or paid ([runtime-contract.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/runtime-contract.md#L70-L83)).
- This one record replaced two delegation systems and six wake paths ([runtime-contract.md](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/docs/runtime-contract.md#L5)).
- Child threads are counted separately from the threads people start, because the parent may be waiting on them ([OpenMausBot code](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/bot-thread-limits.ts#L22-L32)).

**Git (docs)**

- CopilotKit: the bot works in a real checkout, but OpenBot itself writes the commits to GitHub after an approval card. The computer never holds a GitHub sign-in ([using-openbot.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/using-openbot.md#L970-L997)).

### Inferences

Suggested Ditto design:

1. `start_task(title, instructions)` returns at once. No nesting.
2. Each task is a row plus its own thread and engine session, shown as a card in the main chat.
3. Code tasks get their own git worktree and branch; other tasks share the bot's folder.
4. One result line wakes the main thread. Approvals appear in the main chat too.
5. Start with 3 or 4 tasks at once per bot, and a separate limit per container.
6. Use the restart rule above. It is small and prevents double-sent emails.

### Gaps

- The worktree finding comes from text searches, not a full read. In the four projects, matches appeared to concern the projects' own development or unrelated files.
- How openbot-hub writes a finished task's result into the main chat was seen only in passing in its docs.

## Computer: image, browser, shell, screen and sleep

### Takeaway

CopilotKit OpenBot validates Ditto's plan of one container per user, with a folder and browser profile per bot. Its laptop mode still works inside a container, so it is not a model for Ditto Local; openbot-hub and OpenMausBot are.

### Cited Findings

**Container (code at 6d1919a3)**

- Ubuntu 24.04, Node, Bun, Playwright's Chromium, port 4100, health check ([Dockerfile](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/agent-computer/Dockerfile#L6-L93)).
- Drops all Linux capabilities except five, blocks privilege gain, and allows at most 512 processes ([docker.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/supervisor/src/docker.ts#L564-L574)).
- The supervisor offers only ensure, stop, reset and list, never raw Docker access ([docker.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/supervisor/src/docker.ts#L18-L31)).

**Sharing (docs)**

- One computer per person. Each bot has its own folder and browser profile; an "Isolated" bot gets its own computer ([architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L133)).

**Shell and screen**

- One lasting bash session per bot. Commands get 2 minutes by default and 10 at most, then continue in the background with a log file (docs, [architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L239)).
- The live view is Chrome's own CDP screencast: JPEG frames and input over one WebSocket (code, [screencast.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/agent-computer/src/screencast.ts#L158-L188)).
- While a person has control, bot actions are refused, not queued (docs, [architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L229)).

**Sleep and size**

- Default idle limit is 30 minutes (code, [config.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/config.ts#L1438-L1439)).
- Idleness is read from the audit log, because calling the computer to ask would wake it (code, [culler.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/work/culler.ts#L1-L14)).
- On Kubernetes, sleep suspends the sandbox and keeps its volumes (code, [sandbox.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/computer/sandbox.ts#L1-L16)).
- 2 GB of memory is the stated minimum and 4 GB the recommendation (docs, [deployment.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/deployment.md#L97)).
- **Disk warning from OpenMausBot (docs):** one real cloud install reached 68 GB in 3.5 million files. Its remedy, off by default, deletes `node_modules` of conversations idle for 3 days once the disk passes 70% ([idle-reclaim.md](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/docs/idle-reclaim.md#L1-L33)).

**User's own machine (docs)**

- CopilotKit: bots stay in the container. The desktop app lends chosen folders read-only and asks before each write or command ([personal-edition.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/personal-edition.md#L126-L148)).
- openbot-hub: agents run on the computer with the user's account and, by default, Full access ([README](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/README.md#L25-L29)).
- openbot-hub side threads each own their browser tabs, but computer-use calls can collide on the screen ([agents.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L2068-L2071)).

### Inferences

- Ditto Cloud needs more in the image than this one lists: git, Python, build tools, and the Codex and Claude Code CLIs.
- Take idle state from Ditto's job table, not from the container.
- Plan disk cleanup from the start if tasks get their own worktrees, since each may install its own dependencies.

### Gaps

- No measured cost or start-up time for a woken computer was found.

## Plugins: Gmail, Calendar, GitHub

### Takeaway

Both CopilotKit OpenBot and OpenMausBot let a broker, Composio, run the sign-in and hold the tokens. That is the quickest route to Gmail, Calendar and GitHub; the costs are broad scopes and reliance on one vendor.

### Cited Findings

**CopilotKit OpenBot (docs)**

- One Composio key per deployment, with users separated by an ID on each call ([composio.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/plugins/composio.md#L36-L43)). Composio holds the tokens ([composio.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/plugins/composio.md#L3-L9)).
- Three steps: an admin enables the app, grants actions to a bot, and each person connects an account ([composio.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/plugins/composio.md#L11-L26)).
- Stated weaknesses: scopes are as wide as Composio's app requests, and one vendor holds everything ([composio.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/plugins/composio.md#L754-L774)).
- MCP servers can also be added by URL. Every call passes a grant check, then policy, then audit ([architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L436-L440)).
- Past 50 tools, app tools hide behind a `search_tools` tool ([architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L455-L473)).

**OpenMausBot (docs)**

- Common Gmail and Calendar actions are plain named tools, such as `gmail.search_emails` and `googlecalendar.list_events`, the same on every engine ([composio.md](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/docs/composio.md#L326)).
- With Composio-managed sign-in, new-email triggers are checked every 15 minutes at best ([composio.md](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/docs/composio.md#L56)).
- Using your own Google OAuth app is supported, but Google may require verification ([composio.md](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/docs/composio.md#L187-L191)).

### Inferences

- Give every engine the same Ditto MCP server. It checks the grant, calls the broker and logs the call, so plugins work the same in Cloud and Local, and tokens never reach the container.
- In Local mode, `gh` and `git` already work through the user's shell. Plugins matter there mostly for Gmail and Calendar.
- Start with a short list of named tools rather than a whole catalogue.

### Gaps

- Composio pricing and terms were not checked here.

## Permissions and approvals

### Takeaway

Copy the small card with four answers (once, this conversation, always, deny) and save approvals as rows that survive a restart. Leave shell and file permission to Codex and Claude Code, as the owner wants.

### Cited Findings

- **CopilotKit (docs):** deleting, sending, sharing, posting, paying and credentials always ask, before any rule or AI check applies ([approvals.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/approvals.md#L3-L24)).
- The card offers: allow once, for this conversation, always for this bot, or deny ([approvals.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/approvals.md#L260)).
- **Weakness (docs):** risky actions are recognised by words in tool names and button labels ([approvals.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/approvals.md#L249-L258)).
- **Weakness (docs):** the shipped policy default allows everything ([architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L75-L107)).
- **Approval row (code):** status, a digest of the exact action, and one row per tool call ([approvals.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/db/schema/approvals.ts#L89-L129)).
- **OpenMausBot (docs):** a thread that a bot opens takes the level of the conversation that opened it, so nothing runs above what the person chose there. The level is also capped by what the engine supports ([approval-levels.md](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/docs/approval-levels.md#L33-L57)).

### Inferences

Two layers are enough:

1. **Engine:** its own permission mode for shell and files. A child inherits its parent's mode.
2. **Ditto:** asks before plugin actions that send, post, delete or share. Tag each tool by hand rather than guessing from its name.

### Gaps

- openbot-hub's approval code was not read.

## Schedules and wake-ups

### Takeaway

Store schedules in the database, with one sweeper that puts due runs on the same queue as other work. Give each run a fresh thread and strict limits.

### Cited Findings

**Queue (code)**

- `work_items` has key (kind, key), an owner, a lease and an attempt count. The due minute is part of a schedule's key, so a repeat collides instead of running twice ([work.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/db/schema/work.ts#L17-L107)).
- Leases use the database clock, not the server's ([queue.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/work/queue.ts#L12-L17)).

**Schedules**

- A routine has an instruction, a five-field cron, a time zone and a next run time (code, [coworker.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/db/schema/coworker.ts#L107-L213)).
- Each run starts fresh (docs, [routines.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/routines.md#L90-L100)).
- Limits: every 15 minutes at most, 20 enabled (docs, [routines.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/routines.md#L278-L287)). Ten failures in a row switch it off (docs, [routines.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/routines.md#L353-L365)).
- Missed runs: the server skips them. The desktop runs the latest missed one on wake, if within 7 days (docs, [routines.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/routines.md#L367-L386)).

**Self wake-up (code)**

- A bot can schedule its own follow-up, 1 minute to 7 days ahead, at most 5 pending and 20 a day ([wake-up.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/agents/wake-up.ts#L1-L38)).

### Inferences

- In Local mode the laptop may be asleep. "Run the latest missed one on wake" is the right default there.

### Gaps

- None that affect the design.

## Data schema worth copying

### Takeaway

About ten tables cover Ditto. Most of what CopilotKit OpenBot has beyond that serves companies.

### Cited Findings

- **CopilotKit (code):** separate tables for agents, agent profiles, channels, thread mappings, tasks, work items, routines, routine runs, approvals, connections, memories and audit ([schema folder](https://github.com/CopilotKit/OpenBot/tree/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/db/schema)).
- `bot_tasks` has no status column on purpose. Status is worked out from the queue, approvals and questions (code, [tasks.ts](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/server/src/db/schema/tasks.ts#L16-L30)).
- **openbot-hub (docs):** one row per side thread, with its title and who set the title ([agents.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L1846-L1849)). A thread's own model choice is a separate row; with no row, it follows the agent ([agents.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L419-L426)).
- **DuskBot (code):** each job stores its root, parent, requester thread and assignee thread ([store.ts](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/server/runtime/store.ts#L113-L159)).

### Inferences

| Table             | Key fields                                                                   |
| ----------------- | ---------------------------------------------------------------------------- |
| `bots`            | owner, mode (cloud/local), host, role, default engine and model, folder      |
| `threads`         | bot, kind (main/task/routine), parent thread, title, worktree, archived time |
| `engine_sessions` | thread, engine account, resume ID, last message seen                         |
| `messages`        | thread, order, role, parts                                                   |
| `jobs`            | thread, parent job, state, result, attempts, lease                           |
| `job_events`      | job, order, event                                                            |
| `approvals`       | job, action digest, status, scope                                            |
| `routines`        | bot, cron, time zone, next run                                               |
| `connections`     | user, app, broker account ID, status                                         |
| `hosts`           | user, kind (container/laptop), last seen, engines found                      |

Here `jobs` owns the state, unlike `bot_tasks`; one place to look is simpler.

### Gaps

- openbot-hub's real table definitions were not read.

## Known weaknesses

### Takeaway

The main warnings are vendor dependence at CopilotKit, unlocked shared files at openbot-hub, and sheer size at OpenMausBot.

### Cited Findings

- **CopilotKit:** production on Kubernetes needs a paid Intelligence licence ([README](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/README.md#L115-L119)). Users have objected to the licence change ([issue 1854](https://github.com/CopilotKit/OpenBot/issues/1854)).
- **CopilotKit:** running helpers are lost on restart ([configuration.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/configuration.md#L1461-L1502)), and raw sockets bypass the outbound network filter ([architecture.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/architecture.md#L135)) (both docs).
- **openbot-hub:** parallel tasks can overwrite each other's files, since nothing locks them ([agents.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/architecture/agents.md#L2070-L2071)).
- **openbot-hub on Claude plans (its own reading, not legal advice):** even your own work on your own computer is "Not clear", because the product uses the Agent SDK and starts the Claude login itself ([provider-terms.md](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/docs/provider-terms.md#L65)).
- **CopilotKit on Claude plans:** says Anthropic does not allow a plan to power an Agent SDK agent for others, and its harness refuses the plan token when shared ([agent-frameworks.md](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/docs/agent-frameworks.md#L780-L783)).
- **OpenMausBot:** one server file alone, `server/index.ts`, has 14,307 lines ([code](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/server/index.ts)).

### Inferences

- For Ditto Local, run the user's own installed, unmodified `codex` and `claude`, and let them sign in outside Ditto. Do not add a "Connect Claude" button. This lowers the terms risk but does not remove it.

### Gaps

- CopilotKit's most-commented issues are mostly automated CI reports, so issues were not a useful weakness list. The other projects' issues were not reviewed.

## Licences: what can Ditto reuse?

### Takeaway

Ditto can copy code from OpenMausBot outside `enterprise/`, and from CopilotKit OpenBot up to commit 6d1919a3, if it keeps the notices. From DuskBot and openbot-hub, take ideas only.

### Cited Findings

| Project                         | Reuse in a commercial product                                                         | Source                                                                                                                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CopilotKit OpenBot, public repo | Yes, MIT; keep the notice                                                             | [LICENSE](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/LICENSE)                                                                                                         |
| CopilotKit server code          | Yes up to 6d1919a3, under that commit's MIT licence                                   | [LICENSE](https://github.com/CopilotKit/OpenBot/blob/6d1919a3b53a0730894258f197f3beb4e8db4f2f/LICENSE)                                                                                                         |
| CopilotKit Intelligence         | No; separate licence                                                                  | [README](https://github.com/CopilotKit/OpenBot/blob/445217228f8a9da0a76bf3800f571cc0513a599f/README.md#L113-L119)                                                                                              |
| OpenMausBot                     | Yes, Apache 2.0, **except `enterprise/`**; keep NOTICE; do not use its name or mascot | [LICENSING.md](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/LICENSING.md)                                                                                          |
| DuskBot                         | No; noncommercial                                                                     | [LICENSE](https://github.com/DuskBotAI/duskbot/blob/22d8c42936340d5cfbed8c0bb7cefa6f88be34fa/LICENSE)                                                                                                          |
| openbot-hub                     | No; noncommercial unless licensed                                                     | [LICENSE](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/LICENSE), [NOTICE](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/NOTICE) |
| meetopenbot                     | Yes through v0.5.3, MIT                                                               | [README](https://github.com/meetopenbot/openbot/blob/276c20ee2f171ddeb0622d349e59d71a77f086ad/README.md)                                                                                                       |

- OpenMausBot includes adapted T3 Code, which is MIT ([NOTICE](https://github.com/milind-soni/openmausbot/blob/fcd78fb994f720b1a3f3dcf729600c21ec87972b/NOTICE)).

### Inferences

- DuskBot and OpenMausBot share much of their runtime. If Ditto copies anything, copy it from the OpenMausBot repo and record the commit.
- This is an engineer's reading of the licence files, not legal advice.

### Gaps

- No separate licence text for CopilotKit's current prebuilt server image was found.
