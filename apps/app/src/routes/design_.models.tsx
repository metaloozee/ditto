import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { previewAccount } from "#/components/account.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import {
	BotSettings,
	type ComposerMode,
	InterruptionCard,
	QueuedBubble,
} from "#/components/model-access.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { WorkspaceView } from "#/components/workspace.tsx";
import { cn } from "#/lib/cn.ts";
import { canMessage, type Interruption, type ModelAccess, type Pair } from "#/lib/model-access.ts";
import { type ConnectionTrouble, type ModelConnection } from "#/lib/model-connections.ts";
import type { Workspace } from "#/lib/workspace.ts";

import {
	CONNECT_STATES,
	CONNECTION_PREVIEW_STATES,
	CONNECTION_STATES,
	INCLUDED_STATES,
	ModelConnectionPreview,
	REPLY_STATES,
} from "./-model-connections-sample.tsx";
import { sampleTabs } from "./-sample.tsx";

const BOT = ["bot-default", "bot-override", "bot-lost-model"] as const;
const CHAT = [
	"no-model",
	"running",
	"limit",
	"limit-same",
	"no-credit-card",
	"unavailable-card",
	"reconnect-card",
	"settled",
] as const;
const STATES = [...BOT, ...CHAT, ...CONNECTION_PREVIEW_STATES] as const;
type State = (typeof STATES)[number];

const PAIR_A: Pair = { connectionId: "oc", model: "Model A" };
const PAIR_B: Pair = { connectionId: "oc", model: "Model B" };
const LOST_PAIR: Pair = { connectionId: "oc", model: "Model E" };
const RESETS_AT = new Date(new Date().setHours(15, 40, 0, 0));

const connection = (
	id: string,
	name: string,
	models: readonly string[],
	trouble?: ConnectionTrouble,
	resetsAt?: Date,
): ModelConnection => ({
	id,
	kind: "opencode",
	name,
	url: "https://opencode.ai/inference/openai/v1",
	models: models.map((model) => ({ id: model, contextWindow: 128_000 })),
	trouble,
	resetsAt,
});
const opencode = (trouble?: ConnectionTrouble, resetsAt?: Date) =>
	connection("oc", "OpenCode", ["Model A", "Model B"], trouble, resetsAt);
const REFUSED = connection("oc-2", "Work OpenCode", ["Model D"], "ReconnectNeeded");

