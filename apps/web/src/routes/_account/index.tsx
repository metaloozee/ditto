import { useMessageScroller, useMessageScrollerVisibility } from "@shadcn/react/message-scroller";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import {
	type ComponentProps,
	Fragment,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import type {
	ConversationEvent,
	Fact,
	Followed,
	FoundMessage,
	History,
	MemoryMatch,
	Pending,
	Queued,
	Turn,
	TurnApproval,
	TurnShare,
	TurnSiteRequest,
	TurnStatus,
	TurnSteer,
} from "#/bot-rpc.ts";
import { MESSAGE_LENGTH, searched, sharesOf } from "#/bot-rpc.ts";
import { ApprovalRequest } from "#/components/approval-request.tsx";
import { BotMemorySheet, MemoryButton } from "#/components/bot-memory.tsx";
import {
	ConversationFind,
	type FindResult,
	type FindStatus,
	UNDER_BAR,
} from "#/components/conversation-find.tsx";
import {
	ConversationHistory,
	ReplyConnection,
	sentAt,
	type ReplyLink,
} from "#/components/conversation-history.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { FilesPanel } from "#/components/files-panel.tsx";
import { LiveDeleteBot } from "#/components/live-delete-bot.tsx";
import { LiveScreen, useLiveScreen } from "#/components/live-screen.tsx";
import { useGroupThreads } from "#/components/live-threads.tsx";
import { LiveTimeline } from "#/components/live-timeline.tsx";
import {
	MemoryReceipt,
	ProfileCaption,
	ShareCard,
	type ShareState,
} from "#/components/memory-share.tsx";
import {
	BotSettings,
	InterruptionCard,
	QueuedBubble,
	SteeredBubble,
	UnsentNotice,
	type ComposerMode,
} from "#/components/model-access.tsx";
import { PublishedFiles } from "#/components/published-files.tsx";
import { SITE_SET_CHOICES, SiteRequest } from "#/components/site-request.tsx";
import { TaskNotice, TaskPill } from "#/components/tasks.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { toast } from "#/components/ui/toast.tsx";
import {
	DOCKED,
	type Draft,
	listNames,
	type TeamBot,
	WorkspaceFailed,
	WorkspacePending,
	WorkspaceView,
} from "#/components/workspace.tsx";
import { found as foundFact, shown as shownFact, useBotMemory } from "#/hooks/use-bot-memory.ts";
import { useDesk } from "#/hooks/use-desk.tsx";
import { usePublishedFiles } from "#/hooks/use-published-files.ts";
import { answerApproval } from "#/lib/approvals.ts";
import { useSignOut } from "#/lib/auth-client.ts";
import { chooseBotOverride, getBot } from "#/lib/bot-model.ts";
import { createBot, readDeletedBots } from "#/lib/bots.ts";
import { followConversation } from "#/lib/conversation-socket.ts";
import {
	botMemoryPath,
	readMemory,
	searchMemory,
	shareFact,
	sharedProfilePath,
	unshareFact,
} from "#/lib/memory-api.ts";
import {
	accessOf,
	checkConnection,
	getModelAccess,
	readModelAccess,
} from "#/lib/model-access-api.ts";
import { canMessage, type Interruption, type ModelAccess, type Pair } from "#/lib/model-access.ts";
import { changeSiteRequest, readPastedList, requestKey } from "#/lib/site-requests.ts";
import {
	answerUncertain,
	isOver,
	cancelTask,
	type Task,
	taskOf,
	type UncertainAnswer,
	unsettledIn,
	updatesOf,
} from "#/lib/tasks.ts";
import {
	discardUnsent,
	historyTurns,
	resumeTurn,
	searchHistory,
	startTurn,
	steerQueued,
	stopTurn,
} from "#/lib/turn.ts";
import { getSidebarPinned, openWorkspace } from "#/lib/workspace.ts";
import {
	type ActionApproval,
	type BlockedSite,
	type Member,
	type SiteAnswer,
	type TaskView,
	THREAD_MESSAGE_LENGTH,
} from "#/workspace-rpc.ts";

// `view: "timeline"` is the team timeline, which the router shows at `/timeline`.
type HomeSearch = { panel?: "computer"; view?: "timeline" };

export const Route = createFileRoute("/_account/")({
	validateSearch: (search): HomeSearch => ({
		...(search.panel === "computer" && { panel: "computer" }),
		...(search.view === "timeline" && { view: "timeline" }),
	}),
	// The open runs when the owner arrives; toggling the panel only changes the search.
	shouldReload: false,
	// The conversation's newest page is part of the open, so the first paint has it and a read
	// that fails is a failed open. Reading it starts no model call.
	loader: async () => {
		const [workspace, access] = await Promise.all([openWorkspace(), getModelAccess()]);
		const bot = await getBot({
			data: { workspaceId: workspace.workspaceId, botId: workspace.chiefOfStaff.id },
		});
		return { workspace, access, bot, sidebarPinned: getSidebarPinned() };
	},
	pendingComponent: WorkspacePending,
	errorComponent: Failed,
	component: Home,
});

/** How often the page reads model access while an interrupted turn or the queue waits. */
const FOLLOW_MS = 1000;

/** How long find waits for the owner to stop typing before it searches. */
const FIND_DELAY_MS = 250;

/** How long an exchange opened from find stays ringed. */
const RING_MS = 1800;

/**
 * One exchange of the conversation: the owner's message and the reply as far as it has
 * streamed. The bot's conversation socket keeps every exchange up to date.
 */
interface Exchange {
	key: string;
	/** The bot's turn ID, once it answered with one. */
	id?: string;
	/** The key the sending page gave it, as the bot keeps it, so that page finds it by it. */
	sent?: string;
	message: string;
	/** The task it works on, when another bot's brief started it. */
	assignment?: Turn["assignment"];
	/** The result it reads, when work the bot handed on came back. */
	result?: Turn["result"];
	/** The group thread it answers, when a message there started it. */
	thread?: Turn["thread"];
	reply: string;
	status: TurnStatus | "refused" | "queued";
	/** When the owner sent it. */
	at: string;
	pair?: Turn["pair"];
	interruption?: Turn["interruption"];
	shares: TurnShare[];
	followed?: Followed[];
	siteRequests?: Turn["siteRequests"];
	approvals?: Turn["approvals"];
	steered?: Turn["steered"];
	/** A queued message steered into the running turn, which hasn't read it yet. */
	steering?: boolean;
	publications?: Turn["publications"];
}

/** A bot as the page opens on it, read on the server. */
type OpenedBot = Awaited<ReturnType<typeof getBot>>;

/** One bot's conversation as this page holds it, kept while the owner looks at another bot. */
interface Session {
	exchanges: Exchange[];
	/** Where the page before the oldest shown starts: null once the start is shown. */
	earlier: number | null;
	/** The pair the bot uses in place of the default. */
	override: Pair | undefined;
	/** What the bot remembers for itself. */
	memory: Fact[];
}

const ENDED: Partial<Record<Exchange["status"], string>> = {
	stopped: "Stopped",
	failed: "The model stopped answering",
	refused: "Not sent",
};

/** An exchange that waits on its connection, whose card follows that connection's state. */
const waits = (exchange: Exchange) =>
	exchange.status === "interrupted" || exchange.status === "queued";

/** An exchange that may still change, so a page rejoining the socket asks after it. */
const unsettled = (exchange: Exchange) =>
	exchange.status === "running" || exchange.status === "paused" || waits(exchange);

/** An exchange as the bot stored it. */
const fromTurn = (turn: Turn): Exchange => ({
	key: turn.id,
	id: turn.id,
	sent: turn.key,
	message: turn.message,
	assignment: turn.assignment,
	result: turn.result,
	thread: turn.thread,
	reply: turn.reply,
	status: turn.status,
	at: turn.startedAt,
	pair: turn.pair,
	interruption: turn.interruption,
	shares: sharesOf(turn),
	followed: turn.followed,
	siteRequests: turn.siteRequests,
	approvals: turn.approvals,
	steered: turn.steered,
	publications: turn.publications,
});

/** What `exchange` is about, by the task's title when another bot's words started it. */
const subjectOf = ({ result, assignment, message }: Exchange) =>
	(result ?? assignment)?.title ?? message;

/** Whose words start `exchange`, when they aren't the owner's, or where they were said. */
function captionOf({ result, assignment, thread }: Exchange): string | undefined {
	if (result) return `${result.stalled ? "Update" : "Result"} from ${result.from.name}`;
	if (assignment) return `Task from ${assignment.from.name}`;
	if (!thread) return undefined;
	const where = thread.name ?? listNames(thread.members.map(({ name }) => name));
	if (thread.catchUpFor) return `Earlier in ${where}`;
	return `${thread.from === "owner" ? "You" : thread.from.name} in ${where}`;
}

/** A message waiting in the bot's queue. */
const fromQueued = (queued: Queued): Exchange => ({
	key: queued.id,
	id: queued.id,
	sent: queued.key,
	message: queued.message,
	reply: "",
	status: "queued",
	at: queued.queuedAt,
	shares: [],
	steering: Boolean(queued.steering),
});

/**
 * Whether `stored`, as the bot keeps it, is `shown`: by its ID, or by the key the sending page
 * gave it, so that page finds its message even when it never learned its ID.
 */
const isShown = (shown: Exchange, stored: Exchange) =>
	(stored.id !== undefined && shown.id === stored.id) ||
	(stored.sent !== undefined && shown.key === stored.sent);

/** `loaded` ahead of the exchanges already shown, leaving out any shown already. */
const prepend = (loaded: Exchange[], shown: Exchange[]) => [
	...loaded.filter((each) => !shown.some((other) => other.id === each.id)),
	...shown,
];

/** The conversation as the page opens on it: its newest page, then what still waits. */
function arrived(history: History, pending: Pending): Exchange[] {
	const unfinished = pending.turns.find((turn) => turn.id === pending.unfinished);
	const turns =
		unfinished && !history.turns.some((turn) => turn.id === unfinished.id)
			? [...history.turns, unfinished]
			: history.turns;
	return [...turns.map(fromTurn), ...pending.queue.map(fromQueued)];
}

/** A bot's conversation as the page opens on it. */
const opened = (bot: OpenedBot): Session => ({
	exchanges: arrived(bot.history, bot.pending),
	earlier: bot.history.earlier,
	override: bot.override ?? undefined,
	memory: bot.memory,
});

/**
 * `exchange` where it is shown, found by its ID or by the sending page's `key`, keeping its
 * place and its key; else after the rest.
 */
function place(exchanges: Exchange[], exchange: Exchange, key?: string): Exchange[] {
	const index = exchanges.findIndex(
		(each) => isShown(each, exchange) || (key !== undefined && each.key === key),
	);
	if (index === -1) return [...exchanges, exchange];
	return exchanges.map((each, at) => (at === index ? { ...exchange, key: each.key } : each));
}

/**
 * The keys of the sends `event` shows the bot took. A sync names every one it still holds, so a
 * send taken while the socket was down counts too.
 */
function tookIn(event: ConversationEvent): string[] {
	if (event.type === "turn" || event.type === "queued") return event.key ? [event.key] : [];
	if (event.type !== "sync") return [];
	return [...event.turns, ...event.queue].flatMap(({ key }) => key ?? []);
}

/** The conversation with one frame of the bot's socket applied. */
function apply(exchanges: Exchange[], event: ConversationEvent): Exchange[] {
	switch (event.type) {
		case "turn": {
			// A steered message is read in the turn now, no longer queued after it.
			const read = new Set(event.turn.steered?.map(({ id }) => id));
			const queued = exchanges.filter(
				(exchange) => !(exchange.status === "queued" && exchange.id && read.has(exchange.id)),
			);
			return place(queued, fromTurn(event.turn), event.key);
		}
		case "queued":
			return place(exchanges, fromQueued(event.queued), event.key);
		case "unsent":
			return exchanges.filter(
				(exchange) => !event.unsent.some((queued) => queued.id === exchange.id),
			);
		case "delta":
			return exchanges.map((exchange) =>
				// A piece already shown, or one past a gap, changes nothing.
				exchange.id !== event.turnId ||
				event.at > exchange.reply.length ||
				event.at + event.text.length <= exchange.reply.length
					? exchange
					: { ...exchange, reply: exchange.reply.slice(0, event.at) + event.text },
			);
		case "sync": {
			// Everything shown takes what the bot stored; what this page never saw goes last.
			const stored = [...event.turns.map(fromTurn), ...event.queue.map(fromQueued)];
			const shown = exchanges.flatMap((exchange) => {
				const found = stored.find((each) => isShown(exchange, each));
				// A queued message the bot no longer holds was steered into a turn, or Stop took it back.
				if (!found && exchange.status === "queued" && exchange.id) return [];
				return [found ? { ...found, key: exchange.key } : exchange];
			});
			const added = stored
				.filter((each) => !exchanges.some((exchange) => isShown(exchange, each)))
				.sort((a, b) => a.at.localeCompare(b.at));
			return [...shown, ...added];
		}
		// Site requests, approval requests, tasks and the team are the workspace's, kept beside the
		// exchanges.
		case "site":
		case "approval":
		case "task":
		case "member":
		case "unsentTaken":
			return exchanges;
	}
}

/** What a fact says now. */
const wording = (fact: Fact) => fact.versions.at(-1)?.text ?? "";

/** A share card as it stands, with what its buttons do in that state. */
interface Card {
	state: ShareState;
	preference: string;
	onView?: () => void;
	onUndo?: () => Promise<void>;
	onShareAgain?: () => void;
}

/**
 * The bot's messages and its own memory that hold `query`, searched once the owner stops
 * typing. Only the messages decide whether find failed; memory it can't read just isn't listed.
 * `hidesResults` leaves out the specialists' results, which a conversation shows only as notices.
 */
function useFound(workspaceId: string, botId: string, query: string, hidesResults: boolean) {
	const [attempt, setAttempt] = useState(0);
	const [found, setFound] = useState<{
		status: FindStatus;
		messages: FoundMessage[];
		memory: MemoryMatch[];
	}>({ status: "idle", messages: [], memory: [] });
	useEffect(() => {
		const needle = query.trim();
		if (!needle) {
			setFound({ status: "idle", messages: [], memory: [] });
			return;
		}
		setFound((current) => ({ ...current, status: "loading" }));
		const controller = new AbortController();
		const timer = setTimeout(() => {
			const { signal } = controller;
			void Promise.all([
				searchHistory(workspaceId, botId, needle, signal),
				searchMemory(botMemoryPath(workspaceId, botId), needle, signal),
			]).then(([answer, memory]) => {
				if (signal.aborted) return;
				const messages = answer?.messages ?? [];
				setFound({
					status: answer ? "done" : "failed",
					// A match the owner couldn't see once find took them there.
					messages: hidesResults
						? messages.filter(({ speaker }) => speaker !== "requester")
						: messages,
					memory: memory ?? [],
				});
			});
		}, FIND_DELAY_MS);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [workspaceId, botId, query, attempt, hidesResults]);
	const retry = useCallback(() => setAttempt((count) => count + 1), []);
	return { ...found, retry };
}

/** Scrolls the transcript to the exchange find last opened, once it is rendered, under the bar. */
function FindJumper({ stop }: { stop?: { key: string; at: number } }) {
	const { scrollToMessage } = useMessageScroller();
	useEffect(() => {
		if (!stop) return;
		const frame = requestAnimationFrame(() =>
			scrollToMessage(stop.key, { align: "start", behavior: "smooth", scrollMargin: UNDER_BAR }),
		);
		return () => cancelAnimationFrame(frame);
	}, [stop, scrollToMessage]);
	return null;
}

/** A send a bot refused, which goes back into its field whole, and the messages from Stop it held. */
type Refused = Draft & { takes: string[] };

function Home() {
	const { account } = Route.useRouteContext();
	const { workspace, access: loaded, bot: first, sidebarPinned } = Route.useLoaderData();
	const { panel, view: page } = Route.useSearch();
	const navigate = useNavigate();
	const signOut = useSignOut();
	const { workspaceId, chiefOfStaff: ditto } = workspace;
	const computer = useLiveScreen(
		workspaceId,
		workspace.computer === "running",
		panel === "computer",
	);
	const [view, setView] = useState(loaded);
	const access = accessOf(view);

	// Every bot of the workspace: Ditto, then the specialists, each with its own conversation.
	const [team, setTeam] = useState(first.team);
	const joinTeam = useCallback((...members: Member[]) => {
		setTeam((all) => {
			// One batch can name the same bot twice, as two tasks given to it can.
			const added = members.filter(
				({ id }, at) =>
					!all.some((member) => member.id === id) &&
					members.findIndex((member) => member.id === id) === at,
			);
			return added.length ? [...all, ...added] : all;
		});
	}, []);
	// The bots the owner deleted. They stay in `team` for the work that still names them, and tasks
	// can bring one back there, so nothing shows a bot by `team` alone.
	const [deleted, setDeleted] = useState(first.deleted);
	const isDeleted = (id: string | undefined) => deleted.some((bot) => bot.id === id);
	const bots: TeamBot[] = team
		.filter(({ id }) => id !== ditto.id && !isDeleted(id))
		.map((member) => ({
			id: member.id,
			name: member.name,
			role: member.role ?? "Specialist",
			face: <DittoMark bot={member.name} still />,
		}));
	const nameOf = (id: string) =>
		[...team, ...deleted].find((member) => member.id === id)?.name ?? ditto.name;
	const faceOf = (id: string) =>
		bots.find((bot) => bot.id === id)?.face ?? <DittoMark bot={nameOf(id)} still />;
	// A specialist's ID, or none for Ditto.
	const [activeBot, setActiveBot] = useState<string>();
	const specialist = bots.find((bot) => bot.id === activeBot);
	const botId = specialist?.id ?? ditto.id;
	const name = specialist?.name ?? ditto.name;

	const [sessions, setSessions] = useState<Record<string, Session>>(() => ({
		[ditto.id]: opened(first),
	}));
	const dropBots = useCallback((...gone: Member[]) => {
		if (!gone.length) return;
		setSessions((all) => {
			if (!gone.some(({ id }) => all[id])) return all;
			const kept = { ...all };
			for (const { id } of gone) delete kept[id];
			return kept;
		});
		setDeleted((all) => {
			const added = gone.filter(({ id }) => !all.some((bot) => bot.id === id));
			return added.length ? [...all, ...added] : all;
		});
	}, []);
	const refreshDeleted = useCallback(async () => {
		dropBots(...(await readDeletedBots(workspaceId)));
	}, [workspaceId, dropBots]);
	const session = sessions[botId];
	const exchanges = session?.exchanges ?? [];
	const earlier = session?.earlier ?? null;
	const override = session?.override;
	const change = useCallback(
		(id: string, edit: (session: Session) => Partial<Session>) =>
			setSessions((all) => {
				const was = all[id];
				return was ? { ...all, [id]: { ...was, ...edit(was) } } : all;
			}),
		[],
	);
	const changeExchanges = useCallback(
		(id: string, edit: (exchanges: Exchange[]) => Exchange[]) =>
			change(id, (was) => ({ exchanges: edit(was.exchanges) })),
		[change],
	);

	const [settingsOpen, setSettingsOpen] = useState<string>();
	// The bot the owner last asked to delete, and how many times they asked about one.
	const [deleting, setDeleting] = useState<{ bot: Member; asked: number }>();
	// Ditto keeps the shared profile, so it is listed in Ditto's sheet, with its own Undo.
	const [sharedFacts, setSharedFacts] = useState(first.shared);

	// Another bot's conversation opens the first time the owner switches to it.
	const [failedOpen, setFailedOpen] = useState<string>();
	const opening = useRef(new Set<string>());
	// The bots whose memory the page has just read with their conversation, so the socket's first
	// join needn't read it again. Back from another bot, it is read again.
	const fresh = useRef(new Set([ditto.id]));
	const ready = Boolean(session);
	useEffect(() => {
		if (ready || failedOpen === botId || opening.current.has(botId)) return;
		opening.current.add(botId);
		const id = botId;
		void getBot({ data: { workspaceId, botId: id } }).then(
			(bot) => {
				opening.current.delete(id);
				fresh.current.add(id);
				setSessions((all) => (all[id] ? all : { ...all, [id]: opened(bot) }));
				setSharedFacts(bot.shared);
				dropBots(...bot.deleted);
				// A bot created while this read was out isn't in it, so it is kept.
				setTeam((all) => [
					...bot.team,
					...all.filter(({ id: kept }) => !bot.team.some((member) => member.id === kept)),
				]);
			},
			() => {
				opening.current.delete(id);
				setFailedOpen(id);
				void refreshDeleted();
			},
		);
	}, [ready, failedOpen, botId, workspaceId, dropBots, refreshDeleted]);

	const refreshShared = useCallback(
		() =>
			readMemory(sharedProfilePath(workspaceId)).then((read) => {
				if (read) setSharedFacts(read);
			}),
		[workspaceId],
	);
	const refreshMemory = useCallback(
		(id: string) =>
			readMemory(botMemoryPath(workspaceId, id)).then((read) => {
				if (read) change(id, () => ({ memory: read }));
			}),
		[workspaceId, change],
	);

	// One memory sheet at a time: the bot in view's, or Ditto's from a share card or caption,
	// opened at the fact it names. It keeps its bot while it closes.
	const [sheet, setSheet] = useState<{ bot: string; at?: string; open: boolean }>({
		bot: ditto.id,
		open: false,
	});
	const sheetSession = sessions[sheet.bot];
	const exchangeOf = (turnId: string) =>
		sheetSession?.exchanges.find((each) => each.id === turnId)?.key ?? turnId;
	const memory = useBotMemory({
		path: botMemoryPath(workspaceId, sheet.bot),
		name: nameOf(sheet.bot),
		facts: sheetSession?.memory ?? [],
		onFacts: (facts) => change(sheet.bot, () => ({ memory: facts })),
		exchangeOf,
	});
	// The bot a shared fact from exchange `exchange` came from, which the owner said it to.
	const sharedFrom = (exchange: string) =>
		sharedFacts.find((fact) => fact.source.kind === "message" && fact.source.turnId === exchange)
			?.shared?.by.id;
	const shared = useBotMemory({
		path: sharedProfilePath(workspaceId),
		name: ditto.name,
		facts: sharedFacts,
		onFacts: setSharedFacts,
		exchangeOf: (turnId) => (isDeleted(sharedFrom(turnId)) ? undefined : exchangeOf(turnId)),
	});
	const openSheet = (bot: string, at?: string) => setSheet({ bot, at, open: true });
	// The turns that saved something, which say so under their reply.
	const saved = new Set(
		(session?.memory ?? []).filter((fact) => !fact.forgotten).map((fact) => fact.source.turnId),
	);

	// Where the owner was reading each conversation, by the first exchange in view.
	const places = useRef(new Map<string, string>());
	const select = (id: string | undefined) => setActiveBot(id === ditto.id ? undefined : id);
	const everyone = [
		{ ...ditto, role: "Chief of Staff", face: <DittoMark bot={ditto.name} still /> },
		...bots,
	];
	const threads = useGroupThreads({
		workspaceId,
		owner: account,
		team: everyone,
		onOpen: () => show("thread"),
	});
	const inThread = threads.thread !== undefined;

	// The exchange a fact came from, opened from memory: rung for a moment once it has loaded,
	// in the conversation of the bot the owner said it to.
	const [jump, setJump] = useState<{ bot: string; key: string }>();
	const jumped =
		jump?.bot === botId
			? exchanges.find((each) => each.key === jump.key || each.id === jump.key)?.key
			: undefined;
	const showMessage = (exchange: string) => {
		const bot = sharedFrom(exchange) ?? sheet.bot;
		setSheet((was) => ({ ...was, open: false }));
		// On a narrow screen the computer is a drawer over the conversation, which would hide it.
		if (panel === "computer" && !matchMedia(DOCKED).matches) {
			void navigate({ to: "/", search: {}, replace: true });
		}
		select(bot);
		setJump({ bot, key: exchange });
	};

	const changeOverride = async (pair: Pair | undefined) => {
		const id = botId;
		const before = override;
		change(id, () => ({ override: pair }));
		const refused = await chooseBotOverride(workspaceId, id, pair ?? null);
		if (!refused) return;
		change(id, () => ({ override: before }));
		toast({
			id: "notice-bot-model",
			state: "error",
			message: `${nameOf(id)}’s model didn’t change`,
			description: refused,
		});
	};

	const running = exchanges.some((exchange) => exchange.status === "running");
	// While a connection is limited, what the owner sends waits in the bot's queue.
	const queueing =
		exchanges.some(waits) || access.connections.some((each) => each.state === "Throttled");
	const composer: ComposerMode = !session
		? // Nothing can be sent until the bot's conversation is open: it would show nowhere.
			"opening"
		: running
			? "running"
			: // Turns run on the bot's own pair or the default, so without either nothing can send.
				(canMessage(access) && Boolean(override ?? view.defaultPair)) || queueing
				? "ready"
				: "no-model";

	const [loadingEarlier, setLoadingEarlier] = useState<string>();
	// The bot whose earlier page didn't load: nothing loads it again until the owner asks.
	const [earlierFailed, setEarlierFailed] = useState<string>();
	const loadEarlier = useCallback(
		(again = false) => {
			if (earlier === null || loadingEarlier === botId || (earlierFailed === botId && !again)) {
				return;
			}
			setEarlierFailed(undefined);
			const id = botId;
			setLoadingEarlier(id);
			void historyTurns(workspaceId, id, earlier).then((page) => {
				setLoadingEarlier((now) => (now === id ? undefined : now));
				if (!page) {
					setEarlierFailed(id);
					return;
				}
				change(id, (was) => ({
					exchanges: prepend(page.turns.map(fromTurn), was.exchanges),
					earlier: page.earlier,
				}));
			});
		},
		[earlier, loadingEarlier, earlierFailed, workspaceId, botId, change],
	);

	// An exchange opened from memory that isn't shown yet: earlier pages load until it is, or
	// until one doesn't, which waits for the owner's Try again.
	useEffect(() => {
		if (!jump || jump.bot !== botId || !ready || jumped) return;
		if (earlier === null) setJump(undefined);
		else loadEarlier();
	}, [jump, botId, ready, jumped, earlier, loadEarlier]);
	const onLoadEarlier = useCallback(() => loadEarlier(), [loadEarlier]);
	const retryEarlier = useCallback(() => loadEarlier(true), [loadEarlier]);
	useEffect(() => {
		if (!jumped) return;
		const timer = window.setTimeout(() => setJump(undefined), 1800);
		return () => window.clearTimeout(timer);
	}, [jumped]);

	// Find, in the conversation in view: its messages, its own memory, and the shared profile.
	const [finding, setFinding] = useState<{ bot: string; query: string }>();
	const query = finding?.bot === botId ? finding.query : "";
	// Nothing is assigned to Ditto, so what another bot wrote in its conversation is a result.
	const found = useFound(workspaceId, botId, query, botId === ditto.id);
	// Matched as the bot's search matches it.
	const needle = searched(query).toLowerCase();
	const viewedExchange = (turnId: string) =>
		exchanges.find((each) => each.id === turnId)?.key ?? turnId;
	const results: FindResult[] = [
		...found.messages.map((message): FindResult => ({ kind: "message", exchange: message.turnId })),
		...found.memory.map((match): FindResult => ({
			kind: "memory",
			key: match.kind === "fact" ? match.id : `file:${match.name}`,
			fact: foundFact(match, viewedExchange),
			scope: "bot",
		})),
		...(needle && found.status !== "loading"
			? sharedFacts
					.filter((fact) => !fact.forgotten && wording(fact).toLowerCase().includes(needle))
					.map((fact): FindResult => ({
						kind: "memory",
						key: `shared:${fact.id}`,
						fact: shownFact(fact, name, (turnId) =>
							isDeleted(sharedFrom(turnId)) ? undefined : viewedExchange(turnId),
						),
						scope: "team",
					}))
			: []),
	];
	// The exchange find last opened, rung for a moment, and when it was opened.
	const [rung, setRung] = useState<string>();
	const [stop, setStop] = useState<{ key: string; at: number }>();
	const fade = useRef<number>(undefined);
	useEffect(() => () => window.clearTimeout(fade.current), []);
	// What `reveal` reads, so it stays one function while the conversation changes.
	const seen = useRef({ botId, exchanges, earlier, messages: found.messages, sharedFrom });
	useLayoutEffect(() => {
		seen.current = { botId, exchanges, earlier, messages: found.messages, sharedFrom };
	});
	// Counts what find asked for, so history that lands after the owner moved on or closed the bar
	// moves nothing. A jump find started, which loads page by page, is dropped the same way.
	const revealed = useRef(0);
	const findJump = useRef<{ bot: string; key: string }>(undefined);
	const dropReveal = useCallback(() => {
		revealed.current += 1;
		const started = findJump.current;
		findJump.current = undefined;
		if (started) setJump((now) => (now === started ? undefined : now));
	}, []);
	// Rings the exchange of turn `turnId`, loading history down to it first if it isn't shown. A
	// shared fact the owner gave another bot opens that bot's conversation there.
	const reveal = useCallback(
		(turnId: string) => {
			dropReveal();
			const asked = revealed.current;
			const jumpTo = (to: { bot: string; key: string }) => {
				findJump.current = to;
				setJump(to);
			};
			const ring = (key: string) => {
				setRung(key);
				setStop({ key, at: Date.now() });
				window.clearTimeout(fade.current);
				fade.current = window.setTimeout(() => setRung(undefined), RING_MS);
			};
			const { botId: id, exchanges: loaded, earlier: before, messages } = seen.current;
			const from = seen.current.sharedFrom(turnId);
			if (from && from !== id) {
				setActiveBot(from === ditto.id ? undefined : from);
				jumpTo({ bot: from, key: turnId });
				return;
			}
			// A reply this page streamed keeps the key it started under.
			const exchange = loaded.find((each) => each.id === turnId || each.key === turnId);
			if (exchange) return ring(exchange.key);
			if (before === null) return;
			const position = messages.find((message) => message.turnId === turnId)?.position;
			// Not among find's matches, as a fact's source may not be: earlier pages load until it shows.
			if (position === undefined) return jumpTo({ bot: id, key: turnId });
			setLoadingEarlier(id);
			void historyTurns(workspaceId, id, before, position).then((page) => {
				setLoadingEarlier((now) => (now === id ? undefined : now));
				if (!page) return;
				change(id, (was) => ({
					exchanges: prepend(page.turns.map(fromTurn), was.exchanges),
					earlier: page.earlier,
				}));
				if (revealed.current === asked) ring(turnId);
			});
		},
		[workspaceId, ditto.id, change, dropReveal],
	);

	// Shares the page waits to see land in the shared profile, by the turn that shared.
	const [sharing, setSharing] = useState<ReadonlySet<string>>(new Set());
	const waitFor = useCallback((turnId: string, settled: Promise<unknown>) => {
		setSharing((all) => new Set([...all, turnId]));
		void settled.finally(() =>
			setSharing((all) => new Set([...all].filter((each) => each !== turnId))),
		);
	}, []);

	// The exchanges as last rendered, for the socket to name the ones it follows when it rejoins.
	const shown = useRef(exchanges);
	useEffect(() => {
		shown.current = exchanges;
	}, [exchanges]);
	const [linked, setLinked] = useState<{ bot: string; link: ReplyLink }>();
	const link = linked?.bot === botId ? linked.link : "live";
	const socket = useRef<ReturnType<typeof followConversation> | null>(null);
	// The workspace's site requests by key, across bots: sent with each join of a bot's socket,
	// in order with its other frames, and updated by it from then on, whichever device answers.
	const [siteRequests, setSiteRequests] = useState<Record<string, BlockedSite>>({});
	const keepSiteRequests = useCallback((...requests: BlockedSite[]) => {
		setSiteRequests((all) => ({
			...all,
			...Object.fromEntries(requests.map((request) => [requestKey(request), request])),
		}));
	}, []);
	// The bot's approval requests by ID, kept as its socket sends them, as site requests are.
	const [approvals, setApprovals] = useState<Record<string, ActionApproval>>({});
	const keepApprovals = useCallback((...kept: ActionApproval[]) => {
		setApprovals((all) => ({ ...all, ...Object.fromEntries(kept.map((each) => [each.id, each])) }));
	}, []);
	// The tasks Ditto handed on, oldest first, kept as its socket sends them. Their approval
	// requests are answered here as well as in the specialist's own conversation.
	const [tasks, setTasks] = useState<TaskView[]>([]);
	const [tasksOpen, setTasksOpen] = useState<boolean | string>(false);
	// The pill keeps a task cancelled from it, with what that left behind, until it is opened again.
	const [cancelled, setCancelled] = useState<readonly string[]>([]);
	// The tasks this page has seen open. One of them that fails stays in the pill until the owner
	// has looked; a failure from before the page opened lives only in the conversation.
	const [seenOpen, setSeenOpen] = useState<readonly string[]>([]);
	const keepTasks = useCallback(
		(changed: TaskView[]) => {
			const open = changed.filter((view) => !isOver(taskOf(view))).map(({ id }) => id);
			if (open.length) {
				setSeenOpen((all) => {
					const added = open.filter((id) => !all.includes(id));
					return added.length ? [...all, ...added] : all;
				});
			}
			setTasks((all) => [
				...all.map((task) => changed.find(({ id }) => id === task.id) ?? task),
				...changed.filter(({ id }) => !all.some((task) => task.id === id)),
			]);
			keepApprovals(...changed.flatMap((task) => task.approvals));
			joinTeam(...changed.flatMap((task) => [task.bot, ...task.subtasks.map(({ bot }) => bot)]));
		},
		[keepApprovals, joinTeam],
	);
	const [filesOpen, setFilesOpen] = useState(false);
	const published = usePublishedFiles(
		workspaceId,
		// What the conversation in view and the tasks name, which says so once it is deleted.
		[
			...new Set(
				[
					...exchanges.flatMap((exchange) => exchange.publications ?? []),
					...tasks.flatMap((view) => [
						...view.files,
						...view.notices.flatMap((notice) => notice.files ?? []),
					]),
				].map(({ link }) => link),
			),
		],
		panel === "computer" && filesOpen,
	);
	const withDeleted = (task: Task): Task =>
		task.files ? { ...task, files: published.marked(task.files) } : task;
	const desk = useDesk({
		workspaceId,
		dropBots,
		ditto: ditto.id,
		approvals,
		keepApprovals,
		siteRequests,
		keepSiteRequests,
		tasks,
		keepTasks,
		bot: (id) => ({ name: nameOf(id), face: faceOf(id) }),
		onOpenConversation: select,
	});
	/** Shows `view` in the main pane, leaving whatever it showed: the Desk, the timeline, a thread. */
	const show = (view: "desk" | "timeline" | "thread" | { bot: string | undefined }) => {
		if (view !== "desk") desk.close();
		if (view !== "thread") threads.close();
		if (view === "timeline") void navigate({ to: "/", search: { view: "timeline" } });
		else if (page === "timeline") void navigate({ to: "/", search: {} });
		if (view === "desk") desk.link.onOpen();
		else if (typeof view === "object") select(view.bot);
	};
	// The bots whose field Stop put messages back in, each noticed until the owner sends from it,
	// discards them or dismisses its notice.
	const [noticed, setNoticed] = useState<ReadonlySet<string>>(() => new Set());
	const notice = useCallback(
		(bot: string, on: boolean) =>
			setNoticed((was) => {
				if (was.has(bot) === on) return was;
				const next = new Set(was);
				if (on) next.add(bot);
				else next.delete(bot);
				return next;
			}),
		[],
	);
	// What a bot refused of a send that took messages back from Stop, by bot: the whole text, which
	// goes back into that bot's field ahead of anything typed since, wherever the owner is by then.
	// `takes` are the messages it held, which the bot still keeps. Once one of them is sent or
	// discarded, or the bot shows it took the send after all, the text leaves the field as those
	// messages do: only while the owner hasn't changed it.
	const [failed, setFailed] = useState<Record<string, Refused>>({});
	// The same as it stands between renders, for the socket's events.
	const refused = useRef<Record<string, Refused>>({});
	const fail = useCallback((bot: string, text?: Refused) => {
		const { [bot]: _, ...rest } = refused.current;
		refused.current = text ? { ...rest, [bot]: text } : rest;
		setFailed(refused.current);
	}, []);
	// What Stop gave back to each bot's field, by bot, so a late answer lands only in its own. The
	// bot keeps them too, until the owner sends from that field or discards them.
	const [drafts, setDrafts] = useState<Record<string, Queued[]>>({});
	// The same as it stands between renders, for the answers that change it.
	const held = useRef<Record<string, Queued[]>>({});
	const hold = useCallback((bot: string, kept: Queued[]) => {
		const { [bot]: _, ...rest } = held.current;
		held.current = kept.length ? { ...rest, [bot]: kept } : rest;
		setDrafts(held.current);
	}, []);
	// What the bot let go of, which no late answer brings back, and what a send from this page
	// carries now, which a sync from before the bot took it doesn't bring back either.
	const gone = useRef(new Set<string>());
	const sending = useRef(new Set<string>());
	// What the owner emptied a field of, by ID, with its bot, until that bot answers the discard.
	const discarding = useRef(new Map<string, string>());
	// The keys of this page's sends still waiting for their answer, and whether the bot's socket
	// showed the bot took each, live or in what it holds when the page joins.
	const acked = useRef(new Map<string, boolean>());
	const takeBack = useCallback(
		(bot: string, back: Queued[]) => {
			const shown = held.current[bot] ?? [];
			const fresh = back.filter(
				({ id }) =>
					!gone.current.has(id) &&
					!sending.current.has(id) &&
					!discarding.current.has(id) &&
					!shown.some((queued) => queued.id === id),
			);
			if (!fresh.length) return;
			changeExchanges(bot, (all) =>
				all.filter((exchange) => !fresh.some((queued) => queued.id === exchange.id)),
			);
			// Each goes before the next one `back` has that the field shows: a steer Stop settled
			// late comes back where it was queued.
			const merged = [...shown];
			for (const queued of fresh) {
				const after = back.slice(back.indexOf(queued) + 1);
				const at = merged.findIndex((each) => after.some(({ id }) => id === each.id));
				merged.splice(at === -1 ? merged.length : at, 0, queued);
			}
			hold(bot, merged);
			notice(bot, true);
		},
		[changeExchanges, hold, notice],
	);
	// Sent or discarded (`taken`), from this page or another, or missing from the bot when the page
	// joined: the bot's field no longer holds them.
	const letGo = useCallback(
		(bot: string, ids: string[], taken = true) => {
			if (taken) for (const id of ids) gone.current.add(id);
			// A refused send that held one of them would send it twice.
			if (refused.current[bot]?.takes.some((id) => ids.includes(id))) fail(bot);
			const shown = held.current[bot] ?? [];
			const left = shown.filter((queued) => !ids.includes(queued.id));
			if (left.length < shown.length) hold(bot, left);
		},
		[fail, hold],
	);
	// The bot's field as the bot keeps it when the page joins: what this page missed while away,
	// or while it showed another bot, comes and goes. One neither kept nor queued was sent or
	// discarded, so no late Stop answer brings it back; one still queued may yet come back.
	const takeStock = useCallback(
		(bot: string, kept: Queued[], queue: Queued[]) => {
			const missing = (held.current[bot] ?? []).filter(
				(queued) => !kept.some((each) => each.id === queued.id),
			);
			const queued = (id: string) => queue.some((each) => each.id === id);
			// One the owner is discarding is in no field, but a failed discard would put it back.
			for (const [id, of] of discarding.current) {
				if (of === bot && !queued(id) && !kept.some((each) => each.id === id)) {
					gone.current.add(id);
				}
			}
			letGo(
				bot,
				missing.flatMap(({ id }) => (queued(id) ? [] : [id])),
			);
			letGo(
				bot,
				missing.flatMap(({ id }) => (queued(id) ? [id] : [])),
				false,
			);
			takeBack(bot, kept);
		},
		[letGo, takeBack],
	);
	// Dismissed, the text leaves the field once the bot let it go. Until then the field still holds
	// it, so a failure only brings its notice back.
	const dismiss = async (bot: string) => {
		notice(bot, false);
		const ids = (held.current[bot] ?? []).map((queued) => queued.id);
		if (!ids.length) return;
		if (await discardUnsent(workspaceId, bot, ids)) letGo(bot, ids);
		else notice(bot, true);
	};
	// The owner emptied the bot's field of `ids`, which leave it at once, so no send meanwhile takes
	// them. The bot still has them if it didn't hear: they go back after what was typed since,
	// noticed, to discard again. Emptied of a refused send, what that send held goes too, and goes
	// back as it was sent, ahead of what was typed since.
	const discardEmptied = async (bot: string, ids: string[]) => {
		notice(bot, false);
		const failing = refused.current[bot];
		const emptied = failing && ids.includes(failing.id) ? failing : undefined;
		const dropped = new Set([...ids, ...(emptied?.takes ?? [])]);
		const shown = held.current[bot] ?? [];
		const back = shown.filter(({ id }) => dropped.has(id));
		if (emptied) fail(bot);
		hold(
			bot,
			shown.filter(({ id }) => !dropped.has(id)),
		);
		if (!back.length) return;
		const leaving = back.map(({ id }) => id);
		for (const id of leaving) discarding.current.set(id, bot);
		const heard = await discardUnsent(workspaceId, bot, leaving);
		for (const id of leaving) discarding.current.delete(id);
		if (heard) return letGo(bot, leaving);
		// The refused send goes back whole, unless another one did since or part of it is gone.
		const whole = emptied && !emptied.takes.some((id) => gone.current.has(id));
		if (whole && !refused.current[bot]) fail(bot, emptied);
		takeBack(bot, back);
	};
	useEffect(() => {
		if (!ready) return;
		const id = botId;
		const followed = followConversation(workspaceId, id, {
			following: () => shown.current.filter(unsettled).flatMap((exchange) => exchange.id ?? []),
			after: () => shown.current.flatMap((exchange) => exchange.id ?? []).at(-1),
			onEvent: (event) => {
				if (event.type === "site") keepSiteRequests(event.request);
				if (event.type === "sync" && event.siteRequests) keepSiteRequests(...event.siteRequests);
				// A bot created while the socket was down sent its member event to nobody.
				if (event.type === "sync" && event.members) joinTeam(...event.members);
				if (event.type === "sync" && event.deleted) dropBots(...event.deleted);
				if (event.type === "approval") keepApprovals(event.approval);
				if (event.type === "sync" && event.approvals) keepApprovals(...event.approvals);
				if (event.type === "task") keepTasks([event.task]);
				if (event.type === "sync" && event.tasks) keepTasks(event.tasks);
				if (event.type === "member") joinTeam(event.bot);
				// What Stop gave back, from this page or another, whether or not its answer came.
				if (event.type === "sync") takeStock(id, event.unsent ?? [], event.queue);
				if (event.type === "unsent") takeBack(id, event.unsent);
				if (event.type === "unsentTaken") letGo(id, event.ids);
				for (const key of tookIn(event)) {
					if (acked.current.has(key)) acked.current.set(key, true);
					else if (refused.current[id]?.id === key) {
						// Refused, by its answer, but the bot took it: what it held is gone, as sent.
						letGo(id, refused.current[id].takes);
						fail(id);
					}
				}
				changeExchanges(id, (all) => apply(all, event));
				// A turn that ended, or one that may have ended while the page was away or looked at
				// another bot, may have saved something to memory or shared it. Only a join right
				// after the page read the bot's memory with its conversation needn't read it again.
				const ended = event.type === "turn" && event.turn.status !== "running";
				const rejoined = event.type === "sync" && !fresh.current.delete(id);
				if (ended || rejoined) {
					void refreshMemory(id);
					void refreshShared();
				} else if (event.type === "turn" && sharesOf(event.turn).length) {
					// Shared as the turn runs: its card waits for Ditto's profile to have it.
					waitFor(event.turn.id, Promise.all([refreshShared(), refreshMemory(id)]));
				}
			},
			onLink: (link) => {
				setLinked({ bot: id, link });
				// A refused WebSocket upgrade hides its HTTP status, including a deleted bot's 404.
				if (link !== "live" && id !== ditto.id) void refreshDeleted();
			},
		});
		socket.current = followed;
		return () => {
			followed.close();
			// Closed before its first join: the next one reads the memory again.
			fresh.current.delete(id);
		};
	}, [
		ready,
		workspaceId,
		botId,
		changeExchanges,
		refreshMemory,
		refreshShared,
		waitFor,
		keepSiteRequests,
		keepApprovals,
		keepTasks,
		takeStock,
		takeBack,
		letGo,
		fail,
		joinTeam,
		dropBots,
		ditto.id,
		refreshDeleted,
	]);

	const changeRequest = async (request: BlockedSite, made: SiteAnswer | "undo") => {
		const changed = await changeSiteRequest(workspaceId, request, made, "conversation");
		if (changed.request) keepSiteRequests(changed.request);
		return "refused" in changed ? changed.refused : undefined;
	};

	/**
	 * The card of site request `asked`, which `exchange`'s turn raised, once its state is read. Each
	 * bot's page shows the requests its own turns raised.
	 */
	const siteRequestCard = (exchange: Exchange, asked: TurnSiteRequest) => {
		const request =
			exchange.id && siteRequests[requestKey({ bot: botId, task: exchange.id, host: asked.host })];
		if (!request) return null;
		return (
			<SiteRequest
				request={request}
				task={subjectOf(exchange)}
				sets={SITE_SET_CHOICES}
				onAnswer={(answer) => changeRequest(request, answer)}
				onUndo={() => changeRequest(request, "undo")}
				onReadList={(text) => readPastedList(workspaceId, request, text)}
			/>
		);
	};

	/** The card of approval request `id`, raised for `task`, once its state is read. */
	const approvalCard = (id: string, task: string) => {
		const approval = approvals[id];
		if (!approval) return null;
		return (
			<ApprovalRequest
				approval={approval}
				task={task}
				onAnswer={async (decision) => {
					const answered = await answerApproval(workspaceId, approval, decision, "conversation");
					if (answered.approval) keepApprovals(answered.approval);
					return "refused" in answered ? answered.refused : undefined;
				}}
			/>
		);
	};

	/** Settles what task `id`, or one under it, waits to hear about an action nobody could confirm. */
	const settleAction = async (id: string, answer: UncertainAnswer) => {
		const view = tasks.find((task) => task.id === id);
		const action = view && unsettledIn(view);
		if (!view || !action) return "This was already settled";
		const settled = await answerUncertain(workspaceId, action, answer, "conversation");
		if (settled.action) {
			const { action: now } = settled;
			// Applied to the task as it stands now, which the socket may have moved on meanwhile.
			setTasks((all) =>
				all.map((task) =>
					task.id === id
						? { ...task, actions: task.actions.map((each) => (each.id === now.id ? now : each)) }
						: task,
				),
			);
		}
		return settled.ok ? undefined : settled.refused;
	};

	const cancel = async (id: string) => {
		// Kept first: the socket can bring the cancelled task before the answer does.
		setCancelled((all) => [...all, id]);
		return cancelTask(workspaceId, id);
	};

	// While a turn waits on its connection, its card follows that connection's state.
	const waiting = exchanges.some(waits);
	useEffect(() => {
		if (!waiting) return;
		let active = true;
		const read = async () => {
			const latest = await readModelAccess();
			if (active && latest) setView(latest);
		};
		void read();
		const timer = setInterval(() => void read(), FOLLOW_MS);
		return () => {
			active = false;
			clearInterval(timer);
		};
	}, [waiting]);

	const stopAndTakeBack = async () => {
		const id = botId;
		// The turn this page shows running, so a Stop that lands late stops no turn started since.
		// One the bot named already is the bot's; one without an ID only just went.
		const shown = exchanges.filter((exchange) => exchange.status === "running");
		const turn = shown.filter((exchange) => exchange.id).at(-1) ?? shown.at(-1);
		const named = turn?.id ?? turn?.key;
		if (!named) return;
		takeBack(id, await stopTurn(workspaceId, id, named));
	};

	/**
	 * Sends `message` to the bot in view. A refused send that took messages back from Stop goes
	 * back into that bot's field, ahead of anything typed since; another shows as not sent.
	 */
	const send = async (message: string, steer = false) => {
		const id = botId;
		const key = crypto.randomUUID();
		const at = new Date().toISOString();
		// The field held what Stop gave back: the bot lets go of it once it takes this message.
		const taking = held.current[id] ?? [];
		const takes = taking.map((queued) => queued.id);
		for (const each of takes) sending.current.add(each);
		notice(id, false);
		// Sent, so the field doesn't take it back if the composer mounts again.
		hold(id, []);
		fail(id);
		changeExchanges(id, (all) => [
			...all,
			{ key, message, reply: "", status: "running", at, shares: [] },
		]);
		acked.current.set(key, false);
		const started = await startTurn(workspaceId, id, message, key, steer, takes);
		// An answer lost on the way back doesn't undo a send the socket saw the bot take.
		const took = Boolean(started) || acked.current.get(key) === true;
		acked.current.delete(key);
		for (const each of takes) {
			sending.current.delete(each);
			if (took) gone.current.add(each);
		}
		// Refused with what Stop gave back, the text goes back to the field, so it isn't shown twice.
		const restored = !took && taking.length > 0;
		changeExchanges(id, (all) => {
			if (restored) return all.filter((exchange) => exchange.key !== key);
			// The socket may have shown the turn already, and it knows best.
			if (all.some((exchange) => exchange.key === key && exchange.id)) return all;
			const turnId = started?.id;
			// A socket that rejoined meanwhile shows it under its ID alone.
			if (turnId && all.some((exchange) => exchange.id === turnId)) {
				return all.filter((exchange) => exchange.key !== key);
			}
			return all.map((exchange) =>
				exchange.key !== key
					? exchange
					: !started
						? { ...exchange, status: "refused" }
						: { ...exchange, id: turnId, status: started.queued ? "queued" : exchange.status },
			);
		});
		if (!restored) return;
		// Refused: the bot still keeps what the field held, so the field keeps it too, inside the
		// text the owner sent.
		const back = taking.filter((queued) => !gone.current.has(queued.id));
		const since = (held.current[id] ?? []).filter(
			(queued) => !back.some((each) => each.id === queued.id),
		);
		hold(id, [...back, ...since]);
		fail(id, { id: key, message, ahead: true, takes: back.map((queued) => queued.id) });
		if (back.length) notice(id, true);
	};

	const resume = async (exchange: Exchange, pair: Pair) => {
		if (!exchange.id) return;
		const refused = await resumeTurn(workspaceId, botId, exchange.id, pair);
		if (!refused) return;
		toast({
			id: "notice-resume",
			state: "error",
			message: "The turn didn’t resume",
			description: refused,
		});
	};

	const shareFailed = (message: string) =>
		toast({
			id: "notice-share",
			state: "error",
			message,
			description: "Ditto couldn’t be reached. Check your connection and try again.",
		});

	/**
	 * The card of preference `share` a turn shared, as things stand: in the shared profile, back
	 * in the bot's own memory, or on its way. Undefined once the preference is in neither.
	 */
	const cardOf = (exchange: Exchange, share: TurnShare): Card | undefined => {
		const turnId = exchange.id;
		if (!turnId) return undefined;
		const id = botId;
		if (sharing.has(turnId)) return { state: "pending", preference: share.text };
		const inProfile = sharedFacts.find((fact) => fact.id === share.factId && !fact.forgotten);
		if (inProfile) {
			return {
				state: "shared",
				preference: wording(inProfile),
				onView: () => openSheet(ditto.id, inProfile.id),
				onUndo: async () => {
					const undone = await unshareFact(workspaceId, inProfile.id);
					if (!undone) return shareFailed("The preference wasn’t taken back");
					// The bot's memory first, so the card goes straight to Share again.
					await refreshMemory(id);
					setSharedFacts(undone.facts);
					changeShare(id, turnId, share.factId, (was) => ({ ...was, returned: undone.returned }));
				},
			};
		}
		const back = session?.memory.find((fact) => fact.id === share.returned && !fact.forgotten);
		if (back) {
			return {
				state: "undone",
				preference: wording(back),
				onShareAgain: () => {
					const again = shareFact(workspaceId, id, back.id, turnId).then(async (factId) => {
						if (!factId) return shareFailed("The preference wasn’t shared");
						await Promise.all([refreshShared(), refreshMemory(id)]);
						changeShare(id, turnId, share.factId, () => ({
							factId,
							text: wording(back),
							from: back.id,
						}));
					});
					waitFor(turnId, again);
				},
			};
		}
		return undefined;
	};

	/** Changes share `factId` of turn `turnId` in bot `id`'s conversation as `edit` says. */
	const changeShare = (
		id: string,
		turnId: string,
		factId: string,
		edit: (share: TurnShare) => TurnShare,
	) =>
		changeExchanges(id, (all) =>
			all.map((each) =>
				each.id === turnId
					? {
							...each,
							shares: each.shares.map((share) => (share.factId === factId ? edit(share) : share)),
						}
					: each,
			),
		);

	/** The shared fact a reply followed, by its wording, for the caption's View. */
	const followedFact = (followed: Followed) =>
		sharedFacts.find((fact) => !fact.forgotten && wording(fact) === followed.text)?.id;

	// What happened to Ditto's tasks, each after the exchange it followed. One that came before the
	// oldest exchange shown waits for its page.
	const started = exchanges.filter((exchange) => exchange.status !== "queued");
	const updates =
		botId === ditto.id
			? tasks
					.flatMap((view) => updatesOf(view).map((update) => ({ ...update, root: view.id })))
					.map((update) => ({
						...update,
						after: started
							.filter((exchange) => Date.parse(exchange.at) <= Date.parse(update.at))
							.at(-1)?.key,
					}))
			: [];
	// The notice stays while the bot's field still holds what Stop gave back; a thread's field
	// never holds it.
	const shownUnsent = !inThread && noticed.has(botId) ? drafts[botId]?.length : undefined;
	// The bot's field takes back a refused send whole, and what Stop gave back that it didn't hold.
	const botFailed = failed[botId];
	const botDraft = useMemo(
		() =>
			botFailed
				? [
						botFailed,
						...(drafts[botId] ?? []).filter((queued) => !botFailed.takes.includes(queued.id)),
					]
				: drafts[botId],
		[botFailed, drafts, botId],
	);
	const openTasks =
		botId === ditto.id
			? tasks.map(taskOf).filter(
					(task) =>
						!isOver(task) ||
						(task.phase === "failed" && seenOpen.includes(task.id)) ||
						// Only a cancellation that went through: a refused one may have found it over.
						(task.phase === "cancelled" && cancelled.includes(task.id)),
				)
			: [];

	let messages: ReactNode;
	if (session) {
		messages = (
			<ConversationHistory
				greeting={botId === ditto.id}
				exchanges={started.map((exchange) => {
					const cards = exchange.shares.flatMap((share) => {
						const card = cardOf(exchange, share);
						return card ? [{ card, key: share.factId }] : [];
					});
					return {
						id: exchange.key,
						// In Ditto's conversation the task's notice brings the result, right above.
						message: exchange.result && botId === ditto.id ? undefined : exchange.message,
						caption: captionOf(exchange),
						following: updates
							.filter(({ after }) => after === exchange.key)
							.sort((a, b) => a.at.localeCompare(b.at))
							.map(({ id, at, task, approval, waits, root }) => (
								<MessageScrollerItem key={id} messageId={id}>
									<Conversation>
										<TaskNotice
											task={withDeleted(task)}
											time={sentAt(at).time}
											onAnswer={waits ? () => setTasksOpen(root) : undefined}
										/>
										{approval && approvalCard(approval.id, task.title)}
									</Conversation>
								</MessageScrollerItem>
							)),
						// The reply rides in `after`, with its caption and card, as it streams.
						replies: [],
						...sentAt(exchange.at),
						after: (
							<ExchangeAfter
								exchange={exchange}
								publications={published.marked(exchange.publications ?? [])}
								siteRequest={(asked) => siteRequestCard(exchange, asked)}
								approval={(asked) => approvalCard(asked.id, subjectOf(exchange))}
								name={name}
								onViewMemory={
									exchange.id && saved.has(exchange.id) ? () => openSheet(botId) : undefined
								}
								share={cards.map(({ card, key }) => (
									<ShareCard
										key={key}
										state={card.state}
										preference={card.preference}
										from={name}
										onView={card.onView ?? (() => openSheet(ditto.id))}
										onUndo={() => void card.onUndo?.()}
										onShareAgain={() => card.onShareAgain?.()}
									/>
								))}
								onViewProfile={(followed) => openSheet(ditto.id, followedFact(followed))}
								access={access}
								botPair={override ?? view.defaultPair ?? undefined}
								link={link}
								onRetry={() => socket.current?.retry()}
								onResume={(pair) => void resume(exchange, pair)}
								onCheck={async (connectionId) => {
									await checkConnection(connectionId);
									const latest = await readModelAccess();
									if (latest) setView(latest);
								}}
							/>
						),
					};
				})}
				hasEarlier={earlier !== null}
				loadingEarlier={loadingEarlier === botId}
				onLoadEarlier={onLoadEarlier}
				earlierFailed={earlierFailed === botId}
				onRetryEarlier={retryEarlier}
				highlight={jumped ?? rung}
			>
				<Jumper to={jumped} />
				<ReadingPlace
					bot={botId}
					newest={exchanges.at(-1)?.key}
					places={places.current}
					restore={!jump}
				/>
				{exchanges
					.filter((exchange) => exchange.status === "queued")
					.map((exchange) => (
						<MessageScrollerItem key={exchange.key} messageId={exchange.key} scrollAnchor>
							<Conversation>
								<QueuedBubble
									onSteer={
										running && exchange.id && !exchange.steering
											? () => void steerQueued(workspaceId, botId, exchange.id ?? "")
											: undefined
									}
								>
									{exchange.message}
								</QueuedBubble>
							</Conversation>
						</MessageScrollerItem>
					))}
			</ConversationHistory>
		);
	} else {
		messages = (
			<Opening name={name} failed={failedOpen === botId} onRetry={() => setFailedOpen(undefined)} />
		);
	}

	return (
		<WorkspaceView
			account={account}
			workspace={{ ...workspace, computer: computer.running ? "running" : "stopped" }}
			screen={
				computer.running ? (
					<LiveScreen
						workspaceId={workspaceId}
						place={threads.thread?.id ?? botId}
						bots={threads.thread?.members.map(({ id }) => id) ?? [botId]}
						team={everyone}
						onOpenBot={(id) => show({ bot: id })}
						{...computer}
					/>
				) : undefined
			}
			sidebarPinned={sidebarPinned}
			panelOpen={panel === "computer"}
			// The panel rides in the URL so a refresh keeps it, without filling history.
			onPanelOpenChange={(open) => {
				// It opens on the computer, whatever it showed last.
				if (open) setFilesOpen(false);
				void navigate({ to: "/", search: open ? { panel: "computer" } : {}, replace: true });
			}}
			onOpenFiles={() => setFilesOpen(true)}
			panelView={
				filesOpen ? (
					<FilesPanel
						files={published.files}
						failed={published.failed}
						onRetry={() => void published.refresh()}
						onBack={() => setFilesOpen(false)}
						onDelete={async ({ link, name }) => {
							const gone = await published.remove(link);
							if (gone)
								toast({ id: "file-deleted", state: "success", message: `${name} is deleted` });
							return gone;
						}}
					/>
				) : undefined
			}
			onSignOut={() => void signOut()}
			bots={bots}
			activeBot={specialist?.id}
			onSelectBot={(id) => show({ bot: id })}
			threads={threads.links}
			desk={{
				...desk.link,
				open: desk.link.open && page !== "timeline",
				onOpen: () => show("desk"),
			}}
			timeline={{ open: page === "timeline", onOpen: () => show("timeline") }}
			main={
				page === "timeline" ? (
					<LiveTimeline
						workspaceId={workspaceId}
						owner={account}
						team={everyone}
						onOpenBot={(id) => show({ bot: id })}
						onOpenThread={threads.links.onSelect}
					/>
				) : (
					desk.main
				)
			}
			onCreateBot={async (order) => {
				const made = await createBot(workspaceId, order);
				if (made && "id" in made) joinTeam(made);
				return made;
			}}
			composer={threads.thread ? (threads.thread.members.length ? "ready" : "no-bots") : composer}
			onSend={(message) => void (inThread ? threads.send(message) : send(message))}
			onSteer={inThread ? undefined : (message) => void send(message, true)}
			draft={inThread ? threads.draft : botDraft}
			maxLength={inThread ? THREAD_MESSAGE_LENGTH : MESSAGE_LENGTH}
			onDiscard={inThread ? undefined : (ids) => void discardEmptied(botId, ids)}
			onStop={() => void stopAndTakeBack()}
			// A thread's panel has its members, and no settings of a bot's.
			onOpenBotSettings={inThread ? undefined : () => setSettingsOpen(botId)}
			botSettings={
				<>
					<BotSettings
						name={name}
						role={specialist ? specialist.role : "Chief of Staff"}
						face={faceOf(botId)}
						access={access}
						defaultPair={view.defaultPair ?? undefined}
						override={override}
						onOverrideChange={(pair) => void changeOverride(pair)}
						open={settingsOpen === botId}
						onOpenChange={(open) => setSettingsOpen(open ? botId : undefined)}
						onDelete={
							specialist &&
							(() =>
								setDeleting((was) => ({
									bot: { id: specialist.id, name: specialist.name },
									asked: (was?.asked ?? 0) + 1,
								})))
						}
					/>
					{deleting && !isDeleted(deleting.bot.id) && (
						<LiveDeleteBot
							key={deleting.asked}
							workspaceId={workspaceId}
							bot={deleting.bot}
							onDeleted={(bot) => {
								dropBots(bot);
								setSettingsOpen(undefined);
								show({ bot: undefined });
							}}
						/>
					)}
					<BotMemorySheet
						name={nameOf(sheet.bot)}
						face={faceOf(sheet.bot)}
						memory={memory}
						shared={sheet.bot === ditto.id ? shared : undefined}
						at={sheet.at}
						onShowSource={showMessage}
						open={sheet.open && !isDeleted(sheet.bot)}
						onOpenChange={(open) => setSheet((was) => ({ ...was, open }))}
					/>
					{threads.sheets}
				</>
			}
			panelActions={
				threads.panelActions ?? <MemoryButton name={name} onClick={() => openSheet(botId)} />
			}
			overlay={
				!inThread &&
				exchanges.length > 0 && (
					<>
						<FindJumper stop={stop} />
						<ConversationFind
							name={name}
							query={query}
							onQueryChange={(text) => setFinding({ bot: botId, query: text })}
							status={found.status}
							results={results}
							onRetry={found.retry}
							onReveal={reveal}
							onClose={dropReveal}
						/>
					</>
				)
			}
			dock={
				shownUnsent || openTasks.length > 0 ? (
					<div className="flex flex-col items-center gap-2">
						{shownUnsent && (
							<UnsentNotice name={name} count={shownUnsent} onDismiss={() => void dismiss(botId)} />
						)}
						{openTasks.length > 0 && (
							<TaskPill
								tasks={openTasks.map(withDeleted)}
								open={tasksOpen}
								onOpenChange={(open) => {
									if (open) setCancelled([]);
									// Closed again, the owner has looked at what failed: it goes.
									const failed = openTasks.filter(({ phase }) => phase === "failed");
									if (!open && failed.length) {
										setSeenOpen((all) =>
											all.filter((id) => !failed.some((task) => task.id === id)),
										);
									}
									setTasksOpen(open);
								}}
								onCancel={cancel}
								onAnswer={settleAction}
							/>
						)}
					</div>
				) : undefined
			}
			messages={threads.messages ?? messages}
		/>
	);
}

/**
 * What follows the owner's message in an exchange: the reply, how it ended, its interruption.
 * Each message the owner steered in sits in the reply where the bot read it, and each site
 * request the turn raised where it was asked, so what the bot said
 * after the owner answered follows its card. A running reply this page lost the socket to says
 * so under it.
 */
function ExchangeAfter({
	exchange,
	publications,
	siteRequest,
	approval,
	name,
	onViewMemory,
	share,
	onViewProfile,
	access,
	botPair,
	link,
	onRetry,
	onResume,
	onCheck,
}: {
	exchange: Exchange;
	/** The files it published, each with whether the owner has deleted it. */
	publications: ComponentProps<typeof PublishedFiles>["files"];
	/** The card of a site request the turn raised. */
	siteRequest: (asked: TurnSiteRequest) => ReactNode;
	/** The card of an approval request the turn raised. */
	approval: (asked: TurnApproval) => ReactNode;
	/** The bot's name, for the receipt of what the turn saved, a lost reply's and a steer's caption. */
	name: string;
	/** Opens the bot's memory; given only when the turn saved something to it. */
	onViewMemory?: () => void;
	/** The card of a preference the turn shared with the team. */
	share?: ReactNode;
	/** Opens Ditto's memory at a shared preference the reply followed. */
	onViewProfile: (followed: Followed) => void;
	access: ModelAccess;
	/** The pair the bot would start a turn on now: its override, else the default. */
	botPair: Pair | undefined;
	link: ReplyLink;
	onRetry: () => void;
	onResume: (pair: Pair) => void;
	onCheck: (connectionId: string) => Promise<void>;
}) {
	const ended = ENDED[exchange.status];
	const cut = exchange.status === "running" && link !== "live";
	const done = exchange.status !== "running";
	// Each request's card where the bot asked, site and approval requests alike.
	const asked = [
		...(exchange.siteRequests ?? []).map((each) => ({
			at: each.at,
			key: `site:${each.host}`,
			card: () => siteRequest(each),
		})),
		...(exchange.approvals ?? []).map((each) => ({
			at: each.at,
			key: `approval:${each.id}`,
			card: () => approval(each),
		})),
		// Each message the owner steered in, where the bot read it.
		...(exchange.steered ?? []).map((each: TurnSteer) => ({
			at: each.at,
			key: `steer:${each.id}`,
			card: () => <SteeredBubble name={name}>{each.message}</SteeredBubble>,
		})),
	].sort((a, b) => a.at - b.at);
	// The reply up to each request, then the rest after the last.
	const pieces = asked.map((each, index) => ({
		asked: each,
		text: exchange.reply.slice(asked[index - 1]?.at ?? 0, each.at),
	}));
	const rest = exchange.reply.slice(asked.at(-1)?.at ?? 0);
	return (
		<>
			{pieces.map((piece) => (
				<Fragment key={piece.asked.key}>
					{piece.text && (
						<ConversationBubble>
							<ConversationContent className="whitespace-pre-line">
								{piece.text}
							</ConversationContent>
						</ConversationBubble>
					)}
					{piece.asked.card()}
				</Fragment>
			))}
			{(rest || ended || cut) && (
				<ConversationBubble aria-busy={exchange.status === "running"}>
					{rest && (
						<ConversationContent className="whitespace-pre-line">{rest}</ConversationContent>
					)}
					{ended && <span className="ps-1 text-caption text-muted-foreground">{ended}</span>}
					{cut && <ReplyConnection link={link} name={name} onRetry={onRetry} />}
				</ConversationBubble>
			)}
			<PublishedFiles files={publications} />
			{onViewMemory && done && <MemoryReceipt name={name} onView={onViewMemory} />}
			{done &&
				exchange.followed?.map((followed) => (
					<ProfileCaption
						key={followed.text}
						how={followed.how}
						onView={() => onViewProfile(followed)}
					/>
				))}
			{share}
			{exchange.interruption && exchange.pair && (
				<InterruptionCard
					access={access}
					// Carried on once it runs again, on its own pair or the one it was resumed on.
					interruption={
						exchange.status === "interrupted"
							? waitingOn(access, exchange.pair, exchange.interruption)
							: "Settled"
					}
					turnPair={exchange.pair}
					defaultPair={botPair}
					onResume={onResume}
					onCheck={() => onCheck(exchange.pair?.connectionId ?? "")}
				/>
			)}
		</>
	);
}

/** A bot's conversation on its way, the first time the owner opens it, or why it didn't open. */
function Opening({
	name,
	failed,
	onRetry,
}: {
	name: string;
	failed: boolean;
	onRetry: () => void;
}) {
	return (
		<MessageScrollerItem messageId="opening">
			{failed ? (
				<p role="alert" className="text-center text-caption text-pretty text-muted-foreground">
					{name}’s conversation didn’t open.{" "}
					<Button variant="link" size="xs" className="h-auto px-0 align-baseline" onClick={onRetry}>
						Try again
					</Button>
				</p>
			) : (
				<div aria-busy className="flex flex-col gap-1">
					<span className="sr-only" role="status">
						Opening {name}’s conversation
					</span>
					<Skeleton className="h-10 w-2/5 self-end rounded-2xl" />
					<Skeleton className="h-16 w-3/5 rounded-2xl" />
				</div>
			)}
		</MessageScrollerItem>
	);
}

/**
 * What an interrupted turn waits on: its connection as it is now, which a probe may have
 * changed since (an outage found to be a refused key), or what stopped it.
 */
function waitingOn(
	access: ModelAccess,
	pair: Pair,
	stoppedBy: Exclude<Interruption, "Settled">,
): Exclude<Interruption, "Settled"> {
	const state = access.connections.find((each) => each.id === pair.connectionId)?.state;
	return state === "Throttled" || state === "Unavailable" || state === "ReconnectNeeded"
		? state
		: stoppedBy;
}

/** Scrolls the conversation to the exchange `to`, once it is shown. */
function Jumper({ to }: { to?: string }) {
	const { scrollToMessage } = useMessageScroller();
	useEffect(() => {
		if (!to) return;
		const frame = requestAnimationFrame(() =>
			scrollToMessage(to, { align: "center", behavior: "smooth" }),
		);
		return () => cancelAnimationFrame(frame);
	}, [to, scrollToMessage]);
	return null;
}

/**
 * Keeps where the owner was reading bot `bot`'s conversation in `places`, by the first exchange
 * in view while the newest one, `newest`, is out of view, and returns there when they come back
 * to it (`restore`, unless something else is opening it at an exchange).
 */
function ReadingPlace({
	bot,
	newest,
	places,
	restore,
}: {
	bot: string;
	newest: string | undefined;
	places: Map<string, string>;
	restore: boolean;
}) {
	const { scrollToMessage } = useMessageScroller();
	const { visibleMessageIds } = useMessageScrollerVisibility();
	// Read from what is in view: the scroller may still count itself as following the end.
	const away = newest !== undefined && !visibleMessageIds.includes(newest);
	// Where the owner left this conversation, until the scroller has been taken back there.
	const arrival = useRef(restore ? places.get(bot) : undefined);
	useEffect(() => {
		const to = arrival.current;
		if (!to) return;
		const frame = requestAnimationFrame(() => {
			scrollToMessage(to, { align: "start", behavior: "instant" });
			arrival.current = undefined;
		});
		return () => cancelAnimationFrame(frame);
	}, [scrollToMessage]);
	const first = visibleMessageIds[0];
	useEffect(() => {
		if (arrival.current) return;
		if (away && first) places.set(bot, first);
		else places.delete(bot);
	}, [bot, places, first, away]);
	return null;
}

function Failed() {
	const router = useRouter();
	const [retrying, setRetrying] = useState(false);
	return (
		<WorkspaceFailed
			retrying={retrying}
			onRetry={() => {
				setRetrying(true);
				void router.invalidate().finally(() => setRetrying(false));
			}}
		/>
	);
}
