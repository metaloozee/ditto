# Claude Duet, OpenAI dots and Meta Muse as always-on bots with their own computer

Facts are current as of 2026-12-27. Every item carries one label:

- **OFFICIAL**: a vendor's own page. It is what the vendor claims, not an independent check.
- **REPORTED**: a third party. "(snippet)" means only a search excerpt was read, not the article.
- **INFERRED**: our reasoning. These sit under "Inferences".

## How does Claude Duet organise sessions, threads, history and memory?

### Takeaway

Duet shows the user one continuing main thread, plus topic channels and a separate task list where each task has its own page. Anthropic has not published how this runs internally: nothing found on compaction, or on how a task maps to a session.

### Cited Findings

- OFFICIAL: Duet has "one ongoing thread, so a quick reply and a weeklong project both start in the same place" ([Duet intro, 2026-10-21, updated 12-10](https://claude.com/resources/articles/claude-duet)).
- OFFICIAL: The main thread stays in one place. Users can open separate channels for topics, and the channels share the same memory ([Help, updated 2026-12-22](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL: Tasks is a shared to-do list with active and saved tasks and history; tasks needing input are highlighted. Accepting a task starts it at once. Duet posts in the main thread when a task finishes or needs a decision ([Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL: Each task has its own page, and the user can steer it while it runs ([Safety post, 2026-10-23, updated 12-10](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).
- OFFICIAL: At general availability Anthropic drew the line this way: channels are where you talk about the work, Tasks is the shared to-do list ([GA post, 2026-12-10](https://claude.com/resources/articles/claude-duet-waitlist-lifted)).
- OFFICIAL: Duet can search past Duet and Claude chats, and shares the Claude account's memory, skills, plugins and artifacts ([Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL: The Compliance API returns Duet sessions through its _remote session_ endpoints, in beta, with `product_surface` set to `claude_duet`. Transcripts omit memory, internal tools and "Claude's earlier turns in a session that was moved from another product". A session can gain messages without its `updated_at` changing ([Compliance docs, read 2026-12-27](https://platform.claude.com/docs/en/manage-claude/compliance-sessions)).
- REPORTED: Channels can be grouped, each with its own standing instructions, and an "Everything" channel lets Duet sort threads into channels ([aimaker, about 2026-11-06](https://aimaker.substack.com/p/claude-duet-review-and-use-cases)).
- REPORTED: Individual threads were started per email or deck and took 10 minutes or more, with quiet follow-up ([ChatPRD, 2026-10-26](https://www.chatprd.ai/how-i-ai/claude-duet-review)).

### Inferences

- INFERRED: Duet shares some session plumbing with Anthropic's other cloud agents, because one compliance endpoint family covers them. This does not show that they share a runtime.
- INFERRED: The durable user-facing objects are main thread, channel, task and finished item. "Session" is not something the user manages.

### Gaps

- Not published: compaction or context management, whether each channel or task is its own model session, any concurrency cap, any nesting of subtasks.

## What computer does Claude Duet have?

### Takeaway

Duet works on cloud computers that keep running when the user's devices are off. Its browser runs in a separate, dedicated virtual machine that accepts only fixed commands.

### Cited Findings

- OFFICIAL: Duet works in the cloud, so it continues when the laptop is closed or the phone is off ([Duet intro](https://claude.com/resources/articles/claude-duet)).
- OFFICIAL: The browser runs in its own dedicated VM, separate from the model and from "the cloud computers the agent works on" ([Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).
- OFFICIAL: Only fixed commands (open, click, type) drive the browser. Page text, screenshots and downloads come back. Agent commands cannot read cookies ([Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).
- OFFICIAL: The user can watch the browser, take over and hand back. Claude sees nothing while the user has control, but sees the page after hand-back ([Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).
- OFFICIAL: Cookies persist. Sign-ins can last longer in Duet than the 7 days that applies to Claude chats and Cowork ([Saved logins help, updated 2026-12-21](https://support.claude.com/en/articles/19073289-save-logins-so-claude-can-sign-in-for-you)).
- OFFICIAL: The browser identifies itself with a distinct User-Agent and published IP addresses, and some sites have opted out ([Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).

### Inferences

- INFERRED: The plural "cloud computers" suggests work machines may be per task or replaceable while the browser profile persists. Anthropic does not say so.

### Gaps

- Not published: whether the computer is per user or per task, its lifetime, CPU, memory, disk, operating system, or how much shell access the user gets.

## How is Claude Duet proactive?

### Takeaway

Duet checks connected accounts every few hours rather than continuously, and sends a morning brief, suggested tasks and user-defined routines. Background work has separate limit rules and off switches because it is expensive.

### Cited Findings

- OFFICIAL: Duet checks "every few hours, because checking nonstop would use up your plan's limits much faster". It may therefore miss urgent items. The user can say what to check and how often ([Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL: Reminders and routines are set up in natural language ([Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL: The brief and check-ins count toward the weekly limit but not the five-hour limit. They pause when the limit is reached. Other work, including routines, then continues only with usage credits turned on ([Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL: There are separate toggles for the brief and check-ins, a stop for each routine, and "Pause all scheduled tasks" ([Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL: Since GA, Duet reasons more before a brief or check-in and waits for a pause in the conversation before notifying ([GA post](https://claude.com/resources/articles/claude-duet-waitlist-lifted)).
- REPORTED: One Ultra user attributed 8 of 15 points of weekly usage to Duet. Another burned through a limit reset in the first week with hourly check-ins ([aimaker](https://aimaker.substack.com/p/claude-duet-review-and-use-cases)).
- REPORTED: Suggested to-dos appear as cards the user swipes to accept or dismiss. The reviewer found real value in cross-referencing email, Slack and Docs, but also misplaced urgency: Duet treated a soft deadline as hard ([The Verge, 2026-11-13](https://www.theverge.com/ai-artificial-intelligence/1032518/claude-duet-ai-agent-hands-on)).

### Inferences

- INFERRED: Polling every few hours is a cost decision, not a technical limit. Event triggers could cover urgent items more cheaply.

### Gaps

- No official source found for event-triggered wake-ups in Duet, or for the exact check interval.

## How do Claude Duet's connectors, plugins and credentials work?

### Takeaway

Duet reuses the connectors already attached to the user's Claude account and falls back to the cloud browser. Connector tokens never enter the machine where the agent works; a proxy outside it swaps a placeholder for the real token per request.

### Cited Findings

- OFFICIAL: Connectors are connected once in Claude and carry over. Turning one off affects both. Disconnecting deletes Claude's copy of the token, but what Duet already learned stays ([Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL: Tokens "never enter the machine where the agent works. A placeholder for the credential sits there instead and a proxy outside that machine puts in the real value only as a request is made" ([Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).
- OFFICIAL: Anthropic says this credential handling follows the design used for Claude Managed Agents ([Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).
- OFFICIAL: The marketplace grew from 6,000+ connectors and plugins in October to 15,000+ by December 10 ([intro](https://claude.com/resources/articles/claude-duet), [GA post](https://claude.com/resources/articles/claude-duet-waitlist-lifted)).
- OFFICIAL: Website passwords go through a separate form, encrypted with a single-use key that exists only on the cloud browser machine. 1Password is supported ([Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).
- OFFICIAL: Saved logins are a US beta. The default is "Ask every time", with an "Always allow" option. Passwords work only on the exact site and expire after 90 days ([Saved logins help](https://support.claude.com/en/articles/19073289-save-logins-so-claude-can-sign-in-for-you), [changelog, 2026-12-18](https://claude.com/changelog/saved-logins-for-browser-tasks)).
- REPORTED, in conflict: one reviewer's custom MCP connector worked in Duet ([aimaker](https://aimaker.substack.com/p/claude-duet-review-and-use-cases)). Another said Duet's _scheduled_ runs could not reach custom connectors ([Every, 2026-10-21](https://every.to/vibe-check/vibe-check-duet-anthropic-s-always-on-agent)). Both may be true, since one describes interactive use; both predate GA.

### Inferences

- INFERRED: Connecting at account level rather than per bot is simplest for the user. With several bots per user, it needs a per-bot allow list on top.

### Gaps

- Whether scheduled runs can use custom connectors since GA was not confirmed.

## How do Claude Duet's approvals work?

### Takeaway

Approvals are cards shown outside the conversation, backed by a separate classifier the agent cannot influence. Some actions can be pre-approved, some always ask, and a few are banned outright.

### Cited Findings

- OFFICIAL: The card shows the action, destination, content, every recipient and a recommendation. The choices include "Allow once", and standing rules can be set in chat or in Settings > Rules ([Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet), [Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).
- OFFICIAL: "The approval card and the separate check sit outside the model, so nothing the agent reads can answer the card" ([Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).
- OFFICIAL: The tiers ([Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)):

| Tier                            | Examples                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| No question                     | Email draft, calendar event with no guests                                          |
| Ask, can become a standing rule | Most outward actions                                                                |
| Always ask                      | Paying or sending money, deleting an order, creating an account                     |
| Banned even with approval       | Trading securities, moving money between accounts, accessing someone else's account |

- OFFICIAL: A classifier derived from Claude Code's auto mode checks that an action matches the user's intent. A second classifier screens outgoing messages for sensitive information, either "Never share" or "Needs consent" ([Safety post](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)).
- OFFICIAL: If an approval is not available, Duet finishes the other parts and raises the approval again later ([Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL: At GA Duet asked for permission about a third less often than before ([GA post](https://claude.com/resources/articles/claude-duet-waitlist-lifted)).

### Inferences

- INFERRED: "Skip the blocked part and carry on" matters for unattended work. A design that stops the whole session at each approval would stall overnight.

### Gaps

- No published error rates for Duet's own classifier. The auto mode figure under "vendor infrastructure" is for Claude Code.

## How does Claude Duet handle coding work?

### Takeaway

Duet does not present itself as the coding agent. It supervises separate Claude Code sessions, in the cloud or on the user's computer, a link that was missing at launch.

### Cited Findings

- OFFICIAL: Duet can start a Claude Code session or post an update in a project. For a session on the user's computer it may ask to limit the chat to trusted devices ([Help, updated 2026-12-22](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL, in conflict: the help article says Duet is designed to ask before messaging a session unless always allowed. The GA post says it "can message your Claude Code sessions and projects without a permission card each time, and Auto mode checks each one" ([Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet), [GA post](https://claude.com/resources/articles/claude-duet-waitlist-lifted)). The help article is newer.
- REPORTED: At launch Duet could see Claude sessions on the user's computers but not direct them ([Every, 2026-10-21](https://every.to/vibe-check/vibe-check-duet-anthropic-s-always-on-agent)).
- REPORTED: On 2026-11-06 a Duet co-creator announced that it could check running sessions, approve changes and send updates, "with sessions on your computer or in the cloud" ([post](https://x.com/davidsuttonca/status/2118785613436698719), quoted by [aimaker](https://aimaker.substack.com/p/claude-duet-review-and-use-cases)).

### Inferences

- INFERRED: This is the closest vendor precedent for Ditto's bot-plus-coding-threads idea: a long-lived assistant that starts, watches and messages separate coding sessions, each with its own transcript.

### Gaps

- Not published: how many coding sessions Duet can run, or what it receives back from them (full transcript or summary).

## Can Claude Duet use the user's own computer?

### Takeaway

Yes, but only through an opt-in Mac app beta. It offers app control and read-only folders, not a documented general shell.

### Cited Findings

- OFFICIAL: The app needs Apple silicon and macOS 26.5 or later. Computer use is a beta, off by default ([Mac help, updated 2026-12-19](https://support.claude.com/en/articles/18942477-install-and-use-claude-duet-for-mac)).
- OFFICIAL: The user approves each app, not each step. Selected folders are read-only, and system and source-code folders are excluded. Files are processed on Anthropic's servers ([Mac help](https://support.claude.com/en/articles/18942477-install-and-use-claude-duet-for-mac)).
- OFFICIAL: "Use this Mac from your other devices" supports one Mac at a time. The Mac must be awake with Duet open, and unlocked for app control. The user re-confirms on the Mac every 18 hours ([Mac help](https://support.claude.com/en/articles/18942477-install-and-use-claude-duet-for-mac)).
- OFFICIAL: A phone chat that controls the Mac becomes limited to trusted devices, which cannot be undone; devices re-verify every 18 hours ([Mac help](https://support.claude.com/en/articles/18942477-install-and-use-claude-duet-for-mac)).
- OFFICIAL: With permission, Duet can switch to the user's own Chrome and use signed-in sites ([Product page](https://claude.com/product/claude-duet)).

### Inferences

- INFERRED: Local shell work appears to be left to Claude Code sessions, which Duet can message.

### Gaps

- No Windows or Linux desktop app was found in the pages read.

## What are Claude Duet's models, price, availability and criticisms?

### Takeaway

Duet went from US waitlist preview (2026-10-21) to general availability (2026-12-10) and is included in paid Claude plans. Reviewers praise its judgement and organisation, and criticise slowness, quiet failures, nagging and plan usage.

### Cited Findings

- OFFICIAL: Included at no extra cost with Pro, Max, Ultra and Team. Enterprise is a private beta. Available in 153 countries, but not on Free, nor in the EEA, UK or Switzerland ([GA post](https://claude.com/resources/articles/claude-duet-waitlist-lifted), [Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- OFFICIAL: It is its own app on iOS, Android, Mac and web ([Product page](https://claude.com/product/claude-duet)).
- OFFICIAL: Opus 5.5 was the default model at GA ([GA post](https://claude.com/resources/articles/claude-duet-waitlist-lifted)). Since 2026-12-21 users can choose model and effort for chats and tasks they start, while briefs, check-ins and scheduled tasks use Duet's defaults ([changelog](https://claude.com/changelog/choose-claude-duet-model-on-more-plans), [Help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)).
- REPORTED: "The first personal agent I'd call a pro tool", for its channels, running task list and in-app editing. The same review found email drafts worse than dots' ([Every, 2026-10-21; the full review is paywalled](https://every.to/vibe-check/vibe-check-duet-anthropic-s-always-on-agent)).
- REPORTED: Slow, with quiet follow-up; local skills did not carry over; no multi-user use ([ChatPRD, 2026-10-26](https://www.chatprd.ai/how-i-ai/claude-duet-review)).
- REPORTED: Tasks handed back unfinished, stale information, heavy plan usage ([aimaker](https://aimaker.substack.com/p/claude-duet-review-and-use-cases)).
- REPORTED: The cloud browser was blocked by "are you human" checks, and reminders nagged ([usefulai review, 2026-11-08](https://usefulai.com/tools/claude-duet/reviews)).
- REPORTED: "A little neurotic and surprisingly helpful" ([The Verge, 2026-11-13](https://www.theverge.com/ai-artificial-intelligence/1032518/claude-duet-ai-agent-hands-on)).

### Inferences

- INFERRED: Most criticisms predate GA. Browser visibility, Mac control and Claude Code links have since shipped, so they should not be cited as current gaps.

### Gaps

- No independent review of the post-GA product was read in full.

## How do OpenAI dots work?

### Takeaway

A dot is a persistent assistant with its own cloud computer. It delegates to background agents and to separate threads the user can open, and can also use the user's computers. Of the three products it documents parent-to-child delegation most clearly.

### Cited Findings

**Sessions and delegation**

- OFFICIAL: One personal dot per user today, with more dots and teams of dots planned. The same dot is reachable in ChatGPT, Slack, Teams, calls and text ([intro, 2026-09-29, updated since](https://openai.com/index/introducing-dots/), [docs](https://learn.chatgpt.com/docs/dots)).
- OFFICIAL: It runs background agents in parallel, and also creates separate visible cloud threads or Codex tasks that the user can open and steer. A new task has its own conversation and receives only the instructions and context for that work ([Tasks and memory](https://learn.chatgpt.com/docs/dots/tasks-and-memory)).
- OFFICIAL: A task stays on the computer where it started. Pausing the dot stops its main task only, not delegated tasks or schedules ([Tasks and memory](https://learn.chatgpt.com/docs/dots/tasks-and-memory), [Controls](https://learn.chatgpt.com/docs/dots/controls)).
- OFFICIAL: Memory combines the conversation, ChatGPT memory and the dot's private notes. The private notes can be deleted only by deleting the dot ([Tasks and memory](https://learn.chatgpt.com/docs/dots/tasks-and-memory)).

**Computer and local access**

- OFFICIAL: Each dot has its own cloud computer that keeps files, software and browser sessions between uses. The user can take over and return control ([Computers and apps](https://learn.chatgpt.com/docs/dots/computers-and-apps)).
- OFFICIAL: Code runs in environments separate from the systems that coordinate work and enforce safeguards ([Safety post, 2026-09-29](https://openai.com/index/how-we-build-safety-security-and-privacy-into-dots/)).
- OFFICIAL: Local access is opt-in through the ChatGPT desktop app, off by default. It can use local files, code, apps, skills and the local browser. Several computers can be connected, one per thread, and each must be online with the app open ([Computers and apps](https://learn.chatgpt.com/docs/dots/computers-and-apps)).
- OFFICIAL: "A task can be managed in the cloud while using files and tools on your connected computer" ([Computers and apps](https://learn.chatgpt.com/docs/dots/computers-and-apps)).

**Proactivity and approvals**

- OFFICIAL: The dot decides when to pause and wake, runs schedules and can monitor events such as a Slack channel. Unprompted "proactive research" is limited in code to read-only tools: it writes private notes but cannot message, change things or control a browser ([Safety post](https://openai.com/index/how-we-build-safety-security-and-privacy-into-dots/), [docs](https://learn.chatgpt.com/docs/dots)).
- OFFICIAL: Auto-review runs outside the dot's environment, checks each action against instructions and rules, and returns a reason when it blocks ([Safety post](https://openai.com/index/how-we-build-safety-security-and-privacy-into-dots/)).
- OFFICIAL: Rules have four levels: act without asking, act when you say so, ask before, hand off to the user. Permanent deletion always needs confirmation; password changes and money transfers are handed off ([Controls](https://learn.chatgpt.com/docs/dots/controls)).
- OFFICIAL: The model is paused while the user fills in a secure login form ([Safety post](https://openai.com/index/how-we-build-safety-security-and-privacy-into-dots/)).

**Availability and quality**

- OFFICIAL: On 2026-12-02 OpenAI announced dots for Plus worldwide, plus the EEA, UK and Switzerland, with Enterprise on by default. An Activity view shows work in progress across channels ([OpenAI, 2026-12-02](https://openai.com/index/bringing-dots-to-more-people-in-chatgpt/)).
- OFFICIAL: Chatting with a dot does not count toward ChatGPT limits on Pro and Business Premium; delegated Work and Codex tasks do. Plus has a daily work limit ([Help, updated about 2026-12-24](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot)).
- OFFICIAL, in conflict: plugin counts are 10,000+ in the December 2 post but 4,000+ apps in the introduction. The introduction may simply be older, or count differently ([OpenAI, 2026-12-02](https://openai.com/index/bringing-dots-to-more-people-in-chatgpt/), [intro](https://openai.com/index/introducing-dots/)).
- REPORTED: One heavy user said their dot became less proactive and began losing tasks, including one that did not finish and raised no alert ([Every, 2026-10-21](https://every.to/vibe-check/vibe-check-dots-always-on-agents-in-chatgpt), described in [the Duet review](https://every.to/vibe-check/vibe-check-duet-anthropic-s-always-on-agent)).

### Inferences

- INFERRED: Dots are the best product precedent for a cloud-managed bot with hands on either a cloud or a local computer.
- INFERRED: "Pause does not stop children" is a likely source of user surprise. Ditto should define this explicitly.

### Gaps

- No OpenAI engineering post on the dots runtime was found. Computer size and lifetime were not found.

## How does Meta Muse work?

### Takeaway

Muse gives each user one dedicated VM that holds the agent, files, credentials and state, split into two security domains. It is the most openly documented architecture of the three, and takes the opposite approach to Managed Agents by running the harness inside the user's machine.

### Cited Findings

**Computer and architecture**

- OFFICIAL: One dedicated VM per user, able to compile code and run concurrent sub-agents and scheduled jobs. The VM is the system of record, and clients connect to it directly ([How We Designed Muse, 2026-09-08](https://muse.ai/blog/how-we-designed-muse)).
- OFFICIAL: The harness daemon ("Hatch"), workspace and tools run in a `systemd-nspawn` cell. Root in the cell maps to an unprivileged host user, with filtered system calls and limited capabilities ([How We Built Safety Into Muse, 2026-09-08](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)).
- OFFICIAL: Safety classifiers, connector workers, the credential store, the Sentinel permission service and the Postgres state database run outside the cell ([same post](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)).
- OFFICIAL: The VM is backed up continuously. Users can inspect, edit and download its files, including memory ([same post](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)).

**Connectors, browser and approvals**

- OFFICIAL: Built-in connectors appear in the cell as thin CLIs that pass typed arguments to workers outside it, and each worker can fetch only its own credential. Meta notes the usual approach, connector CLIs in the harness's own environment, lets prompt injection alter tool code that has credential access ([same post](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)).
- OFFICIAL: Sentinel alone permits connector actions and network egress, answering allow, deny or ask. It swaps surrogate tokens for real ones at the network boundary ([same post](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)).
- OFFICIAL: Approvals go straight from Sentinel to the client UI and back, not through the chat. Grants can be one-time, session, task, time-bounded or perpetual ([same post](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)).
- OFFICIAL: "Tainted egress" tracks whether a process has read user data. Clean processes can use narrow auto-allow rules; tainted ones go back to the normal approval flow ([same post](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)).
- OFFICIAL: The email connector filters out one-time codes, password reset links and login links ([same post](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)).
- OFFICIAL: A broker outside the cell owns the Chrome DevTools connection. A browser sub-agent sees an accessibility tree, not the raw DOM, and cannot run JavaScript. The agent is paused while the user has control ([same post](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)).

**Product**

- OFFICIAL: One long main chat that can be interrupted, plus side chats, goals, an activity log, readable memory files, and scheduled and event-triggered work. It launches groups of sub-agents and can write its own connectors ([How We Designed Muse](https://muse.ai/blog/how-we-designed-muse)).
- OFFICIAL: Launched 2026-09-08 in the US on iOS, Android, web and WhatsApp ([Meta, updated 2026-12-18](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/)). Free with a limit; Power is $20 and Maximum $100 a month ([Meta help](https://www.meta.com/help/subscriptions/1021145227643680/)).
- OFFICIAL: More than $1 million paid in bug bounties by 2026-11-02 ([Meta](https://muse.ai/blog/securing-muse)).
- REPORTED: A Mac app launched on 2026-09-17 with opt-in access to files, messages, calendar, notes and mail, and approval for sensitive actions ([TechCrunch, 2026-09-18](https://techcrunch.com/2026/09/18/metas-muse-hits-mac-letting-the-ai-take-actions-on-your-computer/)).
- REPORTED: One review summed it up as "Loved, Free, Too Eager" ([preuve.ai](https://preuve.ai/blog/meta-muse-review)).

### Inferences

- INFERRED: Muse shows that one persistent machine per user is workable, but it relies on a hardened boundary _inside_ that machine. A plain shared container with tokens in environment variables would not have those protections.

### Gaps

- VM size, idle behaviour and cost are not published. Whether the promised Confidential VM has shipped was not confirmed.

## What infrastructure have the vendors published?

### Takeaway

Anthropic and OpenAI both describe durable conversation state on a server, a harness that streams typed events, and an execution environment behind an interface. Anthropic explicitly abandoned putting everything in one container.

### Cited Findings

**Claude Managed Agents**

- OFFICIAL: It separates the session (append-only log), the harness (the loop calling Claude and routing tools) and the sandbox (where code runs) ([Scaling Managed Agents, 2026-04-08](https://www.anthropic.com/engineering/managed-agents)).
- OFFICIAL: The first version put all three in one container. When it failed the session was lost, and it was hard to debug. In the current design the harness calls the sandbox as a tool, `execute(name, input) → string`, and a replacement can be provisioned if it dies ([same post](https://www.anthropic.com/engineering/managed-agents)).
- OFFICIAL: A new harness recovers by reading the session log. "The session is not Claude's context window": the full log is kept, so context trimming is reversible ([same post](https://www.anthropic.com/engineering/managed-agents)).
- OFFICIAL: Creating containers only when needed cut median time to first token by about 60%, and p95 by over 90% ([same post](https://www.anthropic.com/engineering/managed-agents)).
- OFFICIAL: MCP OAuth tokens stay in a vault behind a proxy. A repository token is used at clone time and wired into the local git remote, so the agent never handles it ([same post](https://www.anthropic.com/engineering/managed-agents)).
- OFFICIAL: In a multi-agent session, agents share the sandbox, filesystem and vault credentials, but each has its own context. Delegation is one level deep, with at most 25 child threads at a time ([Multiagent docs](https://platform.claude.com/docs/en/managed-agents/multiagent-orchestration)).
- OFFICIAL: The primary thread carries a condensed view: when child work starts and ends, and blocking events such as permission requests. Threads can be interrupted singly or together, under one shared budget ([Session threads](https://platform.claude.com/docs/en/managed-agents/session-threads)).
- OFFICIAL: _Separate sessions_ do not share filesystem state, even in the same environment ([Environments](https://platform.claude.com/docs/en/managed-agents/environments)). A cloud sandbox is Ubuntu 24.04 with up to 8 GB memory and 10 GB disk ([Sandbox reference](https://platform.claude.com/docs/en/managed-agents/cloud-sandboxes-reference)).
- OFFICIAL: With a self-hosted sandbox, a worker on the customer's machine makes only outbound HTTPS calls, claims work, runs the bash and file tools and posts results back. The model loop, conversation history and MCP connections stay with Anthropic ([Self-hosted sandboxes](https://platform.claude.com/docs/en/managed-agents/self-hosted-sandboxes), [Choosing an environment](https://platform.claude.com/docs/en/managed-agents/choosing-an-environment)).

**Anthropic on containment** (all [How we contain Claude, 2026-05-25](https://www.anthropic.com/engineering/how-we-contain-claude))

- OFFICIAL: Cowork first ran its agent loop inside a local VM. Any VM startup failure made the product unusable, so the loop moved out and only code execution stayed in.
- OFFICIAL: Claude Code's OS-level sandbox cut permission prompts by 84%. Auto mode catches roughly 83% of overeager behaviours before they execute.
- OFFICIAL: In a red-team test, a prompt pasted by a phished employee got Claude Code to exfiltrate `~/.aws/credentials` in 24 of 25 tries. Anthropic says only environment limits (egress and filesystem) hold in that case.
- OFFICIAL: Some Claude Code vulnerabilities came from reading project settings before the user had trusted the folder. The advice is to treat project-open, config-load and localhost listeners like inbound internet requests.
- OFFICIAL: An allowlisted domain is a capability grant. Data once left through Anthropic's own allowed API domain, using an attacker's key.

**OpenAI Codex**

- OFFICIAL: The Codex App Server is a long-lived process speaking two-way JSON-RPC over stdio. Its primitives are thread, turn and item. The server can ask the client for approval and pauses the turn until it answers ([Unlocking the Codex harness](https://openai.com/index/unlocking-the-codex-harness/)).
- OFFICIAL: Local clients bundle or fetch the binary and run it as a child process. It is OpenAI's recommended integration, and includes authentication, resuming threads and model discovery ([same post](https://openai.com/index/unlocking-the-codex-harness/)).
- OFFICIAL: Codex Web runs the App Server _inside_ the container. A worker holds the stdio channel, and the browser gets events over HTTP and SSE. State and progress stay on the server, because browser tabs cannot be the source of truth ([same post](https://openai.com/index/unlocking-the-codex-harness/)).

### Inferences

- INFERRED: The vendors disagree on where the harness goes. Managed Agents and Cowork moved it out of the sandbox; Codex Web and Muse keep it inside. What they share is that durable state must outlive the harness process or be backed up.

### Gaps

- Anthropic does not say Duet runs on Managed Agents, only that its credential design follows it. Treat "Duet = Managed Agents" as unproven.

## Which patterns transfer to Ditto?

### Takeaway

The strongest precedents support one product model over two execution places: the server owns conversations and tasks, and work runs in either a cloud container or a worker on the user's PC that connects outward. The main risk in Ditto's plan is several bots sharing one container.

### Cited Findings

- REPORTED: One comparison gives three ownership models: Muse has one VM per person, Grok Bot one per user shared by that user's bots, and dots one computer per dot ([Sáez Hurtado, 2026-11-15](https://javiersaezhurtado.com/en/articles/meta-muse-personal-ai-agent/)). Ditto's plan matches the Grok Bot model.
- The other evidence for the patterns below is cited in the sections above.

### Inferences

All items here are INFERRED design advice.

1. **Keep the record outside the container.** Store messages, turns, tasks and approvals on the server as an append-only log, and treat the container as replaceable. If Codex or Claude Code runs inside it, also save the thread ID and history so the session can resume.
2. **Make "where it runs" one interface with two implementations.** The local CLI is a worker that dials out and receives work. This matches Anthropic's self-hosted worker and needs no inbound tunnel. One difference matters: Anthropic's worker runs only the _tools_, while Ditto's must run the whole Codex or Claude Code harness locally to use the user's subscription.
3. **One parent thread per bot, with visible child threads.** Give each child its own context and only the brief it needs. Send the parent start, finish and blocked events, not full transcripts. One nesting level and a cap are enough to start. Keep a child on the machine where it started.
4. **Keep plugin tokens out of the container.** Run plugin calls server-side, or through a proxy that swaps in the token. In local mode the bot shares the user's shell, so `gh` and `git` credentials _are_ reachable. That is inherent to the chosen design and should be stated to users.
5. **Put approvals outside the chat.** Relay the SDK's approval request to a card in the web app, and return the answer to the SDK rather than to the model. SDK permission modes cover shell and file actions; Ditto still needs its own rules for plugin actions such as sending email.
6. **Let blocked work wait without stopping everything.** Finish the unblocked parts and raise the approval again later.
7. **Limit proactive runs.** Use read-only tools, a check every few hours, a separate budget and an obvious off switch. Prefer event triggers for urgent items.
8. **Always report the end state.** Reviewers of both Duet and dots complained about work that stopped quietly. Every task needs a visible finished, failed or waiting state and a notification.
9. **Define pause precisely.** State whether it covers children and schedules. Dots' behaviour (main task only) is easy to misread.
10. **Decide how far bots in one container are isolated.** Managed Agents shares a filesystem only within one session, and dots uses one computer per dot. A shared user container is cheaper and makes file sharing easy, but one compromised bot can read another's files. Separate directories alone are not a security boundary.
11. **Treat local access as a high-trust connection.** Make it opt-in and tied to a named computer, show offline separately from revoked, and consider periodic re-confirmation. Protect any localhost listener as if it were on the internet.

### Gaps

- None of the vendor sources describes a hosted web app driving a third party's installed Codex or Claude Code subscription. T3 Code and similar tools, and the vendors' subscription terms, need separate research.
- No vendor publishes per-user running costs for an always-on bot.
