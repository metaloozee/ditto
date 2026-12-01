import { useMessageScroller } from "@shadcn/react/message-scroller";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";

import type { History, Pending, Queued, Turn, TurnStatus } from "#/bot-rpc.ts";
import { BotMemorySheet, MemoryButton } from "#/components/bot-memory.tsx";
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
import { botMemoryPath, sharedProfilePath } from "#/lib/memory-api.ts";
import {
	accessOf,
	checkConnection,
	getModelAccess,
	readModelAccess,
} from "#/lib/model-access-api.ts";
import { canMessage, type Interruption, type ModelAccess, type Pair } from "#/lib/model-access.ts";
import { historyTurns, pendingTurns, resumeTurn, sendTurn, stopTurn } from "#/lib/turn.ts";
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
	const exchangeOf = (turnId: string) =>
		exchanges.find((each) => each.id === turnId)?.key ?? turnId;
	const {
		memory,
		facts,
		refresh: refreshMemory,
	} = useBotMemory({
		path: botMemoryPath(workspaceId, botId),
		name,
		initial: bot.memory,
		exchangeOf,
	});
	// Ditto keeps the shared profile, so it is listed in Ditto's sheet, with its own Undo.
	const { memory: shared, refresh: refreshShared } = useBotMemory({
		path: sharedProfilePath(workspaceId),
		name,
		initial: bot.shared,
		exchangeOf,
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
		refreshShared();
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
						shared={shared}
						onShowSource={showMessage}
						open={memoryOpen}
						onOpenChange={setMemoryOpen}
					/>
				</>
			}
			panelActions={<MemoryButton name={name} onClick={() => setMemoryOpen(true)} />}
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
					highlight={jumped?.key}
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
