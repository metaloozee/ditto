import { useMessageScroller, useMessageScrollerVisibility } from "@shadcn/react/message-scroller";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import {
	type ComponentProps,
	Fragment,
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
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
	TurnAppUse,
	TurnApproval,
	TurnShare,
	TurnSiteRequest,
	TurnStatus,
	TurnSteer,
} from "#/bot-rpc.ts";
import { awaitsCommand, MESSAGE_LENGTH, searched, sharesOf, staysInItsThread } from "#/bot-rpc.ts";
import {
	AppApprovalRequest,
	MissingApp,
	ReconnectRequest as ReconnectCard,
} from "#/components/app-requests.tsx";
import { AppUseChip } from "#/components/app-use.tsx";
import { ApprovalRequest } from "#/components/approval-request.tsx";
import { BotMemorySheet, memoryCount, MemoryPanel } from "#/components/bot-memory.tsx";
import type { PanelTab } from "#/components/computer-panel.tsx";
import {
	ConversationFind,
	type FindResult,
	type FindStatus,
	UNDER_BAR,
} from "#/components/conversation-find.tsx";
import {
	ConversationHistory,
	type HistoryExchange,
	ReplyConnection,
	sentAt,
	type ReplyLink,
} from "#/components/conversation-history.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { FilesPanel } from "#/components/files-panel.tsx";
import { IncludedInterruption, includedStop } from "#/components/included-models.tsx";
import { LiveApps } from "#/components/live-apps.tsx";
import { LiveBotApps } from "#/components/live-bot-apps.tsx";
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
import { toast } from "#/components/ui/toast.tsx";
import { ReplyBubble, ReplyEnded } from "#/components/work-status.tsx";
import { MessagesSkeleton, WorkspacePending } from "#/components/workspace-pending.tsx";
import {
	DOCKED,
	type Draft,
	listNames,
	type TeamBot,
	WorkspaceFailed,
	WorkspaceView,
} from "#/components/workspace.tsx";
import { useAppTrouble } from "#/hooks/use-app-trouble.ts";
import {
	found as foundFact,
	shown as shownFact,
	useBotMemory,
	useMemoryChanges,
} from "#/hooks/use-bot-memory.ts";
import { useDesk } from "#/hooks/use-desk.tsx";
import { usePolling } from "#/hooks/use-polling.ts";
import { usePublishedFiles } from "#/hooks/use-published-files.ts";
import { useReconnectReturn } from "#/hooks/use-reconnect-return.ts";
import { useVisible } from "#/hooks/use-visible.ts";
import { approvalOf } from "#/lib/app-changes.ts";
import { answerApproval, type Decision } from "#/lib/approvals.ts";
import { type AppUse, CONNECT_OUTCOMES, type ConnectReturn } from "#/lib/apps.ts";
import { useSignOut } from "#/lib/auth-client.ts";
import { isUnseen, markSeen, shownActivity } from "#/lib/bot-activity.ts";
import { chooseBotOverride, getBot, type OpenedBot } from "#/lib/bot-model.ts";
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
import {
	canMessage,
	type Interruption,
	type ModelAccess,
	offersPair,
	ownPair,
	pairLabel,
	pairModel,
	type Pair,
	samePair,
} from "#/lib/model-access.ts";
import type { FaultState } from "#/lib/model-connections.ts";
import { declineReconnect, leaveToReconnect } from "#/lib/reconnects.ts";
import { changeSiteRequest, readPastedList, requestKey } from "#/lib/site-requests.ts";
import { type StreamedReplies, streamedReplies } from "#/lib/streamed-replies.ts";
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
import { getSidebarPinned, openHome } from "#/lib/workspace.ts";
import {
	type ActionApproval,
	type AnsweredVia,
	answeredViaSchema,
	type BlockedSite,
	type ReconnectRequest,
	type Member,
	type SiteAnswer,
	type TaskView,
	THREAD_MESSAGE_LENGTH,
} from "#/workspace-rpc.ts";

type HomeSearch = {
	panel?: "computer";
	view?: "timeline" | "apps";
	askedBy?: string;
	via?: AnsweredVia;
} & Partial<Pick<ConnectReturn, "app" | "outcome">>;

function appReturn(search: Record<string, unknown>): Partial<HomeSearch> {
	const { app, outcome } = connectReturn(search);
	return { ...(app && { app }), ...(outcome && { outcome }) };
}

function askedReturn({ askedBy, ...search }: Record<string, unknown>): Partial<HomeSearch> {
	const { outcome } = connectReturn(search);
	const via = answeredViaSchema.safeParse(search.via).data;
	return outcome && via && typeof askedBy === "string" ? { outcome, askedBy, via } : {};
}

function connectReturn({ app, outcome }: Record<string, unknown>): Partial<ConnectReturn> {
	const ended = CONNECT_OUTCOMES.find((each) => each === outcome);
	return ended ? { outcome: ended, ...(typeof app === "string" && { app }) } : {};
}

export const Route = createFileRoute("/_account/")({
	validateSearch: (search): HomeSearch => ({
		...(search.panel === "computer" && { panel: "computer" }),
		...(search.view === "timeline" && { view: "timeline" }),
		...(search.view === "apps" && { view: "apps", ...appReturn(search) }),
		...(!search.view && askedReturn(search)),
	}),
	shouldReload: false,
	loader: async () => {
		const [{ workspace, bot }, access] = await Promise.all([openHome(), getModelAccess()]);
		return { workspace, access, bot, sidebarPinned: getSidebarPinned() };
	},
	pendingComponent: WorkspacePending,
	errorComponent: Failed,
	component: Home,
});

const FOLLOW_MS = 5000;
const SEEN_RETRY_MS = 5000;

const FIND_DELAY_MS = 250;

const RING_MS = 1800;

