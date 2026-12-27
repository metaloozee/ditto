import { useMessageScroller } from "@shadcn/react/message-scroller";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
	previewAccount as account,
	type SettingsSection,
	SettingsView,
} from "#/components/account.tsx";
import { ActionRulesSection } from "#/components/action-rules.tsx";
import { ApprovedSitesSection } from "#/components/approved-sites.tsx";
import { type BotMemory, BotMemorySheet } from "#/components/bot-memory.tsx";
import type { PanelTab } from "#/components/computer-panel.tsx";
import {
	ConversationFind,
	type FindResult,
	type FindStatus,
} from "#/components/conversation-find.tsx";
import {
	ConversationHistory,
	ExchangeItem,
	type HistoryExchange,
	ReplyConnection,
	type ReplyLink,
} from "#/components/conversation-history.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { IdleBotsSection } from "#/components/idle-bots.tsx";
import {
	MemoryReceipt,
	ProfileCaption,
	ShareCard,
	type ShareState,
} from "#/components/memory-share.tsx";
import { BotSettings, InterruptionCard, QueuedBubble } from "#/components/model-access.tsx";
import { ModelConnections } from "#/components/model-connections.tsx";
import { ConversationBubble } from "#/components/ui/conversation.tsx";
import { ReplyBubble, ReplyEnded } from "#/components/work-status.tsx";
import { type TeamBot, WorkspaceView } from "#/components/workspace.tsx";
import { cn } from "#/lib/cn.ts";
import type { MemoryChange, RememberedFact } from "#/lib/memory.ts";
import type { ModelAccess, Pair } from "#/lib/model-access.ts";
import type { Workspace } from "#/lib/workspace.ts";
import type { ActionRule, ApprovedSites } from "#/workspace-rpc.ts";

import { memoryTab, sampleTabs } from "./-sample.tsx";

const STATES = [
	"empty",
	"returning",
	"earlier",
	"working",
	"streaming",
	"reconnecting",
	"offline",
	"stopped",
	"interrupted",
	"find",
	"find-loading",
	"find-none",
	"find-failed",
	"find-memory",
	"memory",
	"memory-empty",
	"memory-edit",
	"memory-saved",
	"memory-versions",
	"memory-panel",
	"share-panel",
	"share-private",
	"share-pending",
	"share-done",
	"share-profile",
	"share-edit",
	"share-researcher",
	"idle-off",
	"idle-on",
	"idle-off-again",
] as const;
type State = (typeof STATES)[number];

const HISTORY: readonly HistoryExchange[] = [
	{
		id: "wed-1",
		day: "Wednesday",
		time: "9:12 AM",
		message: "Morning. Can you keep a running list of what’s blocking the Q1 launch?",
		replies: [
			"Started one. Three blockers so far: the pricing page copy, the SOC 2 questionnaire, and PLAT-482, the billing migration.",
		],
	},
	{
		id: "wed-2",
		day: "Wednesday",
		time: "2:40 PM",
		message: "Add that Priya owns the questionnaire. She needs it back by December 5.",
		replies: ["Added. Priya owns the SOC 2 questionnaire, due December 5."],
	},
	{
		id: "fri-1",
		day: "Friday",
		time: "10:03 AM",
		message: "Where did we land on the analytics vendor?",
		replies: [
			"You were choosing between Plausible and PostHog, and leaned PostHog for session replay once legal signs the DPA.",
		],
	},
	{
		id: "fri-2",
		day: "Friday",
		time: "10:05 AM",
		message: "Send me the DPA link again.",
		replies: [
			"Here it is: posthog.com/dpa. Legal also asked for the EU hosting addendum before they sign.",
		],
	},
	{
		id: "fri-3",
		day: "Friday",
		time: "4:51 PM",
		message: "Draft the weekly update. Keep it short, bullet points.",
		replies: [
			"Here’s the draft.",
			"• Billing migration (PLAT-482) is in review\n• SOC 2 questionnaire due December 5, with Priya\n• Analytics: PostHog, waiting on the DPA",
		],
	},
	{
		id: "sat-1",
		day: "Yesterday",
		time: "11:20 AM",
		message: "Priya says the questionnaire deadline moved to December 12.",
		replies: [
			"Updated. The SOC 2 questionnaire is now due December 12. I kept the original date in our history.",
		],
	},
	{
		id: "sat-2",
		day: "Yesterday",
		time: "11:24 AM",
		message: "What’s left on the launch list?",
		replies: [
			"Two blockers: the pricing page copy and PLAT-482. The questionnaire is on track for December 12.",
		],
	},
	{
		id: "sun-1",
		day: "Today",
		time: "8:58 AM",
		message: "Did PLAT-482 merge overnight?",
		replies: ["Not yet. It’s waiting on one review from Marco."],
	},
];

