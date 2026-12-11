# Workspace architecture

## The personal workspace today

The signed-in home at `/` opens the owner's workspace and shows Ditto, its permanent Chief of Staff, and the shared computer's status. Linked sign-in methods and other devices reach the same workspace through the Better Auth user ID. Opening the page leaves a stopped computer asleep. With a usable model connection, the owner talks with Ditto in one lifetime conversation: a fresh visit shows it from the newest exchanges, earlier pages load on scrolling up, and each turn carries the earlier exchanges to the model. Specialist creation comes later. [Workspace spec #17](https://github.com/metaloozee/ditto/issues/17)

- **First open.** D1 records a generated workspace ID under a unique account ID. The Workspace Durable Object uses that mapping to record its owner and create Ditto once. A retry after interruption reuses the mapping. The object owns membership and rebuilds the D1 bot list on open or explicit reconciliation. Listing bots reads D1 without waking the object.
- **Request routing.** The website Worker exports Workspace, Bot, Credentials, and ContainerProxy. Its gateway handles `POST /api/workspaces/open` and checks session and ownership on addressed workspace requests. It also checks the origin on WebSocket upgrades. Under `/api/workspaces/<workspaceId>/`, the Worker lists bots, requests reconciliation, serves files, and reports binding status. It forwards computer and host requests to the owner's Workspace object. [Gateway implementation](../apps/web/src/lib/workspace-gateway.server.ts)
- **Shared computer.** Explicit start passes the workspace ID and its approved sites to the Container: exact hosts, or every site once the owner allows it (ADR-0014). The list starts empty. A change reaches a running instance without a restart. The Workspace object sends it to the filter on a port that the image's fence closes to every process inside, so neither the browser user nor a bot can change the sites. Removing a site also closes open connections to it. The filter answers with what it now enforces, and the object judges that answer as it judges the start's isolation report. Until the answer is recorded, the private-session check returns `list-changed`. The check also requires a running instance with a verified policy and outbound fence. With every site allowed it passes and says so. The filter never contacts an unapproved host. It holds that host's tunnel and refuses each request in it, marking a top-level page load as a navigation and anything else, Chromium's own traffic included, as a subresource. When a bot turn opens a page, the Workspace object reads the refused hosts from the same fenced port and keeps one pending record per host per turn, which survives eviction and restarts. Explicit stop, five minutes of inactivity, or the configured lifetime deadline (one hour by default) destroys the instance. Workspace membership and approved hosts survive. [Workspace implementation](../apps/web/src/workspace.ts)
- **Model access.** Under `/api/models`, the Worker resolves the account from the session and reaches only that account's Credentials object, so no request names an account. Settings connects an owner's OpenCode API key with a model as one pair. OpenCode offers `deepseek-v4.1-flash`, `glm-5.3`, `glm-5.3-flash` and `gpt-6-luna`. The key check, probes and turns go to the endpoint Pi's catalogue serves each model on: chat completions, or Responses for `gpt-6-luna`. Credentials checks the key with OpenCode, stores it encrypted under the stage's `CREDENTIALS_ENCRYPTION_KEY` and bound to the account and provider, and answers only with the connection's state and the default pair. The first pair chosen becomes the default. A ChatGPT plan comes in once through `POST /api/models/chatgpt`: Sign in with ChatGPT can't run in a Worker, so `pnpm chatgpt:import` signs in on the owner's machine and sends the credential as that owner. Credentials refuses one without its client ID and the plan-usage scope, stores it sealed whole, and a second import replaces the first. Its turns go to `api.openai.com/v1/responses`, never the Codex backend, and the Bot gets only the access token. Connecting never touches sign-in methods. Disconnecting, after a confirmation, deletes the stored key and a default pair that named it, so later grants on that connection are refused before any upstream call; sign-in is untouched. [Model access gateway](../apps/web/src/lib/model-access-gateway.server.ts) · [Credentials implementation](../apps/web/src/credentials.ts)
- **ChatGPT plan gate and refresh.** The operator records the gate in the stage's environment, and a working call never opens it. A self-deployed stage (`DEPLOYMENT_MODE=self-deployed`) offers the plan once `OPEN_SOURCE_LICENSE` is set. Any other mode follows the hosted rule, which also needs `OPENAI_HOSTED_APPROVAL`. Without the gate, Settings shows "Not offered on this deployment.", the import answers not-offered, and grants and probes on a stored plan are refused before any call to OpenAI. The sign-in stays stored, so it returns when the gate opens. Only Credentials opens the sealed sign-in. It hands out the access token until three minutes before it expires. After that, the next grant or probe rotates it with OpenAI's refresh-token grant. A token OpenAI refuses with a 401 before it expires gets one rotation too. Callers wait on the single rotation in flight, and each one reads storage again first, so nobody can present a refresh token that a rotation already spent. The new pair is written durably before any caller gets it. While the rotation is with OpenAI, the plan shows Refreshing. When a rotation fails, the plan is marked like a failed turn: a limit or an outage is probed and retried, and a refused or malformed answer needs the owner to import again (Reconnect needed). On stage m67, a rotation more than a day after import succeeded on 2026-11-27, and a hosted stage served a Responses turn while the plan stayed gated ([decision record](feasibility/decision-record.md)).
- **Included model.** With `INCLUDED_MODEL=on`, the stage binds Workers AI and an AI Gateway that logs every request, and every account is offered the operator's model (ADR-0011). The owner must choose it as the default or a bot override before that bot can use it. The pin is DeepSeek V4.1 Flash, with no second choice. When Workers AI retires it (HTTP 410), no included model is offered, and turns that chose it are refused before any model call. The Bot holds no credential for it: Pi sends each request to the account's Credentials object, which names the account in the gateway metadata and sends the request through the `AI` binding. A failure on the included model never moves a turn to an owner's connection, and the reverse. A turn on it may call the Bot's tools, so far `current_time`, `open_page`, which loads a page on the running shared computer and reports any site the filter blocked, and `history_search`, which searches the bot's own conversation log; connection turns get none yet.
- **Bot turns.** `POST /api/workspaces/<workspaceId>/bots/<botId>/turns` passes the workspace gateway's ownership check, and then the Workspace object's membership must name the bot. The Bot object asks the account's Credentials object for a grant: the bot's own pair if the owner chose one in bot settings (`GET`/`PUT …/model`, stored in the Bot and checked against the account's connections), else the default pair, and the one credential that call needs. The pair is resolved once, at the turn's start, so a change reaches only the next turn; an override on a disconnected connection is refused, never moved to another. With no usable connection, the turn is refused before any upstream call. Pi 1.6.0 then streams the reply over SSE, and the Bot records the turn's pair, message, reply and outcome. It never stores the credential. `POST …/stop` aborts the upstream request. [Bot implementation](../apps/web/src/bot.ts) · [Bot routes](../apps/web/src/lib/bot-gateway.server.ts)
- **Interrupted turns.** When the provider answers a turn with a limit (a 429, or a stream that ends on one), the Bot keeps the turn as `unfinished` with its pair and the reply so far, which it saves as the reply streams. Credentials marks the connection Throttled, with the reset time only if the provider gave one, and refuses grants on it. Messages sent meanwhile wait in the Bot's queue (`202`). Credentials probes the provider with backoff from an alarm (one second, doubling to five minutes, never before the reset time). When a probe answers, it wakes each waiting bot, which resumes the turn on its original pair and then runs the queue in order. All of it is in storage, so it survives eviction. The page follows waiting work on the conversation socket below; `GET …/turns` still answers what waits. An outage or a refused key takes the same path. A 5xx, or no answer, marks the connection Unavailable, which is probed the same way, and `POST /api/models/<id>/check` probes once on demand. A 401 or 403 marks it Reconnect needed. That state is never probed, so the key is not sent again. Connecting a new key clears the trouble and wakes the waiting bots. No failure moves a turn to another connection. Only the owner does: Resume on its card (`POST …/turns/<turnId>/resume {pair}`) grants that pair, rewrites the turn's pair and resumes it there with its reply so far, then runs the queue. A repeat starts nothing. Other interrupted bots stay registered with their connection and recover on their own pair.
- **Files and bindings.** The Worker serves existing private R2 objects through the owner-checked route below. Bot and Credentials answer binding probes. Screen leases, cookie restore, and file publication belong to the later specs.
- **Working files.** The shared computer's disk goes with each instance, so the Workspace object keeps the working files, `/work` (each bot's folder) and the shell user's home, as one gzipped tar in R2 at `<workspaceId>/home/backup.tar.gz`. Each start unpacks it before any bot's command can run. While the computer runs, the object asks for the files every minute and uploads them only when their fingerprint (each file's name, size, mode, mtime and link target) changed, and it backs them up once more before every orderly or idle stop. An abrupt loss keeps what the last backup read, which the computer status reports as `files.savedAt`. An instance whose restore failed never uploads, so it can't replace the backup with less. Reading the files never counts as use, so backups never hold the computer. Both ends go through the command runner's fenced port, and the image packs and unpacks as the shell user, so a backup holds nothing a bot's command couldn't read. Unlike site sessions, the files need no private-session gate. The browser's own downloads aren't kept yet. Containers' disk snapshots would also need the `durable_object` scheduling policy, which `@cloudflare/containers` and alchemy can't set yet. [Computer spec #90](https://github.com/metaloozee/ditto/issues/90)
- **Site sets.** The Worker defines each site set once, with every exact host and the reason it is there, and serves them under `…/site-sets`. A workspace stores only the IDs of the sets its owner chose. The computer enforces the approved hosts plus the chosen sets' hosts as the Worker defines them. Choosing or removing a set reaches a running computer at once. Editing a set needs a Worker deploy, not an image rebuild, and reaches a running computer with its next site change or start; until then, private sessions report `list-changed`. Set hosts don't count toward the 200-host cap. No set is verified signed in yet. [Site sets](../apps/web/src/lib/site-sets.ts) · [How they were found](feasibility/site-sets.md)
- **Conversation.** Each Bot object runs its turns through Pi, hosted by the Agents SDK's Pi harness (`agents@0.34.0` on `@earendil-works/pi-durable` 1.6.0), with Pi's transcript in the object's SQLite. Beside it, an append-only Ditto log keeps each owner message and each final reply under a stable ID. Ditto still owns the queue, interruptions, grants and Stop: Pi never retries or queues on its own, and a request made while no turn runs is refused. Pi compacts only inside a turn, on that turn's grant: when the next request would pass what the turn's model leaves for an answer (its catalogued context window less 16,384 tokens), or the provider says the context is too long, it summarizes the older part of the model's context first, never splitting a tool call from its result. Each request after a compaction lists the exact references (links, task and issue IDs) the summarized part held (its newest 100; older ones remain findable with the history search tool), so they never depend on the summary's wording, and screenshots from earlier turns go to the model as a note. Both change only what the model is sent: Pi's entries and the Ditto log keep every original, so the owner still pages back to it. `GET …/bots/<botId>/history` pages the conversation from the log; the home page reads the newest page while it opens, so a read that fails is a failed open. The log has a trigram full-text index (FTS5 in the object's SQLite), so a task ID, a URL or a phrase matches as written, ignoring case. `GET …/bots/<botId>/search?q=` answers the owner's find bar from it, and the `history_search` tool answers the model the matching exchanges as first written, so what the model's context no longer holds is still found. Each Bot object searches only its own log. The model sees what the owner sees: the reply so far of a turn that was stopped, failed, or dropped as interrupted stays in its context, though Pi leaves such an attempt out, because the Bot writes it back as the model's reply before the next new turn. A turn an eviction cut off ends as failed with its reply so far when the object next opens; one cut off while carrying on an interrupted turn waits to carry on again. Each open page holds a conversation socket, `GET …/bots/<botId>/socket`, upgraded once the gateway has checked origin, session, ownership and membership. The Bot sends a joining page the newest page, the turns it names and what waits, then every turn change, reply piece (with its position) and queued message as it happens, whoever sent it. The page only listens: it sends, stops and resumes over HTTP, and a page that drops joins again and gets everything written meanwhile, with no second turn. `POST …/turns` still streams its own turn over SSE. Opening a Bot that stored turns before this carries them, the queue and the unfinished turn's reply so far forward. That upgrade is forward-only and runs once, when the object first opens with an empty log: records an earlier version writes after that, say after a rollback, are not carried forward.
- **Private memory.** Each Bot keeps its own core memory in SQL tables beside the log: at most 40 facts of 400 characters, each with its source (the turn whose owner message gave it, recorded by the Bot, never by the model), its scope (only that bot) and every version. The model saves a fact during the owner's turn with the `remember` tool, which only the included model is offered so far. When the owner corrects a fact in conversation, the same tool, given the words it replaces, adds the correction as that fact's newest version, and only on the owner's own message: the earlier words stay among its versions, and the original exchange stays in the log for `history_search`. Every fact in use reaches the model as the `memory` section of the system prompt, rendered before each request, so an owner's change applies from the bot's next request; on the ChatGPT plan, Pi sends a changed section as another `developer` item, which no recorded plan-usage run has carried. The owner reads and changes it under `…/bots/<botId>/memory`; Undo reverses only the latest change, and a forgotten fact is deleted once that can no longer be undone. Memory changes nothing in the log or Pi's transcript, so the original exchange stays as it was.
- **Memory files and unverified sources.** Beside its facts, each Bot keeps memory files: named notes of up to 8,000 characters (200 at most) in a SQL table with a trigram FTS5 index, which never reach the model on their own. The model writes one with `write_memory_file` (the same name replaces it) and finds facts and files with `memory_search`; the owner searches the same under `…/bots/<botId>/memory/search?q=`. Every fact and file keeps its source, which the Bot records: the owner's message, or a site, an email or another bot. A turn that opened a page with `open_page`, or that a search answered with something unverified, is marked by the first such source, and anything it saves from then on keeps that source and is unverified. An unverified fact stays out of the `memory` section until the owner confirms it (`POST …/memory/<factId>/confirm`, undoable). Search answers the model with each match's source and marks found text as notes, escaping it so a match can't pass for another. Nothing delivers email or another bot's words to a bot yet; the test stage keeps such files through a test hook. The mark lasts one turn, and so do the unverified notes a search answered and everything the model said and did after them in that turn: once the next turn starts, the conversation keeps a note in their place, which a compaction summary reads too, so the model has them again only by searching, which marks that turn. A history search that quotes a turn that was marked marks the running turn with the same source. A summary written while the notes were in front of the model outlives the turn, so every turn after it saves from that source.
- **Shared profile.** The Workspace object keeps the preferences every bot follows (ADR-0006) in its own SQLite, with the same bounds, versions and Undo as a bot's memory, and Ditto keeps it for the owner. A preference given to one bot stays in that bot's memory. When the owner asks for it to apply to every bot, the model calls `share_with_team` with the fact's words during the owner's turn; the Bot passes on only a fact it keeps from the owner's word, neither forgotten nor unverified, and only in a turn that has read nothing but the owner's own words, so words read on a page, in an email, in a memory file or from another bot can't promote themselves or ask for one of the owner's facts to be shared. The profile records the fact's original source, the bot that passed it on and the turn the owner asked in, and the fact leaves that bot's own memory. Every bot reads the profile once per turn, from the D1 projection's workspace, into the `shared-profile` section of its system prompt. The owner reads and corrects it under `/api/workspaces/<workspaceId>/profile`, which only the workspace's owner reaches; nothing there adds to it. The turn that shared keeps a note of it (`shared`) for its card. Undo on the card (`POST …/profile/<factId>/unshare`) has the Workspace hand the fact back to the bot that passed it on, which keeps it with its original source and every version and notes it on that turn, before the profile drops it; Share again (`POST …/bots/<botId>/memory/<factId>/share`) is the owner's own word, so it passes the fact on as the tool would. A reply shows that it followed a shared preference only when the model said so through `used_shared_preference` during the turn, naming one the turn was given; the Bot keeps it on the turn (`followed`), and nothing the reply says counts.
- **Idle tidy-up.** The owner chooses, once for the account, whether idle bots may tidy their memory (`PUT /api/models/idle {on}`); it is off by default, and the Credentials object keeps the choice and the latest tidy-up. Each turn's end makes the bot's tidy-up due an hour later, as a Lifecycle job on the Bot's alarm that holds the account to ask. When it falls due and the bot has facts in use and no turn running or waiting, the Bot asks Credentials for an idle grant on its own pair. While the choice is off, Credentials refuses it, so an idle bot calls no model, after an eviction too. With it on, the Bot sends one request, outside the conversation and with no tools, listing the facts in use; the model answers in JSON which facts to merge into one sentence and which to drop. A merge keeps its oldest fact, with that fact's source, scope and versions, and adds the merged wording as a `tidied` version; the other facts it merged, and the dropped ones, stay stored but out of use. An answer that isn't a whole, valid plan, or one about facts the owner changed meanwhile, changes nothing. A tidy-up ends the owner's Undo like any later change, and an owner's turn that starts meanwhile stops it.

The disposable deployment recorded on November 25, 2026 verified all six bindings, different destination policies for two workspaces, and owner-only access to a seeded R2 file. Local tests exercise isolation failures. The deployed run supplies the evidence for the outbound fence. [Deployment results](https://github.com/metaloozee/ditto/issues/47) · [Reproduction procedure](feasibility/two-workspace-fence.md)

## Target architecture for delegated work

An owner asks Ditto, the workspace’s Chief of Staff, for a file. A specialist can use the shared computer to produce it. The owner can take over a screen for a private login, hand it back, and later open the verified file even after the computer stops. Specs #18–#23 describe the remaining work on top of the personal workspace. The [feasibility study](feasibility/decision-record.md) records which model and computer capabilities have run on Cloudflare.

| Module                                                         | Interface and durable responsibility                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authenticated Worker                                           | Resolve the Ditto account from its session and check ownership before forwarding a request, opening a WebSocket, or serving a file. The server derives resource identities. D1 holds account and workspace lookups and a rebuildable bot-list projection.                                                                           |
| Workspace Durable Object, one per workspace                    | Provision the permanent Chief of Staff once. Own membership, shared profile, tasks, timeline, approvals, and outbox. Record each task transition with its outgoing delivery and use stable operation IDs on retry. The same object owns the Container, screen leases, and encrypted workspace login cookies.                        |
| Bot Durable Object, one per bot                                | Own the bot’s conversation and private memory. Run Pi on Workers Paid. Pin each turn to its selected model and connection. A bot can converse while the computer sleeps. The specialist proposes a result, the Chief of Staff checks it, and the Workspace records completion.                                                      |
| Credentials Durable Object, one per account                    | Store model connections and serialize refresh across bots. An owner can supply an OpenCode key or an eligible ChatGPT plan. The operator can also offer Workers AI. Route included-model requests through Credentials for account attribution. A settings change alone cannot move interrupted work to a different paid connection. |
| Shared computer, one Cloudflare Container per active workspace | Start on demand. Give each active bot a leased screen and Chromium profile on the shared disk. Route screen traffic through the Workspace object. Its filter enforces the site policy the owner confirmed. Check the filter before exposing private logins.                                                                         |
| R2                                                             | Keep published deliverables, screenshots, and home backups outside the disposable instance disk. A deliverable becomes available after a successful upload and remains accessible to its owner after shutdown or specialist deletion.                                                                                               |

Workspace provisioning, model access, and bot turns have separate lifetimes. Reopening a workspace from another device resolves the same Chief of Staff. It need not start the computer or a model turn. Hosted ChatGPT plan onboarding still requires OpenAI approval. [Workspace spec](https://github.com/metaloozee/ditto/issues/17) · [Model access spec](https://github.com/metaloozee/ditto/issues/18) · [Bot spec](https://github.com/metaloozee/ditto/issues/19)

A site request pauses the bot's turn when the filter reports a blocked navigation, and the conversation shows its card where the bot asked. `open_page` loads the whole page the bot asked for, path and query included, over https, through the filter from the control port rather than in the computer's Chrome, and says so: it reports whether the site answered, never that the page is open. A URL that names a port is refused, since the filter matches hosts only. The filter takes each source on its own port: a bot's page load on 8090, the main Chrome on 8080 and Chrome on extra display N on 8100+N (at most 8), so each refusal it reports says where it came from, and a task keeps only what its own page load was refused, never what someone browsing a screen meanwhile was. The owner can allow the blocked host, a site set, a list the bot's model read from their words and they confirmed, or all sites, or answer Not now. Allowing all sites keeps saved logins available and lets a page act through those logins. The request is the Workspace's: each answer goes through `POST …/site-requests/<turn>/<host>`, changes the approved sites on a running computer, and is undone by `…/undo`, which takes back only what that answer added. The Workspace tells the Bot from an outbox kept in the same write as the answer, so a Bot it can't reach is told again later. The Bot sends the request to every open page and keeps the answer as a durable job, which carries the turn on once the Bot is free, after an eviction too: after an allow it loads the page again, and after Not now the model says whether it goes on without the site. Only a turn still paused carries on, so answering again after Undo on a finished task changes the sites but never runs it again; one whose pair has no model any more ends with its reply so far. Choosing a set or a list while every site is allowed brings the restriction back, and its Undo allows every site again. Signed-in verification of the site sets remains open. [ADR-0014](adr/0014-ask-the-owner-before-the-shared-computer-reaches-a-site.md) · [Live updates](https://github.com/metaloozee/ditto/issues/48) · [Blocked hosts](https://github.com/metaloozee/ditto/issues/49) · [Site sets](https://github.com/metaloozee/ditto/issues/50) · [Conversation card](https://github.com/metaloozee/ditto/issues/51)

## Where does each file live in R2?

One private bucket, bound to the app Worker as `FILES`, holds every workspace's files. It has no `r2.dev` URL, custom domain, or CORS rule. Every key starts with the workspace ID, so the key and the D1 ownership check alone decide who may read an object. Build keys with `fileKey(workspaceId, kind, name)` in `apps/web/src/lib/workspace-files.ts`. The scheme is stable: changing it strands every object already written.

| Kind           | Key                                | Writer                                                    |
| -------------- | ---------------------------------- | --------------------------------------------------------- |
| Published file | `<workspaceId>/published/<name>`   | A bot's `publish_file` (#91), as `<publicationId>/<file>` |
| Screenshot     | `<workspaceId>/screenshots/<name>` | Computer #20                                              |
| Home backup    | `<workspaceId>/home/<name>`        | Computer #20                                              |

A bot publishes a file from its folder on the computer, read as the shell user. The Workspace object answers the owner's link only after R2 confirms the upload, and a failed upload answers no link. Each publication gets a new `<publicationId>`, so publishing again never changes a link already given.

`<name>` is one or more `/`-separated segments. The writer chooses its layout, such as `<taskId>/<file>` or `<botId>/<sequence>.png`, and never takes it unchecked from a bot or client. `fileKey` refuses an empty, `.` or `..` segment, a backslash, and a control character. The workspace ID always comes from the server, never from the request.

The owner reads a file at `GET /api/workspaces/<workspaceId>/files/<kind>/<name>`, with each segment percent-encoded. The Worker admits the request through the workspace gateway and derives the key from the admitted workspace ID. A segment that decodes to a separator is refused. Another account's file, an unknown workspace, an unsafe path, and a missing object all answer the same 404. A missing or expired session answers 401. The response carries the stored content type and `Content-Security-Policy: sandbox`, so a published page never runs as the app.

## Planned delegation from assignment to verification

Each box describes what the owner or specialist is waiting for. A lost computer returns the **same assignment** to the specialist. If an external action may already have happened, the specialist checks independent evidence and asks the owner before repeating an action whose outcome is unknown. A missing requirement goes back to the same specialist. Cancellation stops unfinished work throughout the task tree and preserves files already published. [Delegation spec](https://github.com/metaloozee/ditto/issues/21)

```mermaid
stateDiagram-v2
  s0: Workspace ready
  s1: Specialist assigned
  s2: Task cancelled
  s3: Specialist working
  s4: Ditto checking result
  s5: Pausing screen access
  s6: Owner in control
  s7: Bot inspecting screen
  s8: Waiting for owner
  s9: Verified file delivered
  [*] --> s0
  s0 --> s1: owner requests a file
  s1 --> s2: owner cancels
  s1 --> s3: specialist acquires screen
  s3 --> s1: computer lost#59; resume assignment
  s3 --> s2: owner cancels
  s3 --> s4: specialist proposes result
  s3 --> s5: owner requests take-over
  s4 --> s1: requirement missing
  s4 --> s2: owner cancels
  s5 --> s2: owner cancels
  s5 --> s6: screen observers and input stopped
  s6 --> s2: owner cancels
  s6 --> s7: owner hands back
  s6 --> s8: controlling tab disconnects
  s4 --> s9: published file meets request
  s7 --> s2: owner cancels
  s7 --> s3: bot reads current screen
  s8 --> s2: owner cancels
  s8 --> s6: owner reclaims screen
```

**What changes hands during take-over?** The Workspace object invalidates the old screen lease and pauses every bot process that could read or operate that screen, including shell processes started by another bot. Once the screen is private, the owner can enter credentials. A dropped tab loses input rights. The workspace remembers that it is waiting, even across a restart. Only explicit hand-back lets the bot inspect the screen and choose a fresh action. Watching a live view leaves control with its current holder. [Computer spec](https://github.com/metaloozee/ditto/issues/20)

**What does the Desk authorize?** The Desk and conversation display the same durable request. Approval authorizes one execution of the exact action the owner reviewed. A change to the action requires fresh approval. Taking over a screen, approving a send, and handing the screen back are three separate decisions. [Desk spec](https://github.com/metaloozee/ditto/issues/22)

**What survives the computer?** The Workspace retains the task, lease state, and encrypted login cookies. Working files come back from the last R2 backup, at most a minute behind while the computer runs, and whole after an orderly or idle stop. A site can still require a new sign-in after cookie restore. After specialist deletion, a restore must respect the deletion even if that leaves the computer stopped. The supported concurrent screen count still requires an active-task benchmark. [Retention and concurrency spec](https://github.com/metaloozee/ditto/issues/23)

## What the chart checks

TLC explored 18 distinct states and 41 steps for one specialist, one screen, and one requested file. In the model, a screen in take-over, reserved after disconnect, or awaiting inspection keeps the task waiting. A working specialist holds bot control. A completed task has a published file and a successful check. TLC found no invariant violation or deadlock. A finished task may remain finished indefinitely.

The chart folds uploads and terminal self-loops into their existing boxes. It models successful verification as a single decision and screen isolation as a prerequisite to granting control. Actual process isolation, reviewer accuracy, durable writes, provider failures, multi-bot races, and eventual completion require separate tests. An owner can leave a task waiting indefinitely.

<details>
<summary>Reproduce the model check</summary>

Save the three blocks below under the indicated names in a scratch directory. From there, run the [statechart skill](https://github.com/cursor/plugins/tree/005d8f6/pstack/skills/statechart) with a fresh output directory. The runner writes Mermaid to `chart.mmd` and the check results to `report.md`.

```sh
"$STATECHART_SKILL/scripts/statechart" Delegation.tla --config Delegation.cfg --view view.mjs --out checked-again
```

`Delegation.tla`

```tla
---- MODULE Delegation ----
VARIABLES phase, screen, published, verified
vars == <<phase, screen, published, verified>>
Init == /\ phase = "Ready" /\ screen = "off"
        /\ published = FALSE /\ verified = FALSE
Assign == /\ phase = "Ready" /\ phase' = "Assigned"
          /\ UNCHANGED <<screen, published, verified>>
Start == /\ phase = "Assigned" /\ phase' = "Working" /\ screen' = "bot"
         /\ UNCHANGED <<published, verified>>
RequestControl == /\ phase = "Working" /\ phase' = "Waiting"
                  /\ screen' = "draining" /\ UNCHANGED <<published, verified>>
GrantControl == /\ screen = "draining" /\ screen' = "owner"
                /\ UNCHANGED <<phase, published, verified>>
Disconnect == /\ screen = "owner" /\ screen' = "reserved"
              /\ UNCHANGED <<phase, published, verified>>
Reclaim == /\ screen = "reserved" /\ screen' = "owner"
           /\ UNCHANGED <<phase, published, verified>>
HandBack == /\ screen = "owner" /\ screen' = "inspect"
            /\ UNCHANGED <<phase, published, verified>>
Inspect == /\ screen = "inspect" /\ screen' = "bot" /\ phase' = "Working"
           /\ UNCHANGED <<published, verified>>
LoseComputer == /\ phase = "Working" /\ phase' = "Assigned" /\ screen' = "off"
                /\ UNCHANGED <<published, verified>>
Publish == /\ phase = "Working" /\ published' = TRUE
           /\ UNCHANGED <<phase, screen, verified>>
Propose == /\ phase = "Working" /\ phase' = "Checking" /\ screen' = "off"
           /\ UNCHANGED <<published, verified>>
ReturnWork == /\ phase = "Checking" /\ phase' = "Assigned"
              /\ UNCHANGED <<screen, published, verified>>
Accept == /\ phase = "Checking" /\ published /\ verified' = TRUE
          /\ phase' = "Complete" /\ UNCHANGED <<screen, published>>
Cancel == /\ phase \in {"Assigned","Working","Waiting","Checking"}
          /\ phase' = "Cancelled" /\ screen' = "off"
          /\ UNCHANGED <<published, verified>>
Done == /\ phase \in {"Complete","Cancelled"} /\ UNCHANGED vars
Next == Assign \/ Start \/ RequestControl \/ GrantControl \/ Disconnect
        \/ Reclaim \/ HandBack \/ Inspect \/ LoseComputer \/ Publish
        \/ Propose \/ ReturnWork \/ Accept \/ Cancel \/ Done
ExclusiveInput == screen \in {"owner","reserved","draining","inspect"} => phase = "Waiting"
BotNeedsScreen == phase = "Working" => screen = "bot"
VerifiedFile == phase = "Complete" => published /\ verified
====
```

`Delegation.cfg`

```text
INIT Init
NEXT Next
INVARIANT ExclusiveInput BotNeedsScreen VerifiedFile
```

`view.mjs`

```js
const phases = {
  Ready: "Workspace ready",
  Assigned: "Specialist assigned",
  Working: "Specialist working",
  Checking: "Ditto checking result",
  Complete: "Verified file delivered",
  Cancelled: "Task cancelled",
};
const screens = {
  draining: "Pausing screen access",
  owner: "Owner in control",
  reserved: "Waiting for owner",
  inspect: "Bot inspecting screen",
};
export const state = (v) => phases[v.phase] ?? screens[v.screen];
export const step = (a) =>
  ({
    Assign: "owner requests a file",
    Start: "specialist acquires screen",
    RequestControl: "owner requests take-over",
    GrantControl: "screen observers and input stopped",
    Disconnect: "controlling tab disconnects",
    Reclaim: "owner reclaims screen",
    HandBack: "owner hands back",
    Inspect: "bot reads current screen",
    LoseComputer: "computer lost; resume assignment",
    Propose: "specialist proposes result",
    ReturnWork: "requirement missing",
    Accept: "published file meets request",
    Cancel: "owner cancels",
    Publish: "file uploaded",
    Done: "finished",
  })[a];
```

</details>
