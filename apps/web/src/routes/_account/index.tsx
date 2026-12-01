import { useMessageScroller } from "@shadcn/react/message-scroller";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { FoundMessage, History, Pending, Queued, Turn, TurnStatus } from "#/bot-rpc.ts";
import { BotMemorySheet, MemoryButton } from "#/components/bot-memory.tsx";
import {
	ConversationFind,
	type FindResult,
	type FindStatus,
	UNDER_BAR,
} from "#/components/conversation-find.tsx";
import { ConversationHistory, sentAt } from "#/components/conversation-history.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { MemoryReceipt } from "#/components/memory-share.tsx";
import {
	BotSettings,
	InterruptionCard,
	QueuedBubble,
	type ComposerMode,
} from "#/components/model-access.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { WorkspaceFailed, WorkspacePending, WorkspaceView } from "#/components/workspace.tsx";
import { useBotMemory } from "#/hooks/use-bot-memory.ts";
import { useSignOut } from "#/lib/auth-client.ts";
import { chooseBotOverride, getBot } from "#/lib/bot-model.ts";
import {
	accessOf,
	checkConnection,
	getModelAccess,
	readModelAccess,
} from "#/lib/model-access-api.ts";
import { canMessage, type Interruption, type ModelAccess, type Pair } from "#/lib/model-access.ts";
import {
	historyTurns,
	pendingTurns,
	resumeTurn,
	searchHistory,
	sendTurn,
	stopTurn,
} from "#/lib/turn.ts";
import { getSidebarPinned, openWorkspace } from "#/lib/workspace.ts";

type HomeSearch = { panel?: "computer" };