const LIVE_ID = "sun-2";
const LIVE_MESSAGE = "Draft Monday’s update for when it lands, same format as last week.";
const LIVE_REPLY =
	"Here’s Monday’s draft, in last week’s format.\n• Billing migration (PLAT-482) merged, pending Marco’s review today\n• SOC 2 questionnaire on track for December 12, with Priya\n• Analytics: PostHog, still waiting on the DPA and the EU hosting addendum\n• Pricing page copy is the one blocker left for the Q1 launch";

const PAGE = 4;

const workspace: Workspace = {
	workspaceId: "ws-preview",
	chiefOfStaff: { id: "bot-preview", name: "Ditto" },
	computer: "stopped",
};
const PAIR: Pair = { connectionId: "oc", model: "Model A" };
const access: ModelAccess = {
	connections: [
		{
			id: "oc",
			kind: "opencode",
			name: "OpenCode",
			url: "https://opencode.ai/inference/openai/v1",
			models: [
				{ id: "Model A", contextWindow: 128_000 },
				{ id: "Model B", contextWindow: 128_000 },
			],
			trouble: "Throttled",
		},
	],
};
const noop = () => {};
const never = async () => {};

export const Route = createFileRoute("/design_/conversation")({
	head: () => ({ meta: [{ title: "Conversation history prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "returning",
	}),
	component: ConversationDesigns,
});

function ConversationDesigns() {
	const { state } = Route.useSearch();
	const [statesOpen, setStatesOpen] = useState(false);
	const sharing = state.startsWith("share");
	const idling = state.startsWith("idle");
	return (
		<>
			<nav
				aria-label="Conversation states"
				className="fixed end-3 bottom-3 z-40 flex w-56 flex-col rounded-xl bg-surface p-1 ring-1 ring-ink/12"
			>
				{statesOpen && (
					<div
						id="design-states"
						className="flex max-h-[50dvh] flex-col gap-0 overflow-y-auto pb-1"
					>
						{STATES.map((name) => (
							<Link
								key={name}
								to="/design/conversation"
								search={{ state: name }}
								className={cn(
									"rounded-lg px-2 py-1 text-caption text-ink/70",
									name === state && "bg-ink/6 text-ink",
								)}
								aria-current={name === state ? "page" : undefined}
							>
								{name}
							</Link>
						))}
					</div>
				)}
				<button
					type="button"
					aria-expanded={statesOpen}
					aria-controls="design-states"
					onClick={() => setStatesOpen((open) => !open)}
					className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1 text-caption text-ink/70"
				>
					<span>
						State: <span className="text-ink">{state}</span>
					</span>
					<span>{statesOpen ? "Hide" : "Show"}</span>
				</button>
			</nav>
			{idling ? (
				<IdlePrototype key={state} state={state} />
			) : sharing ? (
				<SharePrototype key={state} state={state} />
			) : (
				<Prototype key={state} state={state} />
			)}
		</>
	);
}

type Live = ReplyLink | "done" | "stopped";

const START: Partial<Record<State, Live>> = {
	streaming: "live",
	reconnecting: "reconnecting",
	offline: "offline",
	stopped: "stopped",
};

function findAll(query: string): FindResult[] {
	const needle = query.trim().toLowerCase();
	const messages: FindResult[] = [];
	for (const exchange of [...HISTORY].reverse()) {
		for (const text of [...exchange.replies].reverse()) {
			if (text.toLowerCase().includes(needle))
				messages.push({ kind: "message", exchange: exchange.id });
		}
		if (exchange.message?.toLowerCase().includes(needle))
			messages.push({ kind: "message", exchange: exchange.id });
	}
	const text = (fact: RememberedFact) => fact.versions.at(-1)?.text.toLowerCase() ?? "";
	const memory = [
		...FACTS.map((fact): FindResult => ({ kind: "memory", key: fact.id, fact, scope: "bot" })),
		...TEAM_FACTS.map((fact): FindResult => ({
			kind: "memory",
			key: fact.id,
			fact,
			scope: "team",
		})),
	].filter((result) => result.kind === "memory" && text(result.fact).includes(needle));
	return [...messages, ...memory];
}

type FindMode = "normal" | "hold" | "fail";

function useFind(query: string, mode: FindMode) {
	const [failing, setFailing] = useState(mode === "fail");
	const [found, setFound] = useState<{ status: FindStatus; results: FindResult[] }>({
		status: "idle",
		results: [],
	});
	useEffect(() => {
		if (!query.trim()) {
			setFound({ status: "idle", results: [] });
			return;
		}
		setFound((current) => ({ ...current, status: "loading" }));
		if (mode === "hold") return;
		const done = window.setTimeout(() => {
			setFound(
				failing ? { status: "failed", results: [] } : { status: "done", results: findAll(query) },
			);
		}, 350);
		return () => window.clearTimeout(done);
	}, [query, mode, failing]);
	return { ...found, retry: () => setFailing(false) };
}

const QUERIES: Partial<Record<State, string>> = {
	find: "December",
	"find-loading": "December",
	"find-none": "invoice",
	"find-failed": "December",
	"find-memory": "December",
};
const MODES: Partial<Record<State, FindMode>> = {
	"find-loading": "hold",
	"find-failed": "fail",
};

const FACTS: readonly RememberedFact[] = [
	{
		id: "soc2",
		versions: [
			{
				text: "The SOC 2 questionnaire is due December 5. Priya owns it.",
				when: "Wednesday, 2:40 PM",
				how: "saved",
			},
			{
				text: "The SOC 2 questionnaire is due December 12. Priya owns it.",
				when: "Yesterday, 11:20 AM",
				how: "saved",
			},
		],
		source: { kind: "message", exchange: "sat-1", when: "Yesterday, 11:20 AM" },
		unverified: false,
		forgotten: false,
	},
	{
		id: "posthog-eu",
		versions: [
			{
				text: "PostHog includes the EU hosting addendum on its Scale plan.",
				when: "Friday, 10:07 AM",
				how: "saved",
			},
		],
		source: { kind: "site", host: "posthog.com/pricing", when: "Friday, 10:07 AM" },
		unverified: true,
		forgotten: false,
	},
	{
		id: "marco",
		versions: [{ text: "Marco reviews billing changes.", when: "Today, 8:58 AM", how: "saved" }],
		source: { kind: "message", exchange: "sun-1", when: "Today, 8:58 AM" },
		unverified: false,
		forgotten: false,
	},
	{
		id: "launch",
		versions: [
			{
				text: "Q1 launch blockers: the pricing page copy and PLAT-482, the billing migration.",
				when: "Yesterday, 11:24 AM",
				how: "saved",
			},
		],
		source: { kind: "message", exchange: "sat-2", when: "Yesterday, 11:24 AM" },
		unverified: false,
		forgotten: false,
	},
	{
		id: "vendor",
		versions: [
			{
				text: "Analytics vendor: leaning PostHog, waiting on the DPA (posthog.com/dpa) and the EU hosting addendum.",
				when: "Friday, 10:05 AM",
				how: "saved",
			},
		],
		source: { kind: "message", exchange: "fri-2", when: "Friday, 10:05 AM" },
		unverified: false,
		forgotten: false,
	},
];

function useExampleMemory(
	initial: readonly RememberedFact[],
	recent?: MemoryChange,
): BotMemory & {
	add: (fact: RememberedFact) => void;
	remove: (id: string) => void;
} {
	const [facts, setFacts] = useState(initial);
	const [last, setLast] = useState<{ recent: MemoryChange; before: RememberedFact } | undefined>(
		() => {
			const before = recent && initial.find((each) => each.id === recent.id);
			return recent && before
				? { recent, before: { ...before, versions: before.versions.slice(0, -1) } }
				: undefined;
		},
	);
	const change = (
		id: string,
		kind: MemoryChange["kind"],
		next: (fact: RememberedFact) => RememberedFact,
	) => {
		const before = facts.find((fact) => fact.id === id);
		if (!before) return;
		setLast({ recent: { id, kind }, before });
		setFacts((current) => current.map((fact) => (fact.id === id ? next(fact) : fact)));
	};
	return {
		facts,
		recent: last?.recent,
		edit: (id, text) =>
			change(id, "edited", (fact) => ({
				...fact,
				versions: [...fact.versions, { text, when: "Just now", how: "edited" }],
			})),
		restore: (id, index) =>
			change(id, "restored", (fact) => ({
				...fact,
				versions: [
					...fact.versions,
					{ text: fact.versions[index]?.text ?? "", when: "Just now", how: "restored" },
				],
			})),
		confirm: (id) => change(id, "confirmed", (fact) => ({ ...fact, unverified: false })),
		forget: (id) => change(id, "forgotten", (fact) => ({ ...fact, forgotten: true })),
		add: (fact) => setFacts((current) => [...current.filter((each) => each.id !== fact.id), fact]),
		remove: (id) => setFacts((current) => current.filter((each) => each.id !== id)),
		undo: () => {
			if (!last) return;
			setFacts((current) =>
				current.map((fact) => (fact.id === last.before.id ? last.before : fact)),
			);
			setLast(undefined);
		},
	};
}

const EDITED: readonly RememberedFact[] = FACTS.map((fact) =>
	fact.id === "soc2"
		? {
				...fact,
				versions: [
					...fact.versions,
					{
						text: "The SOC 2 questionnaire is due December 12. Priya owns it; Marco signs off.",
						when: "Just now",
						how: "edited",
					},
				],
			}
		: fact,
);
const connected: ModelAccess = {
	connections: [
		{
			id: "oc",
			kind: "opencode",
			name: "OpenCode",
			url: "https://opencode.ai/inference/openai/v1",
			models: [
				{ id: "Model A", contextWindow: 128_000 },
				{ id: "Model B", contextWindow: 128_000 },
			],
		},
	],
};

function Prototype({ state }: { state: State }) {
	const remembering = state.startsWith("memory") && state !== "memory-panel";
	const [panelOpen, setPanelOpen] = useState(state === "memory-panel");
	const [live, setLive] = useState<Live | undefined>(START[state]);
	const streaming = live === "live" || live === "reconnecting" || live === "offline";

	const [count, setCount] = useState(PAGE);
	const [highlight, setHighlight] = useState<string>();
	const fade = useRef<number>(undefined);
	const reveal = useCallback((id: string) => {
		const index = HISTORY.findIndex((each) => each.id === id);
		if (index < 0) return;
		setCount((current) => Math.max(current, HISTORY.length - index));
		setHighlight(id);
		window.clearTimeout(fade.current);
		fade.current = window.setTimeout(() => setHighlight(undefined), 1800);
	}, []);
	useEffect(() => () => window.clearTimeout(fade.current), []);

	const [query, setQuery] = useState(QUERIES[state] ?? "");
	const found = useFind(query, MODES[state] ?? "normal");

	const [jump, setJump] = useState<{ id: string; at: number }>();
	const memory = useExampleMemory(
		state === "memory-empty" ? [] : state === "memory-saved" ? EDITED : FACTS,
		state === "memory-saved" ? { id: "soc2", kind: "edited" } : undefined,
	);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [memoryOpen, setMemoryOpen] = useState(remembering);
	const [tab, setTab] = useState<PanelTab["id"]>(state === "memory-panel" ? "memory" : "files");
	const showSource = (id: string) => {
		setMemoryOpen(false);
		if (!matchMedia("(min-width: 64rem)").matches) setPanelOpen(false);
		reveal(id);
		setJump({ id, at: Date.now() });
	};

	return (
		<>
			{streaming && (
				<button
					type="button"
					onClick={() => setLive(live === "live" ? "reconnecting" : "live")}
					className="fixed end-3 bottom-14 z-40 w-56 rounded-xl bg-surface px-3 py-2 text-start text-caption text-ink/70 ring-1 ring-ink/12 hover:text-ink"
				>
					{live === "live" ? "Drop the connection" : "Come back online"}
				</button>
			)}
			<WorkspaceView
				account={account}
				workspace={workspace}
				sidebarPinned
				panelOpen={panelOpen}
				onPanelOpenChange={setPanelOpen}
				onSignOut={noop}
				composer={streaming || state === "working" ? "running" : "ready"}
				onSend={noop}
				onStop={() => setLive("stopped")}
				onOpenBotSettings={() => setSettingsOpen(true)}
				botSettings={
					<>
						<BotSettings
							name="Ditto"
							role="Chief of Staff"
							face={<DittoMark bot="Ditto" still />}
							access={connected}
							defaultPair={PAIR}
							override={undefined}
							onOverrideChange={noop}
							open={settingsOpen}
							onOpenChange={setSettingsOpen}
						/>
						<BotMemorySheet
							name="Ditto"
							face={<DittoMark bot="Ditto" still />}
							memory={memory}
							onShowSource={showSource}
							editing={state === "memory-edit" ? "soc2" : undefined}
							versions={state === "memory-versions" ? "soc2" : undefined}
							open={memoryOpen}
							onOpenChange={setMemoryOpen}
						/>
					</>
				}
				panelTab={tab}
				onPanelTabChange={setTab}
				panelTabs={[
					...sampleTabs("Ditto").slice(0, 1),
					memoryTab({ name: "Ditto", memory, onShowSource: showSource }),
				]}
				overlay={
					state === "empty" ? undefined : (
						<>
							<Jumper jump={jump} />
							<ConversationFind
								name="Ditto"
								query={query}
								onQueryChange={setQuery}
								status={found.status}
								results={found.results}
								onRetry={found.retry}
								onReveal={reveal}
								defaultOpen={state.startsWith("find")}
								defaultMemoryOpen={state === "find-memory"}
							/>
						</>
					)
				}
				messages={
					state === "empty" ? undefined : (
						<History
							count={count}
							onCountChange={setCount}
							highlight={highlight}
							frozen={state === "earlier"}
						>
							{live !== undefined ? (
								<LiveExchange live={live} onLiveChange={setLive} />
							) : state === "working" ? (
								<ExchangeItem exchange={{ id: LIVE_ID, message: LIVE_MESSAGE, replies: [] }}>
									<ReplyBubble text="" running work="thinking" />
									<ReplyBubble
										text=""
										running
										work="apps"
										use={{ kind: "read", app: { name: "Notion" } }}
									/>
									<ReplyBubble text="" running work="web" />
									<ReplyBubble text="" running work="computer" />
									<ReplyBubble text="" running work="memory" />
								</ExchangeItem>
							) : state === "interrupted" ? (
								<ExchangeItem
									exchange={{
										id: LIVE_ID,
										message: LIVE_MESSAGE,
										replies: [
											"Here’s Monday’s draft, in last week’s format.\n• Billing migration (PLAT-482)",
										],
									}}
								>
									<InterruptionCard
										access={access}
										interruption="Throttled"
										turnPair={PAIR}
										defaultPair={{ connectionId: "oc", model: "Model B" }}
									/>
									<QueuedBubble>Also add the hiring numbers.</QueuedBubble>
								</ExchangeItem>
							) : null}
						</History>
					)
				}
			/>
		</>
	);
}

function Jumper({ jump }: { jump?: { id: string; at: number } }) {
	const { scrollToMessage } = useMessageScroller();
	useEffect(() => {
		if (!jump) return;
		const frame = requestAnimationFrame(() =>
			scrollToMessage(jump.id, { align: "center", behavior: "smooth" }),
		);
		return () => cancelAnimationFrame(frame);
	}, [jump, scrollToMessage]);
	return null;
}

function History({
	count,
	onCountChange,
	highlight,
	frozen,
	children,
}: {
	count: number;
	onCountChange: (update: (current: number) => number) => void;
	highlight?: string;
	frozen: boolean;
	children: ReactNode;
}) {
	const { scrollToStart } = useMessageScroller();
	const timer = useRef<number>(undefined);
	const [loading, setLoading] = useState(frozen);
	const loadEarlier = useCallback(() => {
		if (frozen || timer.current !== undefined) return;
		setLoading(true);
		timer.current = window.setTimeout(() => {
			timer.current = undefined;
			setLoading(false);
			onCountChange((current) => Math.min(HISTORY.length, current + PAGE));
		}, 900);
	}, [frozen, onCountChange]);
	useEffect(() => () => window.clearTimeout(timer.current), []);
	useEffect(() => {
		if (frozen) requestAnimationFrame(() => scrollToStart());
	}, [frozen, scrollToStart]);

	const loaded = HISTORY.slice(HISTORY.length - count);
	return (
		<ConversationHistory
			ids={loaded.map(({ id }) => id)}
			rowOf={(_, index) => loaded[index]}
			hasEarlier={count < HISTORY.length}
			loadingEarlier={loading && count < HISTORY.length}
			onLoadEarlier={loadEarlier}
			highlight={highlight}
		>
			{children}
		</ConversationHistory>
	);
}

function LiveExchange({ live, onLiveChange }: { live: Live; onLiveChange: (next: Live) => void }) {
	const words = useMemo(() => LIVE_REPLY.split(/(?<=\s)/), []);
	const [shown, setShown] = useState(live === "stopped" ? 14 : 8);
	const behind = useRef(0);

	useEffect(() => {
		if (live === "done" || live === "stopped") return;
		const tick = window.setInterval(() => {
			if (live !== "live") {
				behind.current += 1;
				return;
			}
			const caught = behind.current;
			behind.current = 0;
			setShown((count) => Math.min(words.length, count + 1 + caught));
		}, 90);
		return () => window.clearInterval(tick);
	}, [live, words.length]);

	useEffect(() => {
		if (live === "live" && shown >= words.length) onLiveChange("done");
	}, [live, shown, words.length, onLiveChange]);

	useEffect(() => {
		if (live !== "reconnecting") return;
		const back = window.setTimeout(() => onLiveChange("live"), 2400);
		return () => window.clearTimeout(back);
	}, [live, onLiveChange]);

	return (
		<ExchangeItem exchange={{ id: LIVE_ID, message: LIVE_MESSAGE, replies: [] }}>
			<ReplyBubble
				text={words.slice(0, shown).join("")}
				running={live !== "done" && live !== "stopped"}
			>
				{live === "stopped" ? (
					<ReplyEnded>Stopped</ReplyEnded>
				) : live !== "done" ? (
					<ReplyConnection link={live} name="Ditto" onRetry={() => onLiveChange("reconnecting")} />
				) : null}
			</ReplyBubble>
		</ExchangeItem>
	);
}

const UNDER_150: RememberedFact = {
	id: "under-150",
	versions: [{ text: "Keep updates under 150 words.", when: "Today, 9:14 AM", how: "saved" }],
	source: { kind: "message", exchange: "w-2", when: "Today, 9:14 AM", via: "Writer" },
	unverified: false,
	forgotten: false,
};
const WRITER_FACTS: readonly RememberedFact[] = [
	{
		id: "lead",
		versions: [
			{ text: "Lead with the decision, then the detail.", when: "Thursday, 3:02 PM", how: "saved" },
		],
		source: { kind: "message", exchange: "w-1", when: "Thursday, 3:02 PM" },
		unverified: false,
		forgotten: false,
	},
];
const TEAM_FACTS: readonly RememberedFact[] = [
	{
		id: "bullets",
		versions: [
			{
				text: "Weekly updates are short, in bullet points.",
				when: "Friday, 4:51 PM",
				how: "saved",
			},
		],
		source: { kind: "message", exchange: "fri-3", when: "Friday, 4:51 PM", via: "Ditto" },
		unverified: false,
		forgotten: false,
	},
];

const TEAM: readonly TeamBot[] = [
	{
		id: "writer",
		name: "Writer",
		role: "Drafts and edits",
		face: <DittoMark bot="Writer" still />,
	},
	{
		id: "researcher",
		name: "Researcher",
		role: "Finds and checks",
		face: <DittoMark bot="Researcher" still />,
	},
];

const WRITER: readonly HistoryExchange[] = [
	{
		id: "w-1",
		day: "Today",
		time: "9:10 AM",
		message: "Draft Monday’s update from Ditto’s notes.",
		replies: [
			"Here’s a draft, in your usual bullet points.\n• Billing migration (PLAT-482) merged\n• SOC 2 questionnaire on track for December 12\n• Analytics: PostHog, waiting on the DPA",
		],
	},
	{
		id: "w-2",
		day: "Today",
		time: "9:14 AM",
		message: "Keep my updates under 150 words from now on.",
		replies: ["Will do. This one is 61 words, so it already fits."],
	},
	{
		id: "w-3",
		day: "Today",
		time: "9:16 AM",
		message: "Make that the rule for every bot, not just you.",
		replies: ["I’ve passed it to Ditto for your shared profile."],
	},
];

type Sheet = "ditto" | "writer" | "researcher";

function SharePrototype({ state }: { state: State }) {
	const [activeBot, setActiveBot] = useState<string | undefined>(
		state === "share-panel" ? undefined : state === "share-researcher" ? "researcher" : "writer",
	);
	const [panelOpen, setPanelOpen] = useState(state === "share-panel");
	const asked = state !== "share-private";
	const [share, setShare] = useState<ShareState | undefined>(
		!asked ? undefined : state === "share-pending" ? "pending" : "shared",
	);
	const team = useExampleMemory(share === "shared" ? [...TEAM_FACTS, UNDER_150] : TEAM_FACTS);
	const writer = useExampleMemory(share === "shared" ? WRITER_FACTS : [UNDER_150, ...WRITER_FACTS]);
	const ditto = useExampleMemory(FACTS);
	const researcher = useExampleMemory([]);
	const opensProfile = state === "share-profile" || state === "share-edit";
	const [tab, setTab] = useState<PanelTab["id"]>("memory");
	const [sheet, setSheet] = useState<Sheet | undefined>(opensProfile ? "ditto" : undefined);
	const [highlight, setHighlight] = useState<string>();
	const [jump, setJump] = useState<{ id: string; at: number }>();

	const move = useRef(() => {});
	move.current = () => {
		team.add(UNDER_150);
		writer.remove(UNDER_150.id);
	};
	useEffect(() => {
		if (share !== "pending") return;
		const done = window.setTimeout(() => {
			setShare("shared");
			move.current();
		}, 1800);
		return () => window.clearTimeout(done);
	}, [share]);

	const viewProfile = () => setSheet("ditto");
	const showSource = (id: string) => {
		setSheet(undefined);
		setActiveBot(id.startsWith("w-") ? "writer" : undefined);
		setHighlight(id);
		setJump({ id, at: Date.now() });
		window.setTimeout(() => setHighlight(undefined), 1800);
	};

	const specialist = TEAM.find((bot) => bot.id === activeBot);
	const sheetBot = sheet === "ditto" ? undefined : TEAM.find((bot) => bot.id === sheet);
	const sheetMemory = sheet === "ditto" ? ditto : sheet === "researcher" ? researcher : writer;
	const withShared = sheet === "ditto";

	const writerMessages = WRITER.slice(0, asked ? 3 : 2).map((exchange) => (
		<ExchangeItem key={exchange.id} exchange={exchange} highlighted={highlight === exchange.id}>
			{exchange.id === "w-2" && (
				<ConversationBubble>
					<MemoryReceipt name="Writer" onView={() => setSheet("writer")} />
				</ConversationBubble>
			)}
			{exchange.id === "w-3" && share && (
				<ShareCard
					state={share}
					preference="Keep updates under 150 words."
					from="Writer"
					onView={viewProfile}
					onUndo={() => {
						setShare("undone");
						team.remove(UNDER_150.id);
						writer.add(UNDER_150);
					}}
					onShareAgain={() => setShare("pending")}
				/>
			)}
		</ExchangeItem>
	));
	const researcherMessages = (
		<ExchangeItem
			exchange={{
				id: "r-1",
				message: "Summarise the three analytics vendor reviews.",
				replies: [
					"Here’s the summary, under 150 words.\n• PostHog: strongest session replay; DPA pending\n• Plausible: simplest, no replay\n• Amplitude: most depth, highest price",
				],
			}}
		>
			<ConversationBubble>
				<ProfileCaption how="Kept under 150 words" onView={viewProfile} />
			</ConversationBubble>
		</ExchangeItem>
	);

	return (
		<WorkspaceView
			account={account}
			workspace={workspace}
			sidebarPinned
			bots={TEAM}
			activeBot={activeBot}
			onSelectBot={setActiveBot}
			panelOpen={panelOpen}
			onPanelOpenChange={setPanelOpen}
			onSignOut={noop}
			composer="ready"
			onSend={noop}
			panelTab={tab}
			onPanelTabChange={setTab}
			panelTabs={[
				...sampleTabs("Ditto").slice(0, 1),
				memoryTab({
					name: specialist?.name ?? "Ditto",
					memory: activeBot === "writer" ? writer : activeBot === "researcher" ? researcher : ditto,
					shared: specialist ? undefined : team,
					onShowSource: showSource,
				}),
			]}
			botSettings={
				<BotMemorySheet
					name={sheetBot?.name ?? "Ditto"}
					face={sheetBot?.face ?? <DittoMark bot="Ditto" still />}
					memory={sheetMemory}
					shared={withShared ? team : undefined}
					onShowSource={showSource}
					editing={state === "share-edit" ? UNDER_150.id : undefined}
					open={sheet !== undefined}
					onOpenChange={(open) => !open && setSheet(undefined)}
				/>
			}
			overlay={<Jumper jump={jump} />}
			messages={
				activeBot === "writer" ? (
					writerMessages
				) : activeBot === "researcher" ? (
					researcherMessages
				) : (
					<History count={HISTORY.length} onCountChange={noop} highlight={highlight} frozen={false}>
						{null}
					</History>
				)
			}
		/>
	);
}

function IdlePrototype({ state }: { state: State }) {
	const [sites, setSites] = useState<ApprovedSites>({
		hosts: ["docs.example.com", "github.com"],
		sets: ["dev"],
		everySite: state === "idle-on",
		computer: "confirmed",
	});
	const changeSites = async (change: (now: ApprovedSites) => Partial<ApprovedSites>) => {
		setSites((now) => ({ ...now, ...change(now) }));
		return undefined;
	};
	const [on, setOn] = useState(state === "idle-on");
	const [rules, setRules] = useState<ActionRule<"shell">[]>([
		{
			id: "rule-push",
			effect: "deny",
			kind: "shell",
			pattern: "git push *",
			createdAt: "2026-12-09T10:00:00Z",
		},
		{
			id: "rule-test",
			effect: "allow",
			kind: "shell",
			pattern: "npm test",
			createdAt: "2026-12-08T10:00:00Z",
		},
	]);
	const [section, setSection] = useState<SettingsSection | undefined>("models");
	return (
		<SettingsView
			account={account}
			section={section}
			onOpen={setSection}
			onLink={noop}
			onSignOut={noop}
			panels={{
				models: (
					<>
						<ModelConnections
							connections={connected.connections}
							defaultModel={PAIR}
							onDefaultModelChange={noop}
							onCheckKey={async () => ({ listed: "none", accepted: false })}
							onConnect={never}
							onListModels={async () => "none"}
							onSave={never}
							onCheck={never}
							onDisconnect={never}
						/>
						<IdleBotsSection
							on={on}
							onChange={setOn}
							lastTidied={
								state === "idle-on"
									? "Ditto last tidied today, 3:10 AM · merged 2 facts"
									: undefined
							}
							initialTurnedOff={state === "idle-off-again"}
						/>
					</>
				),
				rules: (
					<ActionRulesSection
						rules={rules}
						onAdd={async (rule) => {
							const id = `rule-${crypto.randomUUID()}`;
							setRules((all) => [...all, { ...rule, id, createdAt: new Date().toISOString() }]);
						}}
						onRemove={(id) => setRules((all) => all.filter((each) => each.id !== id))}
					/>
				),
				sites: (
					<ApprovedSitesSection
						sites={sites}
						onAdd={(host) =>
							changeSites(({ hosts }) => ({ hosts: [...new Set([...hosts, host])] }))
						}
						onRemoveSite={(host) =>
							changeSites(({ hosts }) => ({ hosts: hosts.filter((each) => each !== host) }))
						}
						onRemoveSet={(id) =>
							changeSites(({ sets }) => ({ sets: sets.filter((each) => each !== id) }))
						}
						onLeaveEverySite={() => changeSites(() => ({ everySite: false }))}
					/>
				),
			}}
		/>
	);
}