interface Exchange {
	key: string;
	id?: string;
	sent?: string;
	message: string;
	assignment?: Turn["assignment"];
	result?: Turn["result"];
	thread?: Turn["thread"];
	reply: string;
	status: TurnStatus | "refused" | "queued";
	isAwaitingCommand?: boolean;
	at: string;
	pair?: Turn["pair"];
	interruption?: Turn["interruption"];
	shares: TurnShare[];
	followed?: Followed[];
	siteRequests?: Turn["siteRequests"];
	approvals?: Turn["approvals"];
	uncertain?: Turn["uncertain"];
	reconnects?: Turn["reconnects"];
	steered?: Turn["steered"];
	steering?: boolean;
	publications?: Turn["publications"];
	apps?: Turn["apps"];
	missingApp?: Turn["missingApp"];
	work?: Turn["work"];
	aside?: Turn["aside"];
	problem?: string;
}

interface Session {
	exchanges: Exchange[];
	earlier: number | null;
	override: Pair | undefined;
	memory: Fact[];
}

const ENDED: Partial<Record<Exchange["status"], string>> = {
	stopped: "Stopped",
	failed: "The model stopped answering",
	refused: "Not sent",
};

const waits = (exchange: Exchange) =>
	exchange.status === "interrupted" || exchange.status === "queued";

const isWorking = (exchange: Exchange) =>
	exchange.status === "running" || exchange.isAwaitingCommand === true;

const unsettled = (exchange: Exchange) =>
	exchange.status === "running" || exchange.status === "paused" || waits(exchange);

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
	isAwaitingCommand: turn.status === "paused" && awaitsCommand(turn),
	at: turn.startedAt,
	pair: turn.pair,
	interruption: turn.interruption,
	shares: sharesOf(turn),
	followed: turn.followed,
	siteRequests: turn.siteRequests,
	approvals: turn.approvals,
	uncertain: turn.uncertain,
	reconnects: turn.reconnects,
	steered: turn.steered,
	publications: turn.publications,
	apps: turn.apps,
	missingApp: turn.missingApp,
	work: turn.work,
	aside: turn.aside,
	problem: turn.problem,
});

function usedAt({ phase, at }: TurnAppUse): string {
	const { day, time } = sentAt(at);
	if (phase !== "earlier" || day === "Today") return time;
	return `${day === "Yesterday" ? "yesterday" : day}, ${time}`;
}

const appUseOf = (use: TurnAppUse, isRunning: boolean): AppUse => ({
	...use,
	kind: use.kind ?? "read",
	at: usedAt(use),
	...(use.phase === "working" &&
		!isRunning && {
			phase: "failed",
			problem:
				use.kind === "change"
					? `${use.app.name} never said whether this went through`
					: `${use.app.name} wasn’t read to the end`,
		}),
});

const subjectOf = ({ result, assignment, message }: Exchange) =>
	(result ?? assignment)?.title ?? message;

function captionOf({ result, assignment, thread }: Exchange): string | undefined {
	if (result) return `${result.stalled ? "Update" : "Result"} from ${result.from.name}`;
	if (assignment) return `Task from ${assignment.from.name}`;
	if (!thread) return undefined;
	const where = thread.name ?? listNames(thread.members.map(({ name }) => name));
	if (thread.catchUpFor) return `Earlier in ${where}`;
	return `${thread.from === "owner" ? "You" : thread.from.name} in ${where}`;
}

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

const isShown = (shown: Exchange, stored: Exchange) =>
	(stored.id !== undefined && shown.id === stored.id) ||
	(stored.sent !== undefined && shown.key === stored.sent);

const prepend = (loaded: Exchange[], shown: Exchange[]) => [
	...loaded.filter((each) => !shown.some((other) => other.id === each.id)),
	...shown,
];

function arrived(history: History, pending: Pending): Exchange[] {
	const unfinished = pending.turns.find((turn) => turn.id === pending.unfinished);
	const turns =
		unfinished && !history.turns.some((turn) => turn.id === unfinished.id)
			? [...history.turns, unfinished]
			: history.turns;
	return [...turns.map(fromTurn), ...pending.queue.map(fromQueued)];
}

const opened = (bot: OpenedBot): Session => ({
	exchanges: arrived(bot.history, bot.pending),
	earlier: bot.history.earlier,
	override: bot.override ?? undefined,
	memory: bot.memory,
});

function place(exchanges: Exchange[], exchange: Exchange, key?: string): Exchange[] {
	const index = exchanges.findIndex(
		(each) => isShown(each, exchange) || (key !== undefined && each.key === key),
	);
	if (index === -1) return [...exchanges, exchange];
	return exchanges.map((each, at) => (at === index ? { ...exchange, key: each.key } : each));
}

function tookIn(event: ConversationEvent): string[] {
	if (event.type === "turn" || event.type === "queued") return event.key ? [event.key] : [];
	if (event.type !== "sync") return [];
	return [...event.turns, ...event.queue].flatMap(({ key }) => key ?? []);
}