export const Route = createFileRoute("/_account/")({
	validateSearch: (search): HomeSearch =>
		search.panel === "computer" ? { panel: "computer" } : {},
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

/** How often the page reads an interrupted turn and the queue while they wait. */
const FOLLOW_MS = 1000;

/** How long find waits for the owner to stop typing before it searches. */
const FIND_DELAY_MS = 250;

/** How long an exchange opened from find stays ringed. */
const RING_MS = 1800;

/**
 * One exchange of the conversation: the owner's message and the reply as far as it has
 * streamed. `live` while this page streams it; an interrupted turn and the queue are followed
 * by reading them.
 */
interface Exchange {
	key: string;
	/** The bot's turn ID, once it answered with one. */
	id?: string;
	message: string;
	reply: string;
	status: TurnStatus | "refused" | "queued";
	/** When the owner sent it. */
	at: string;
	live?: boolean;
	pair?: Turn["pair"];
	interruption?: Turn["interruption"];
}

const ENDED: Partial<Record<Exchange["status"], string>> = {
	stopped: "Stopped",
	failed: "The model stopped answering",
	refused: "Not sent",
};

const waits = (exchange: Exchange) =>
	exchange.status === "interrupted" ||
	exchange.status === "queued" ||
	(exchange.status === "running" && !exchange.live);

/** An exchange as the bot stored it. */
const fromTurn = (turn: Turn): Exchange => ({
	key: turn.id,
	id: turn.id,
	message: turn.message,
	reply: turn.reply,
	status: turn.status,
	at: turn.startedAt,
	pair: turn.pair,
	interruption: turn.interruption,
});

/** A message waiting in the bot's queue. */
const fromQueued = (queued: Queued): Exchange => ({
	key: queued.id,
	id: queued.id,
	message: queued.message,
	reply: "",
	status: "queued",
	at: queued.queuedAt,
});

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

/** Brings each followed exchange up to what the bot stored. */
function follow(exchanges: Exchange[], pending: Pending): Exchange[] {
	return exchanges.map((exchange) => {
		if (!exchange.id || exchange.live) return exchange;
		const turn = pending.turns.find((each) => each.id === exchange.id);
		if (turn) return { ...fromTurn(turn), key: exchange.key };
		return pending.queue.some((queued) => queued.id === exchange.id)
			? { ...exchange, status: "queued" }
			: exchange;
	});
}

/** The bot's messages that hold `query`, searched once the owner stops typing. */
function useFound(workspaceId: string, botId: string, query: string) {
	const [attempt, setAttempt] = useState(0);
	const [found, setFound] = useState<{ status: FindStatus; messages: FoundMessage[] }>({
		status: "idle",
		messages: [],
	});
	useEffect(() => {
		const needle = query.trim();
		if (!needle) {
			setFound({ status: "idle", messages: [] });
			return;
		}
		setFound((current) => ({ ...current, status: "loading" }));
		const controller = new AbortController();
		const timer = setTimeout(() => {
			void searchHistory(workspaceId, botId, needle, controller.signal).then((answer) => {
				if (controller.signal.aborted) return;
				setFound(
					answer
						? { status: "done", messages: answer.messages }
						: { status: "failed", messages: [] },
				);
			});
		}, FIND_DELAY_MS);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [workspaceId, botId, query, attempt]);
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

function Home() {
	const { account } = Route.useRouteContext();
	const { workspace, access: loaded, bot, sidebarPinned } = Route.useLoaderData();
	const { panel } = Route.useSearch();
	const navigate = useNavigate();
	const signOut = useSignOut();
	const [view, setView] = useState(loaded);
	const [exchanges, setExchanges] = useState(() => arrived(bot.history, bot.pending));
	// Where the page before the oldest shown starts: null once the start is shown.
	const [earlier, setEarlier] = useState(bot.history.earlier);
	const [loadingEarlier, setLoadingEarlier] = useState(false);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [override, setOverride] = useState(bot.override ?? undefined);
	const { workspaceId } = workspace;
	const botId = workspace.chiefOfStaff.id;
	const name = workspace.chiefOfStaff.name;
	const access = accessOf(view);

	const [memoryOpen, setMemoryOpen] = useState(false);
	const {
		memory,
		facts,
		refresh: refreshMemory,
	} = useBotMemory({
		workspaceId,
		botId,
		name,
		initial: bot.memory,
		exchangeOf: (turnId) => exchanges.find((each) => each.id === turnId)?.key ?? turnId,
	});
	// The turns that saved something, which say so under their reply.
	const saved = new Set(facts.filter((fact) => !fact.forgotten).map((fact) => fact.source.turnId));
	// The exchange a fact came from, opened from memory: rung for a moment once it has loaded.
	const [jump, setJump] = useState<{ key: string }>();
	const jumped = jump && exchanges.some((each) => each.key === jump.key) ? jump : undefined;
	const showMessage = (key: string) => {
		setMemoryOpen(false);
		setJump({ key });
	};

	const changeOverride = async (pair: Pair | undefined) => {
		const before = override;
		setOverride(pair);
		const refused = await chooseBotOverride(workspaceId, botId, pair ?? null);
		if (!refused) return;
		setOverride(before);
		toast({
			id: "notice-bot-model",
			state: "error",
			message: "Ditto’s model didn’t change",
			description: refused,
		});
	};

	const running = exchanges.some((exchange) => exchange.status === "running");
	// While a connection is limited, what the owner sends waits in the bot's queue.
	const queueing =
		exchanges.some(waits) || access.connections.some((each) => each.state === "Throttled");
	const composer: ComposerMode = running
		? "running"
		: // Turns run on the bot's own pair or the default, so without either nothing can send.
			(canMessage(access) && Boolean(override ?? view.defaultPair)) || queueing
			? "ready"
			: "no-model";
	const update = (key: string, change: (exchange: Exchange) => Exchange) =>
		setExchanges((all) =>
			all.map((exchange) => (exchange.key === key ? change(exchange) : exchange)),
		);

	const loadEarlier = useCallback(() => {
		if (earlier === null || loadingEarlier) return;
		setLoadingEarlier(true);
		void historyTurns(workspaceId, botId, earlier).then((page) => {
			setLoadingEarlier(false);
			if (!page) return;
			setExchanges((all) => prepend(page.turns.map(fromTurn), all));
			setEarlier(page.earlier);
		});
	}, [earlier, loadingEarlier, workspaceId, botId]);

	// An exchange opened from memory that isn't shown yet: earlier pages load until it is.
	useEffect(() => {
		if (!jump || jumped) return;
		if (earlier === null) setJump(undefined);
		else loadEarlier();
	}, [jump, jumped, earlier, loadEarlier]);
	useEffect(() => {
		if (!jumped) return;
		const timer = window.setTimeout(() => setJump(undefined), 1800);
		return () => window.clearTimeout(timer);
	}, [jumped]);

	const [query, setQuery] = useState("");
	const found = useFound(workspaceId, botId, query);
	const results = useMemo(
		() =>
			found.messages.map((message): FindResult => ({
				kind: "message",
				key: message.id,
				exchange: message.turnId,
				text: message.text,
			})),
		[found.messages],
	);
	// The exchange find last opened, rung for a moment, and when it was opened.
	const [rung, setRung] = useState<string>();
	const [stop, setStop] = useState<{ key: string; at: number }>();
	const fade = useRef<number>(undefined);
	useEffect(() => () => window.clearTimeout(fade.current), []);
	// What `reveal` reads, so it stays one function while the conversation changes.
	const seen = useRef({ exchanges, earlier, messages: found.messages });
	useLayoutEffect(() => {
		seen.current = { exchanges, earlier, messages: found.messages };
	});
	// Rings the exchange of turn `turnId`, loading history down to it first if it isn't shown.
	const reveal = useCallback(
		(turnId: string) => {
			const ring = (key: string) => {
				setRung(key);
				setStop({ key, at: Date.now() });
				window.clearTimeout(fade.current);
				fade.current = window.setTimeout(() => setRung(undefined), RING_MS);
			};
			const { exchanges: shown, earlier: before, messages } = seen.current;
			// A reply this page streamed keeps the key it started under.
			const exchange = shown.find((each) => each.id === turnId || each.key === turnId);
			if (exchange) return ring(exchange.key);
			const position = messages.find((message) => message.turnId === turnId)?.position;
			if (position === undefined || before === null) return;
			setLoadingEarlier(true);
			void historyTurns(workspaceId, botId, before, position).then((page) => {
				setLoadingEarlier(false);
				if (!page) return;
				setExchanges((all) => prepend(page.turns.map(fromTurn), all));
				setEarlier(page.earlier);
				ring(turnId);
			});
		},
		[workspaceId, botId],
	);

	const following = exchanges.filter(waits).flatMap((exchange) => exchange.id ?? []);
	const followed = following.join(",");
	useEffect(() => {
		if (!followed) return;
		const ids = followed.split(",");
		let active = true;
		let reading = false;
		const read = async () => {
			if (reading) return;
			reading = true;
			const [pending, latest] = await Promise.all([
				pendingTurns(workspaceId, botId, ids),
				readModelAccess(),
			]);
			reading = false;
			if (!active) return;
			if (pending) setExchanges((all) => follow(all, pending));
			if (latest) setView(latest);
		};
		void read();
		const timer = setInterval(() => void read(), FOLLOW_MS);
		return () => {
			active = false;
			clearInterval(timer);
		};
	}, [followed, workspaceId, botId]);

	const send = async (message: string) => {
		const key = crypto.randomUUID();
		const at = new Date().toISOString();
		setExchanges((all) => [...all, { key, message, reply: "", status: "running", at, live: true }]);
		const status = await sendTurn(
			workspaceId,
			botId,
			message,
			(text) => update(key, (exchange) => ({ ...exchange, reply: exchange.reply + text })),
			(id) => update(key, (exchange) => ({ ...exchange, id })),
		);
		update(key, (exchange) => ({ ...exchange, status, live: false }));
		refreshMemory();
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

	return (
		<WorkspaceView
			account={account}
			workspace={workspace}
			sidebarPinned={sidebarPinned}
			panelOpen={panel === "computer"}
			// The panel rides in the URL so a refresh keeps it, without filling history.
			onPanelOpenChange={(open) =>
				void navigate({ to: "/", search: open ? { panel: "computer" } : {}, replace: true })
			}
			onSignOut={() => void signOut()}
			composer={composer}
			onSend={(message) => void send(message)}
			onStop={() => void stopTurn(workspaceId, botId)}
			onOpenBotSettings={() => setSettingsOpen(true)}
			botSettings={
				<>
					<BotSettings
						name={name}
						role="Chief of Staff"
						face={<DittoMark still />}
						access={access}
						defaultPair={view.defaultPair ?? undefined}
						override={override}
						onOverrideChange={(pair) => void changeOverride(pair)}
						open={settingsOpen}
						onOpenChange={setSettingsOpen}
					/>
					<BotMemorySheet
						name={name}
						face={<DittoMark still />}
						memory={memory}
						onShowSource={showMessage}
						open={memoryOpen}
						onOpenChange={setMemoryOpen}
					/>
				</>
			}
			panelActions={<MemoryButton name={name} onClick={() => setMemoryOpen(true)} />}
			overlay={
				exchanges.length > 0 && (
					<>
						<FindJumper stop={stop} />
						<ConversationFind
							name={name}
							query={query}
							onQueryChange={setQuery}
							status={found.status}
							results={results}
							onRetry={found.retry}
							onReveal={reveal}
						/>
					</>
				)
			}
			messages={
				<ConversationHistory
					exchanges={exchanges
						.filter((exchange) => exchange.status !== "queued")
						.map((exchange) => ({
							id: exchange.key,
							message: exchange.message,
							// The reply rides in `after`, with its caption and card, as it streams.
							replies: [],
							...sentAt(exchange.at),
							after: (
								<ExchangeAfter
									exchange={exchange}
									name={name}
									onViewMemory={
										exchange.id && saved.has(exchange.id) ? () => setMemoryOpen(true) : undefined
									}
									access={access}
									botPair={override ?? view.defaultPair ?? undefined}
									onResume={(pair) => void resume(exchange, pair)}
									onCheck={async (connectionId) => {
										await checkConnection(connectionId);
										const latest = await readModelAccess();
										if (latest) setView(latest);
									}}
								/>
							),
						}))}
					hasEarlier={earlier !== null}
					loadingEarlier={loadingEarlier}
					onLoadEarlier={loadEarlier}
					highlight={jumped?.key ?? rung}
				>
					<Jumper to={jumped?.key} />
					{exchanges
						.filter((exchange) => exchange.status === "queued")
						.map((exchange) => (
							<MessageScrollerItem key={exchange.key} messageId={exchange.key} scrollAnchor>
								<Conversation>
									<QueuedBubble>{exchange.message}</QueuedBubble>
								</Conversation>
							</MessageScrollerItem>
						))}
				</ConversationHistory>
			}
		/>
	);
}

/** What follows the owner's message in an exchange: the reply, how it ended, its interruption. */
function ExchangeAfter({
	exchange,
	name,
	onViewMemory,
	access,
	botPair,
	onResume,
	onCheck,
}: {
	exchange: Exchange;
	/** The bot's name, for the receipt of what the turn saved. */
	name: string;
	/** Opens the bot's memory; given only when the turn saved something to it. */
	onViewMemory?: () => void;
	access: ModelAccess;
	/** The pair the bot would start a turn on now: its override, else the default. */
	botPair: Pair | undefined;
	onResume: (pair: Pair) => void;
	onCheck: (connectionId: string) => Promise<void>;
}) {
	const ended = ENDED[exchange.status];
	return (
		<>
			{(exchange.reply || ended) && (
				<ConversationBubble aria-busy={exchange.status === "running"}>
					{exchange.reply && (
						<ConversationContent className="whitespace-pre-line">
							{exchange.reply}
						</ConversationContent>
					)}
					{ended && <span className="ps-1 text-caption text-muted-foreground">{ended}</span>}
				</ConversationBubble>
			)}
			{onViewMemory && exchange.status !== "running" && (
				<MemoryReceipt name={name} onView={onViewMemory} />
			)}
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