const workspace: Workspace = {
	workspaceId: "ws-preview",
	chiefOfStaff: { id: "bot-preview", name: "Ditto" },
	computer: "stopped",
};
const noop = () => {};
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const Route = createFileRoute("/design_/models")({
	head: () => ({ meta: [{ title: "Model access prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "connections",
	}),
	component: ModelDesigns,
});

function ModelDesigns() {
	const { state } = Route.useSearch();
	const connecting = CONNECTION_PREVIEW_STATES.find((each) => each === state);
	return (
		<>
			<nav
				aria-label="Model access states"
				className="fixed end-3 bottom-3 z-60 max-w-[calc(100vw-1.5rem)] rounded-xl bg-surface p-1 ring-1 ring-ink/12 max-sm:top-3 max-sm:bottom-auto sm:max-w-xl"
			>
				<details open className="group">
					<summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-2 py-1 text-caption text-ink/70 select-none [&::-webkit-details-marker]:hidden">
						<span>
							State: <span className="text-ink">{state}</span>
						</span>
						<span className="group-open:hidden">Show</span>
						<span className="hidden group-open:inline">Hide</span>
					</summary>
					<div className="flex max-h-[40dvh] flex-col gap-1 overflow-y-auto pt-1">
						<Switcher items={CONNECTION_STATES} current={state} label="Providers" />
						<Switcher items={CONNECT_STATES} current={state} label="Connect" />
						<Switcher items={INCLUDED_STATES} current={state} label="Included" />
						<Switcher items={REPLY_STATES} current={state} label="Reply" />
						<Switcher items={BOT} current={state} label="Bot" />
						<Switcher items={CHAT} current={state} label="Chat" />
					</div>
				</details>
			</nav>
			{connecting ? (
				<ModelConnectionPreview key={state} state={connecting} wait={wait} />
			) : (
				<WorkspacePrototype key={state} state={state} />
			)}
		</>
	);
}

const INTERRUPTIONS: Partial<Record<State, Interruption>> = {
	limit: "Throttled",
	"limit-same": "Throttled",
	"no-credit-card": "OutOfCredit",
	"unavailable-card": "Unavailable",
	"reconnect-card": "ReconnectNeeded",
	settled: "Settled",
};

function WorkspacePrototype({ state }: { state: State }) {
	const [panelOpen, setPanelOpen] = useState(false);
	const [settingsOpen, setSettingsOpen] = useState(state.startsWith("bot"));
	const [override, setOverride] = useState<Pair | undefined>(
		state === "bot-override" ? PAIR_B : state === "bot-lost-model" ? LOST_PAIR : undefined,
	);
	const [resumed, setResumed] = useState<Pair>();
	const interruption = resumed ? "Settled" : INTERRUPTIONS[state];
	const trouble = interruption === "Settled" ? undefined : interruption;
	const access: ModelAccess =
		state === "no-model"
			? { connections: [REFUSED] }
			: {
					connections: [opencode(trouble, state === "limit" ? RESETS_AT : undefined), REFUSED],
					included: {
						models: [{ id: "model-c", name: "Model C" }],
						used: 0,
						resetsAt: new Date("2027-01-01T00:00:00Z"),
					},
				};
	const defaultPair = state === "limit-same" ? PAIR_A : PAIR_B;
	const composer: ComposerMode = !canMessage(access)
		? "no-model"
		: state === "running"
			? "running"
			: "ready";

	return (
		<WorkspaceView
			account={previewAccount}
			workspace={workspace}
			sidebarPinned
			panelOpen={panelOpen}
			onPanelOpenChange={setPanelOpen}
			onSignOut={noop}
			composer={composer}
			onOpenBotSettings={() => setSettingsOpen(true)}
			panelTabs={sampleTabs("Ditto").slice(0, 1)}
			botSettings={
				<BotSettings
					name="Ditto"
					role="Chief of Staff"
					face={<DittoMark bot="Ditto" still />}
					access={access}
					defaultPair={PAIR_A}
					override={override}
					onOverrideChange={setOverride}
					open={settingsOpen}
					onOpenChange={setSettingsOpen}
				/>
			}
			messages={
				<MessageScrollerItem messageId="draft">
					<Conversation>
						<ConversationBubble variant="sent">
							<ConversationContent>
								Draft the weekly update from this week’s notes.
							</ConversationContent>
						</ConversationBubble>
						{state === "no-model" ? (
							<ConversationBubble>
								<ConversationContent>
									Hi, I’m Ditto. Connect a model in Settings and I’ll get started.
								</ConversationContent>
							</ConversationBubble>
						) : (
							<ConversationBubble>
								<ConversationContent>
									{state === "running"
										? "Reading the notes now. Three files so far."
										: "I got through the first two sections, then the model stopped answering."}
								</ConversationContent>
							</ConversationBubble>
						)}
						{interruption && (
							<InterruptionCard
								access={access}
								interruption={interruption}
								turnPair={PAIR_A}
								defaultPair={defaultPair}
								settledPair={resumed ?? PAIR_B}
								onResume={setResumed}
								onCheck={() => wait(1200)}
							/>
						)}
						{interruption && interruption !== "Settled" && (
							<QueuedBubble>Also add the hiring numbers.</QueuedBubble>
						)}
					</Conversation>
				</MessageScrollerItem>
			}
		/>
	);
}

function Switcher<T extends State>({
	items,
	current,
	label,
}: {
	items: readonly T[];
	current: State;
	label: string;
}) {
	return (
		<div className="flex flex-wrap items-center gap-1">
			<span className="w-16 ps-2 text-caption text-ink/70">{label}</span>
			{items.map((name) => (
				<Link
					key={name}
					to="/design/models"
					search={{ state: name }}
					className={cn(
						"rounded-lg px-2 py-1 text-caption text-ink/70",
						name === current && "bg-ink/6 text-ink",
					)}
					aria-current={name === current ? "page" : undefined}
				>
					{name}
				</Link>
			))}
		</div>
	);
}