function apply(exchanges: Exchange[], event: ConversationEvent): Exchange[] {
	switch (event.type) {
		case "turn": {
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
		case "sync": {
			const stored = [...event.turns.map(fromTurn), ...event.queue.map(fromQueued)];
			const shown = exchanges.flatMap((exchange) => {
				const found = stored.find((each) => isShown(exchange, each));
				if (!found && exchange.status === "queued" && exchange.id) return [];
				return [found ? { ...found, key: exchange.key } : exchange];
			});
			const added = stored
				.filter((each) => !exchanges.some((exchange) => isShown(exchange, each)))
				.sort((a, b) => a.at.localeCompare(b.at));
			return [...shown, ...added];
		}
		case "delta":
		case "site":
		case "approval":
		case "reconnect":
		case "task":
		case "member":
		case "unsentTaken":
			return exchanges;
	}
}

const wording = (fact: Fact) => fact.versions.at(-1)?.text ?? "";

interface Card {
	state: ShareState;
	preference: string;
	onView?: () => void;
	onUndo?: () => Promise<void>;
	onShareAgain?: () => void;
}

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

const NO_EXCHANGES: Exchange[] = [];
const NO_FACTS: Fact[] = [];

function without<T>(all: Record<string, T>, key: string): Record<string, T> {
	return Object.fromEntries(Object.entries(all).filter(([each]) => each !== key));
}

type Refused = Draft & { takes: string[] };

function Home() {
	const { account } = Route.useRouteContext();
	const { workspace, access: loaded, bot: first, sidebarPinned } = Route.useLoaderData();
	const { panel, view: page, app: returnedApp, outcome, askedBy, via } = Route.useSearch();
	const [cameBackTo] = useState(via);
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
	const accessReads = useRef({ started: 0, shown: 0 });
	const refreshAccess = useCallback(async () => {
		const read = ++accessReads.current.started;
		const latest = await readModelAccess();
		if (!latest || read < accessReads.current.shown) return;
		accessReads.current.shown = read;
		setView(latest);
	}, []);

	const [team, setTeam] = useState(first.team);
	const joinTeam = useCallback((...members: Member[]) => {
		setTeam((all) => {
			const added = members.filter(
				({ id }, at) =>
					!all.some((member) => member.id === id) &&
					members.findIndex((member) => member.id === id) === at,
			);
			return added.length ? [...all, ...added] : all;
		});
	}, []);
	const [deleted, setDeleted] = useState(first.deleted);
	const isDeleted = (id: string | undefined) => deleted.some((bot) => bot.id === id);
	const bots: TeamBot[] = team
		.filter(({ id }) => id !== ditto.id && !isDeleted(id))
		.map((member) => ({
			id: member.id,
			name: member.name,
			role: member.role,
			face: <DittoMark bot={member.name} still />,
		}));
	const nameOf = (id: string) =>
		[...team, ...deleted].find((member) => member.id === id)?.name ?? ditto.name;
	const faceOf = (id: string) =>
		bots.find((bot) => bot.id === id)?.face ?? <DittoMark bot={nameOf(id)} still />;
	const [activeBot, setActiveBot] = useState(askedBy);
	const specialist = bots.find((bot) => bot.id === activeBot);
	const botId = specialist?.id ?? ditto.id;
	const name = specialist?.name ?? ditto.name;

	const [sessions, setSessions] = useState<Record<string, Session>>(() => ({
		[ditto.id]: opened(first),
	}));
	const [replies] = useState(streamedReplies);
	const dropBots = useCallback(
		(...gone: Member[]) => {
			if (!gone.length) return;
			for (const { id } of gone) replies.forget(id);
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
		},
		[replies],
	);
	const refreshDeleted = useCallback(async () => {
		dropBots(...(await readDeletedBots(workspaceId)));
	}, [workspaceId, dropBots]);
	const session = sessions[botId];
	const exchanges = session?.exchanges ?? NO_EXCHANGES;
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
	useReconnectReturn(askedBy ? outcome : undefined);
	const [deleting, setDeleting] = useState<{ bot: Member; asked: number }>();
	const [sharedFacts, setSharedFacts] = useState(first.shared);

	const [failedOpen, setFailedOpen] = useState<string>();
	const opening = useRef(new Set<string>());
	const fresh = useRef(new Set([ditto.id]));
	const ready = Boolean(session);
	const inView = useRef(botId);
	useLayoutEffect(() => {
		inView.current = botId;
	}, [botId]);
	const openConversation = (id: string) => {
		if (sessions[id] || opening.current.has(id)) return;
		opening.current.add(id);
		void getBot({ data: { workspaceId, botId: id } }).then(
			(bot) => {
				opening.current.delete(id);
				if (inView.current === id) fresh.current.add(id);
				setSessions((all) => (all[id] ? all : { ...all, [id]: opened(bot) }));
				setSharedFacts(bot.shared);
				dropBots(...bot.deleted);
				setTeam((all) => [
					...bot.team,
					...all.filter(({ id: kept }) => !bot.team.some((member) => member.id === kept)),
				]);
			},
			() => {
				opening.current.delete(id);
				if (inView.current === id) setFailedOpen(id);
				void refreshDeleted();
			},
		);
	};
	useEffect(() => {
		if (!ready && failedOpen !== botId) openConversation(botId);
	});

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

	const [sheet, setSheet] = useState<{ bot: string; at?: string; open: boolean }>({
		bot: ditto.id,
		open: false,
	});
	const sheetSession = sessions[sheet.bot];
	const exchangeOf = (turnId: string) =>
		sheetSession?.exchanges.find((each) => each.id === turnId)?.key ?? turnId;
	const changes = useMemoryChanges();
	const memory = useBotMemory({
		changes,
		path: botMemoryPath(workspaceId, sheet.bot),
		name: nameOf(sheet.bot),
		facts: sheetSession?.memory ?? NO_FACTS,
		onFacts: (facts) => change(sheet.bot, () => ({ memory: facts })),
		exchangeOf,
	});
	const ownMemory = useBotMemory({
		changes,
		path: botMemoryPath(workspaceId, botId),
		name: nameOf(botId),
		facts: session?.memory ?? NO_FACTS,
		onFacts: (facts) => change(botId, () => ({ memory: facts })),
		exchangeOf: (turnId) => exchanges.find((each) => each.id === turnId)?.key ?? turnId,
	});
	const sharedFrom = (exchange: string) =>
		sharedFacts.find((fact) => fact.source.kind === "message" && fact.source.turnId === exchange)
			?.shared?.by.id;
	const shared = useBotMemory({
		changes,
		path: sharedProfilePath(workspaceId),
		name: ditto.name,
		facts: sharedFacts,
		onFacts: setSharedFacts,
		exchangeOf: (turnId) => (isDeleted(sharedFrom(turnId)) ? undefined : exchangeOf(turnId)),
	});
	const ownShared = botId === ditto.id ? shared : undefined;
	const remembered = memoryCount(ownMemory, ownShared);
	const [tab, setTab] = useState<{ id: PanelTab["id"]; at?: string; asked: number }>({
		id: "files",
		asked: 0,
	});
	const openSheet = (bot: string, at?: string) => {
		if (panel === "computer" && bot === botId && !threads.thread)
			setTab((was) => ({ id: "memory", at, asked: was.asked + 1 }));
		else setSheet({ bot, at, open: true });
	};
	const saved = new Set(
		(session?.memory ?? NO_FACTS)
			.filter((fact) => !fact.forgotten)
			.map((fact) => fact.source.turnId),
	);

	const places = useRef(new Map<string, Place>());
	const select = (id: string | undefined) => {
		setActiveBot(id === ditto.id ? undefined : id);
		setTab(({ id, asked }) => ({ id, asked }));
	};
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

	const [jump, setJump] = useState<{ bot: string; key: string }>();
	const jumped =
		jump?.bot === botId
			? exchanges.find((each) => each.key === jump.key || each.id === jump.key)?.key
			: undefined;
	const showMessage = (exchange: string, remembering = sheet.bot) => {
		const bot = sharedFrom(exchange) ?? remembering;
		setSheet((was) => ({ ...was, open: false }));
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

	const running = exchanges.some(isWorking);
	const queueing =
		exchanges.some(waits) || access.connections.some((each) => each.fault === "Throttled");
	const pair = override ?? view.defaultPair;
	const composer: ComposerMode = !session
		? "opening"
		: running
			? "running"
			: (pair && canMessage(access) && offersPair(access, pair)) || queueing
				? "ready"
				: "no-model";

	const [loadingEarlier, setLoadingEarlier] = useState<string>();
	const [earlierFailed, setEarlierFailed] = useState<string>();
	const loadEarlier = (again = false) => {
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
	};

	useEffect(() => {
		if (!jump || jump.bot !== botId || !ready || jumped) return;
		if (earlier === null) setJump(undefined);
		else loadEarlier();
	}, [jump, botId, ready, jumped, earlier, loadEarlier]);
	const onLoadEarlier = () => loadEarlier();
	const retryEarlier = () => loadEarlier(true);
	useEffect(() => {
		if (!jumped) return;
		const timer = window.setTimeout(() => setJump(undefined), 1800);
		return () => window.clearTimeout(timer);
	}, [jumped]);

	const [finding, setFinding] = useState<{ bot: string; query: string }>();
	const [findIsOpen, setFindIsOpen] = useState(false);
	const findBar = useCallback(() => {
		setFindIsOpen(true);
		return () => setFindIsOpen(false);
	}, []);
	const query = finding?.bot === botId ? finding.query : "";
	const found = useFound(workspaceId, botId, query, botId === ditto.id);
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
	const [rung, setRung] = useState<string>();
	const [stop, setStop] = useState<{ key: string; at: number }>();
	const fade = useRef<number>(undefined);
	useEffect(() => () => window.clearTimeout(fade.current), []);
	const seen = useRef({ botId, exchanges, earlier, messages: found.messages, sharedFrom });
	useLayoutEffect(() => {
		seen.current = { botId, exchanges, earlier, messages: found.messages, sharedFrom };
		if (replies.held()) {
			replies.settle(
				exchanges.flatMap((each) => (each.status === "running" ? [] : (each.id ?? []))),
			);
		}
	});
	const revealed = useRef(0);
	const findJump = useRef<{ bot: string; key: string }>(undefined);
	const dropReveal = useCallback(() => {
		revealed.current += 1;
		const started = findJump.current;
		findJump.current = undefined;
		if (started) setJump((now) => (now === started ? undefined : now));
	}, []);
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
			const exchange = loaded.find((each) => each.id === turnId || each.key === turnId);
			if (exchange) return ring(exchange.key);
			if (before === null) return;
			const position = messages.find((message) => message.turnId === turnId)?.position;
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

	const [sharing, setSharing] = useState<ReadonlySet<string>>(new Set());
	const waitFor = useCallback((turnId: string, settled: Promise<unknown>) => {
		setSharing((all) => new Set([...all, turnId]));
		void settled.finally(() =>
			setSharing((all) => new Set([...all].filter((each) => each !== turnId))),
		);
	}, []);

	const [linked, setLinked] = useState<{ bot: string; link: ReplyLink }>();
	const link = linked?.bot === botId ? linked.link : "live";
	const socket = useRef<ReturnType<typeof followConversation> | null>(null);
	const [siteRequests, setSiteRequests] = useState<Record<string, BlockedSite>>({});
	const keepSiteRequests = useCallback((...requests: BlockedSite[]) => {
		setSiteRequests((all) => ({
			...all,
			...Object.fromEntries(requests.map((request) => [requestKey(request), request])),
		}));
	}, []);
	const [approvals, setApprovals] = useState<Record<string, ActionApproval>>({});
	const keepApprovals = useCallback((...kept: ActionApproval[]) => {
		setApprovals((all) => ({ ...all, ...Object.fromEntries(kept.map((each) => [each.id, each])) }));
	}, []);
	const [reconnects, setReconnects] = useState<Record<string, ReconnectRequest>>({});
	const keepReconnects = useCallback((...kept: ReconnectRequest[]) => {
		setReconnects((all) => {
			const isOutdated = ({ id, status }: ReconnectRequest) =>
				status === "waiting" && all[id] !== undefined && all[id].status !== "waiting";
			const current = kept.filter((each) => !isOutdated(each));
			return { ...all, ...Object.fromEntries(current.map((each) => [each.id, each])) };
		});
	}, []);
	const [tasks, setTasks] = useState<TaskView[]>([]);
	const [tasksOpen, setTasksOpen] = useState<boolean | string>(false);
	const [cancelled, setCancelled] = useState<readonly string[]>([]);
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
	const published = usePublishedFiles(
		workspaceId,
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
		panel === "computer",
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
		reconnects,
		keepReconnects,
		tasks,
		keepTasks,
		opened: cameBackTo === "desk",
		onOpenApps: setSettingsOpen,
		bot: (id) => ({ name: nameOf(id), face: faceOf(id) }),
		onOpenConversation: select,
	});
	const isVisible = useVisible();
	const isRead = isVisible && ready && !page && !desk.link.open && !threads.thread;
	const latest = desk.activity[botId];
	usePolling({
		read: async () => latest && markSeen(workspaceId, botId, latest.turn),
		onAnswer: () => {},
		everyMs: SEEN_RETRY_MS,
		enabled: isRead && isUnseen(latest),
		subject: latest?.turn,
	});
	const appTrouble = useAppTrouble(`${page} ${desk.link.pending}`);
	const show = (view: "desk" | "timeline" | "apps" | "thread" | { bot: string | undefined }) => {
		if (view !== "desk") desk.close();
		if (view !== "thread") threads.close();
		if (view === "timeline" || view === "apps") void navigate({ to: "/", search: { view } });
		else if (page) void navigate({ to: "/", search: {} });
		if (view === "desk") desk.link.onOpen();
		else if (typeof view === "object") select(view.bot);
	};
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
	const [failed, setFailed] = useState<Record<string, Refused>>({});
	const refused = useRef<Record<string, Refused>>({});
	const fail = useCallback((bot: string, text?: Refused) => {
		refused.current = text ? { ...refused.current, [bot]: text } : without(refused.current, bot);
		setFailed(refused.current);
	}, []);
	const [drafts, setDrafts] = useState<Record<string, Queued[]>>({});
	const held = useRef<Record<string, Queued[]>>({});
	const hold = useCallback((bot: string, kept: Queued[]) => {
		held.current = kept.length ? { ...held.current, [bot]: kept } : without(held.current, bot);
		setDrafts(held.current);
	}, []);
	const gone = useRef(new Set<string>());
	const sending = useRef(new Set<string>());
	const discarding = useRef(new Map<string, string>());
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
	const letGo = useCallback(
		(bot: string, ids: string[], taken = true) => {
			if (taken) for (const id of ids) gone.current.add(id);
			if (refused.current[bot]?.takes.some((id) => ids.includes(id))) fail(bot);
			const shown = held.current[bot] ?? [];
			const left = shown.filter((queued) => !ids.includes(queued.id));
			if (left.length < shown.length) hold(bot, left);
		},
		[fail, hold],
	);
	const takeStock = useCallback(
		(bot: string, kept: Queued[], queue: Queued[]) => {
			const missing = (held.current[bot] ?? []).filter(
				(queued) => !kept.some((each) => each.id === queued.id),
			);
			const queued = (id: string) => queue.some((each) => each.id === id);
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
	const dismiss = async (bot: string) => {
		notice(bot, false);
		const ids = (held.current[bot] ?? []).map((queued) => queued.id);
		if (!ids.length) return;
		if (await discardUnsent(workspaceId, bot, ids)) letGo(bot, ids);
		else notice(bot, true);
	};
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
		const whole = emptied && !emptied.takes.some((id) => gone.current.has(id));
		if (whole && !refused.current[bot]) fail(bot, emptied);
		takeBack(bot, back);
	};
	useEffect(() => {
		if (!ready) return;
		const id = botId;
		const followed = followConversation(workspaceId, id, {
			following: () =>
				seen.current.exchanges.filter(unsettled).flatMap((exchange) => exchange.id ?? []),
			after: () => seen.current.exchanges.flatMap((exchange) => exchange.id ?? []).at(-1),
			onEvent: (event) => {
				replies.take(
					id,
					event,
					(turn) => seen.current.exchanges.find((each) => each.id === turn)?.reply,
				);
				if (event.type === "delta") return;
				if (event.type === "site") keepSiteRequests(event.request);
				if (event.type === "sync" && event.siteRequests) keepSiteRequests(...event.siteRequests);
				if (event.type === "sync" && event.members) joinTeam(...event.members);
				if (event.type === "sync" && event.deleted) dropBots(...event.deleted);
				if (event.type === "approval") keepApprovals(event.approval);
				if (event.type === "sync" && event.approvals) keepApprovals(...event.approvals);
				if (event.type === "reconnect") keepReconnects(event.request);
				if (event.type === "sync" && event.reconnects) keepReconnects(...event.reconnects);
				if (event.type === "task") keepTasks([event.task]);
				if (event.type === "sync" && event.tasks) keepTasks(event.tasks);
				if (event.type === "member") joinTeam(event.bot);
				if (event.type === "sync") takeStock(id, event.unsent ?? [], event.queue);
				if (event.type === "unsent") takeBack(id, event.unsent);
				if (event.type === "unsentTaken") letGo(id, event.ids);
				for (const key of tookIn(event)) {
					if (acked.current.has(key)) acked.current.set(key, true);
					else if (refused.current[id]?.id === key) {
						letGo(id, refused.current[id].takes);
						fail(id);
					}
				}
				const waited = seen.current.exchanges.filter(waits);
				const stillWait = apply(waited, event).filter(waits);
				const someWaitEnded = waited.some(({ key }) => !stillWait.some((each) => each.key === key));
				if (someWaitEnded) void refreshAccess();
				changeExchanges(id, (all) => apply(all, event));
				const ended = event.type === "turn" && event.turn.status !== "running";
				const rejoined = event.type === "sync" && !fresh.current.delete(id);
				if (ended || rejoined) {
					void refreshMemory(id);
					void refreshShared();
				} else if (event.type === "turn" && sharesOf(event.turn).length) {
					waitFor(event.turn.id, Promise.all([refreshShared(), refreshMemory(id)]));
				}
			},
			onLink: (link) => {
				setLinked({ bot: id, link });
				if (link !== "live" && id !== ditto.id) void refreshDeleted();
			},
		});
		socket.current = followed;
		return () => {
			followed.close();
			fresh.current.delete(id);
		};
	}, [
		ready,
		workspaceId,
		botId,
		changeExchanges,
		refreshAccess,
		refreshMemory,
		refreshShared,
		waitFor,
		keepSiteRequests,
		keepApprovals,
		keepReconnects,
		keepTasks,
		takeStock,
		takeBack,
		letGo,
		fail,
		joinTeam,
		dropBots,
		ditto.id,
		refreshDeleted,
		replies,
	]);

	const changeRequest = async (request: BlockedSite, made: SiteAnswer | "undo") => {
		const changed = await changeSiteRequest(workspaceId, request, made, "conversation");
		if (changed.request) keepSiteRequests(changed.request);
		return "refused" in changed ? changed.refused : undefined;
	};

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

	const approvalCard = (id: string, task: string) => {
		const approval = approvals[id];
		if (!approval) return null;
		const { action, ...asked } = approval;
		const onAnswer = async (decision: Decision) => {
			const answered = await answerApproval(workspaceId, approval, decision, "conversation");
			if (answered.approval) keepApprovals(answered.approval);
			return "refused" in answered ? answered.refused : undefined;
		};
		return action.kind === "app" ? (
			<AppApprovalRequest
				approval={approvalOf(approval, action)}
				bot={nameOf(approval.bot)}
				onAnswer={onAnswer}
			/>
		) : (
			<ApprovalRequest approval={{ ...asked, action }} task={task} onAnswer={onAnswer} />
		);
	};

	const reconnectCard = (id: string, waits: boolean) => {
		const request = reconnects[id];
		if (!request || (request.status === "waiting" && !waits)) return null;
		return (
			<ReconnectCard
				request={request}
				bot={name}
				onAnswer={async (answer) => {
					if (answer === "reconnect") return leaveToReconnect(id, "conversation");
					const declined = await declineReconnect(workspaceId, id, "conversation");
					if (declined.request) keepReconnects(declined.request);
					return declined.refused;
				}}
				onOpenApps={() => setSettingsOpen(request.bot)}
			/>
		);
	};

	const settleAction = async (id: string, answer: UncertainAnswer) => {
		const view = tasks.find((task) => task.id === id);
		const action = view && unsettledIn(view);
		if (!view || !action) return "This was already settled";
		const settled = await answerUncertain(workspaceId, action, answer, "conversation");
		if (settled.action) {
			const { action: now } = settled;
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
		setCancelled((all) => [...all, id]);
		return cancelTask(workspaceId, id);
	};

	const waiting = exchanges.some(waits);
	usePolling({
		read: refreshAccess,
		onAnswer: () => {},
		everyMs: FOLLOW_MS,
		enabled: waiting,
	});

	const stopAndTakeBack = async () => {
		const id = botId;
		const running = exchanges.filter((exchange) => exchange.status === "running");
		const shown = running.length ? running : exchanges.filter(isWorking);
		const turn = shown.filter((exchange) => exchange.id).at(-1) ?? shown.at(-1);
		const named = turn?.id ?? turn?.key;
		if (!named) return;
		takeBack(id, await stopTurn(workspaceId, id, named));
	};

	const send = async (message: string, steer = false) => {
		const id = botId;
		const key = crypto.randomUUID();
		const at = new Date().toISOString();
		const taking = held.current[id] ?? [];
		const takes = taking.map((queued) => queued.id);
		for (const each of takes) sending.current.add(each);
		notice(id, false);
		hold(id, []);
		fail(id);
		changeExchanges(id, (all) => [
			...all,
			{ key, message, reply: "", status: "running", at, shares: [] },
		]);
		acked.current.set(key, false);
		const started = await startTurn(workspaceId, id, message, key, steer, takes);
		const took = Boolean(started) || acked.current.get(key) === true;
		acked.current.delete(key);
		for (const each of takes) {
			sending.current.delete(each);
			if (took) gone.current.add(each);
		}
		const restored = !took && taking.length > 0;
		changeExchanges(id, (all) => {
			if (restored) return all.filter((exchange) => exchange.key !== key);
			if (all.some((exchange) => exchange.key === key && exchange.id)) return all;
			const turnId = started?.id;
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

	const followedFact = (followed: Followed) =>
		sharedFacts.find((fact) => !fact.forgotten && wording(fact) === followed.text)?.id;

	const isJumpedTo = ({ key, id }: Exchange) =>
		[key, id].some((each) => each !== undefined && (each === stop?.key || each === jump?.key));
	const started = exchanges.filter(
		(exchange) =>
			exchange.status !== "queued" && (!staysInItsThread(exchange) || isJumpedTo(exchange)),
	);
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
	const shownUnsent = !inThread && noticed.has(botId) ? drafts[botId]?.length : undefined;
	const botFailed = failed[botId];
	const botDraft = botFailed
		? [botFailed, ...(drafts[botId] ?? []).filter((queued) => !botFailed.takes.includes(queued.id))]
		: drafts[botId];
	const openTasks =
		botId === ditto.id
			? tasks
					.map(taskOf)
					.filter(
						(task) =>
							!isOver(task) ||
							(task.phase === "failed" && seenOpen.includes(task.id)) ||
							(task.phase === "cancelled" && cancelled.includes(task.id)),
					)
			: [];

	const showsRequests = botId !== ditto.id;
	const followingOf = (key: string) =>
		updates
			.filter(({ after }) => after === key)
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
			));

	const rowOf = (exchange: Exchange): HistoryExchange => {
		const cards = exchange.shares.flatMap((share) => {
			const card = cardOf(exchange, share);
			return card ? [{ card, key: share.factId }] : [];
		});
		return {
			id: exchange.key,
			message: exchange.result && !showsRequests ? undefined : exchange.message,
			caption: captionOf(exchange),
			replies: [],
			...sentAt(exchange.at),
			following: followingOf(exchange.key),
			after: (
				<ExchangeAfter
					exchange={exchange}
					replies={replies}
					publications={published.marked(exchange.publications ?? [])}
					siteRequest={(asked) => siteRequestCard(exchange, asked)}
					approval={(asked) => approvalCard(asked.id, subjectOf(exchange))}
					uncertain={desk.uncertainCard}
					reconnect={(id) => reconnectCard(id, unsettled(exchange))}
					onGetApp={(accounts) => (accounts === 0 ? show("apps") : setSettingsOpen(botId))}
					name={name}
					onViewMemory={exchange.id && saved.has(exchange.id) ? () => openSheet(botId) : undefined}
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
						await refreshAccess();
					}}
				/>
			),
		};
	};
	let messages: ReactNode;
	if (session) {
		messages = (
			<ConversationHistory
				greeting={botId === ditto.id}
				ids={started.map(({ key }) => key)}
				rowOf={(_, index) => rowOf(started[index])}
				opensAt={jump ? undefined : () => places.current.get(botId)?.near}
				finding={findIsOpen}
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
					oldest={started[0]?.key}
					newest={exchanges.at(-1)?.key}
					places={places}
					restore={!jump}
				/>
				{exchanges
					.filter((exchange) => exchange.status === "queued")
					.map((exchange) => (
						<MessageScrollerItem key={exchange.key} messageId={exchange.key}>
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
			power={computer.power}
			sidebarPinned={sidebarPinned}
			panelOpen={panel === "computer"}
			onPanelOpenChange={(open) => {
				void navigate({ to: "/", search: open ? { panel: "computer" } : {}, replace: true });
			}}
			using={computer.seats.screens.map(({ bot }) => bot.name)}
			panelTab={tab.id}
			onPanelTabChange={(id) => setTab((was) => ({ id, asked: was.asked }))}
			panelTabs={[
				{
					id: "files",
					label: "Files",
					count: published.files?.length,
					content: (
						<FilesPanel
							files={published.files}
							failed={published.failed}
							onRetry={() => void published.refresh()}
							onDelete={async ({ link, name }) => {
								const gone = await published.remove(link);
								if (gone)
									toast({ id: "file-deleted", state: "success", message: `${name} is deleted` });
								return gone;
							}}
						/>
					),
				},
				...(inThread
					? []
					: [
							{
								id: "memory" as const,
								label: "Memory",
								count: remembered.count,
								waiting: remembered.unverified ? `${remembered.unverified} to check` : undefined,
								content: (
									<MemoryPanel
										key={`${botId} ${tab.asked}`}
										name={name}
										memory={ownMemory}
										shared={ownShared}
										at={tab.at}
										onShowSource={(exchange) => showMessage(exchange, botId)}
									/>
								),
							},
						]),
			]}
			onSignOut={() => void signOut()}
			bots={bots}
			activeBot={specialist?.id}
			activity={shownActivity(desk.activity, desk.waiting, isRead ? botId : undefined)}
			onSelectBot={(id) => show({ bot: id })}
			onApproachBot={openConversation}
			threads={threads.links}
			desk={{
				...desk.link,
				open: desk.link.open && !page,
				onOpen: () => show("desk"),
			}}
			timeline={{ open: page === "timeline", onOpen: () => show("timeline") }}
			apps={{ open: page === "apps", onOpen: () => show("apps"), trouble: appTrouble }}
			main={
				page === "apps" ? (
					<LiveApps
						workspaceId={workspaceId}
						bots={everyone}
						returned={outcome && { app: returnedApp, outcome }}
						onReturnShown={() =>
							void navigate({ to: "/", search: { view: "apps" }, replace: true })
						}
					/>
				) : page === "timeline" ? (
					<LiveTimeline
						key={workspaceId}
						workspaceId={workspaceId}
						owner={account}
						team={everyone}
						onOpenBot={(id) => show({ bot: id })}
						onOpenThread={threads.links.onSelect}
						onMessageDitto={() => show({ bot: undefined })}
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
			onOpenBotSettings={inThread ? undefined : () => setSettingsOpen(botId)}
			botSettings={
				<>
					<BotSettings
						name={name}
						role={specialist ? (specialist.role ?? "Specialist") : "Chief of Staff"}
						face={faceOf(botId)}
						access={access}
						defaultPair={view.defaultPair ?? undefined}
						override={override}
						onOverrideChange={(pair) => void changeOverride(pair)}
						open={settingsOpen === botId}
						onOpenChange={(open) => setSettingsOpen(open ? botId : undefined)}
						apps={
							<LiveBotApps
								key={botId}
								workspaceId={workspaceId}
								bot={{ id: botId, name }}
								onOpenApps={() => {
									setSettingsOpen(undefined);
									show("apps");
								}}
							/>
						}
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
			panelActions={threads.panelActions}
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
							barRef={findBar}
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

const noStream = () => undefined;

function ExchangeAfter({
	exchange,
	replies,
	publications,
	siteRequest,
	approval,
	uncertain,
	reconnect,
	onGetApp,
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
	replies: StreamedReplies;
	publications: ComponentProps<typeof PublishedFiles>["files"];
	siteRequest: (asked: TurnSiteRequest) => ReactNode;
	approval: (asked: TurnApproval) => ReactNode;
	uncertain: (id: string) => ReactNode;
	reconnect: (id: string) => ReactNode;
	onGetApp: (accounts: number) => void;
	name: string;
	onViewMemory?: () => void;
	share?: ReactNode;
	onViewProfile: (followed: Followed) => void;
	access: ModelAccess;
	botPair: Pair | undefined;
	link: ReplyLink;
	onRetry: () => void;
	onResume: (pair: Pair) => void;
	onCheck: (connectionId: string) => Promise<void>;
}) {
	const { id } = exchange;
	const listen = useCallback((tell: () => void) => replies.listen(id, tell), [replies, id]);
	const reply = useSyncExternalStore(listen, () => replies.read(id), noStream) ?? exchange.reply;
	const ended = (exchange.status === "failed" && exchange.problem) || ENDED[exchange.status];
	const cut = isWorking(exchange) && link !== "live";
	const done = exchange.status !== "running";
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
		...(exchange.uncertain ?? []).map((each) => ({
			at: each.at,
			key: `uncertain:${each.id}`,
			card: () => uncertain(each.id),
		})),
		...(exchange.reconnects ?? []).map((each) => ({
			at: each.at,
			key: `reconnect:${each.id}`,
			card: () => reconnect(each.id),
		})),
		...(exchange.steered ?? []).map((each: TurnSteer) => ({
			at: each.at,
			key: `steer:${each.id}`,
			card: () => <SteeredBubble name={name}>{each.message}</SteeredBubble>,
			isFromOwner: true,
		})),
	].sort((a, b) => a.at - b.at);
	const running = exchange.status === "running";
	const said = running ? reply.slice(0, exchange.aside) : reply;
	const pieces = asked.map((each, index) => ({
		asked: each,
		text: ("isFromOwner" in each ? said : reply).slice(asked[index - 1]?.at ?? 0, each.at),
	}));
	const rest = said.slice(asked.at(-1)?.at ?? 0);
	const inUse = running && exchange.apps?.filter(({ phase }) => phase === "working").at(-1);
	const used = exchange.apps?.filter(({ phase }) => !running || phase !== "working");
	return (
		<>
			{used?.map((use) => (
				<AppUseChip
					key={use.phase === "earlier" ? `${use.connection} ${use.at}` : use.connection}
					use={appUseOf(use, running)}
				/>
			))}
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
			{(rest || ended || isWorking(exchange)) && (
				<ReplyBubble
					text={rest}
					running={isWorking(exchange)}
					work={cut ? false : exchange.isAwaitingCommand ? "computer" : exchange.work}
					use={inUse ? appUseOf(inUse, running) : undefined}
				>
					{ended && <ReplyEnded>{ended}</ReplyEnded>}
					{cut && <ReplyConnection link={link} name={name} onRetry={onRetry} />}
				</ReplyBubble>
			)}
			{exchange.missingApp && done && (
				<MissingApp
					app={exchange.missingApp.app}
					bot={name}
					accounts={exchange.missingApp.accounts}
					onOpen={() => onGetApp(exchange.missingApp?.accounts ?? 0)}
				/>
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
				<Interrupted
					access={access}
					interruption={
						exchange.status === "interrupted"
							? waitingOn(access, exchange.pair, exchange.interruption)
							: "Settled"
					}
					turnPair={exchange.pair}
					botPair={botPair}
					onResume={onResume}
					onCheck={onCheck}
				/>
			)}
		</>
	);
}

function Interrupted({
	access,
	interruption,
	turnPair,
	botPair,
	onResume,
	onCheck,
}: {
	access: ModelAccess;
	interruption: Interruption;
	turnPair: Pair;
	botPair: Pair | undefined;
	onResume: (pair: Pair) => void;
	onCheck: (connectionId: string) => Promise<void>;
}) {
	const settled = interruption === "Settled";
	const stop = settled ? undefined : includedStop(access, turnPair, interruption);
	const [stopped, setStopped] = useState(stop && { stop, model: pairModel(access, turnPair) });
	if (stop && stop.cause !== stopped?.stop.cause) {
		setStopped({ stop, model: pairModel(access, turnPair) });
	}
	const check = () => onCheck(turnPair.connectionId);
	if (stopped && (stop || settled)) {
		const isAtLimit = stop?.cause === "account" || stop?.cause === "deployment";
		const other = isAtLimit
			? ownPair(access, botPair)
			: botPair && offersPair(access, botPair) && !samePair(botPair, turnPair)
				? botPair
				: undefined;
		return (
			<IncludedInterruption
				model={stopped.model}
				stop={stopped.stop}
				resumePair={other && pairLabel(access, other)}
				carriedOnWith={settled ? pairLabel(access, turnPair) : undefined}
				onResume={() => other && onResume(other)}
				onCheck={check}
			/>
		);
	}
	return (
		<InterruptionCard
			access={access}
			interruption={interruption}
			turnPair={turnPair}
			defaultPair={botPair}
			onResume={onResume}
			onCheck={check}
		/>
	);
}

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
		<MessageScrollerItem messageId="opening" className={failed ? undefined : "mt-auto"}>
			{failed ? (
				<p role="alert" className="text-center text-caption text-pretty text-ink/70">
					{name}’s conversation didn’t open.{" "}
					<Button variant="link" size="xs" className="h-auto px-0 align-baseline" onClick={onRetry}>
						Try again
					</Button>
				</p>
			) : (
				<div aria-busy>
					<span className="sr-only" role="status">
						Opening {name}’s conversation
					</span>
					<MessagesSkeleton />
				</div>
			)}
		</MessageScrollerItem>
	);
}

function waitingOn(access: ModelAccess, pair: Pair, stoppedBy: FaultState): FaultState {
	return access.connections.find((each) => each.id === pair.connectionId)?.fault ?? stoppedBy;
}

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

interface Place {
	at: string;
	near: string;
}

function ReadingPlace({
	bot,
	newest,
	oldest,
	places,
	restore,
}: {
	bot: string;
	newest: string | undefined;
	places: RefObject<Map<string, Place>>;
	oldest: string | undefined;
	restore: boolean;
}) {
	const { scrollToMessage } = useMessageScroller();
	const { visibleMessageIds } = useMessageScrollerVisibility();
	const away = newest !== undefined && !visibleMessageIds.includes(newest);
	const arrival = useRef(restore ? places.current.get(bot)?.at : undefined);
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
	const near = (first === "greeting" ? oldest : undefined) ?? first;
	useEffect(() => {
		if (arrival.current) return;
		if (away && first) places.current.set(bot, { at: first, near });
		else places.current.delete(bot);
	}, [bot, places, first, near, away]);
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
