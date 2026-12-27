import { useState } from "react";

import { previewAccount, type SettingsSection, SettingsView } from "#/components/account.tsx";
import type { ConnectStart } from "#/components/connect-provider.tsx";
import { IncludedInterruption, type IncludedStop } from "#/components/included-models.tsx";
import {
	type EditStart,
	ModelConnections,
	type ModelConnectionsProps,
} from "#/components/model-connections.tsx";
import type { ChosenModel } from "#/components/model-select.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { WorkspaceView } from "#/components/workspace.tsx";
import { INCLUDED } from "#/lib/model-access.ts";
import {
	type ConnectedModel,
	type ConnectFailure,
	type IncludedMonth,
	type ModelConnection,
	type ProviderAccess,
	type ProviderKind,
	providerName,
} from "#/lib/model-connections.ts";
import { FIXED_ADDRESSES } from "#/lib/provider-address.ts";

import { sampleTabs } from "./-sample.tsx";

export const CONNECTION_STATES = [
	"connections",
	"no-connections",
	"edit",
	"edit-address",
	"edit-reconnect",
	"leave",
] as const;
export const CONNECT_STATES = [
	"connect-provider",
	"connect-key",
	"connect-address",
	"connect-models",
	"connect-typed",
	"connect-no-list",
	"wrong-key",
	"provider-silent",
	"address-silent",
	"address-refused",
	"no-credit",
	"model-unknown",
	"model-no-tools",
] as const;
export const INCLUDED_STATES = [
	"month",
	"month-near",
	"month-reached",
	"month-reached-alone",
	"month-no-limit",
	"month-deployment",
	"included-choose",
	"included-one-down",
	"included-down",
	"included-removed",
] as const;
export const REPLY_STATES = [
	"reply-limit",
	"reply-limit-alone",
	"reply-deployment",
	"reply-down",
	"reply-removed",
	"reply-moved",
] as const;

type PanelState = (
	| typeof CONNECTION_STATES
	| typeof CONNECT_STATES
	| typeof INCLUDED_STATES
)[number];
type ReplyState = (typeof REPLY_STATES)[number];

const STUDIO = "https://models.lovelace.studio/v1";
const NO_LIST = "https://no-list.example.com/v1";
const SILENT = "https://silent.example.com/v1";
const WRONG_KEY = "wrong-key";
const SILENT_KEY = "silent-key";
const UNKNOWN_MODEL = "gpt-7-unreleased";
const NO_CREDIT = "openai/gpt-5.5";
const NO_TOOLS = "text-embedding-4-large";
const OPENROUTER_LISTED = [
	"anthropic/claude-opus-5.6",
	"anthropic/claude-sonnet-5.6",
	"anthropic/claude-haiku-5.5",
	"openai/gpt-6-luna",
	NO_CREDIT,
	"openai/gpt-5.4-mini",
	"google/gemini-3.5-pro",
	"google/gemini-3.5-flash",
	"deepseek/deepseek-v4.1",
	"deepseek/deepseek-v4.1-flash",
	"z-ai/glm-5.3",
	"qwen/qwen4-coder",
	"qwen/qwen4-vl-235b-a22b-instruct-preview",
	"mistralai/mistral-large-4",
	"moonshotai/kimi-k3",
	"x-ai/grok-5",
];
const LISTED: Record<ProviderKind, readonly string[]> = {
	openai: ["gpt-6-luna", "gpt-5.6-luna", "gpt-5.5", "gpt-5.4", "gpt-5.4-mini", NO_TOOLS],
	openrouter: OPENROUTER_LISTED,
	opencode: ["deepseek-v4.1-flash", "glm-5.3", "glm-5.3-flash", "gpt-6-luna"],
	custom: ["llama-5-70b-instruct", "qwen4-coder", "nomic-chat-2"],
};

const model = (id: string, contextWindow = 128_000): ConnectedModel => ({ id, contextWindow });

const SEVERAL: ModelConnection[] = [
	{
		id: "openai",
		kind: "openai",
		name: "OpenAI",
		url: FIXED_ADDRESSES.openai,
		models: [model("gpt-6-luna", 400_000), model("gpt-5.4-mini")],
	},
	{
		id: "openrouter",
		kind: "openrouter",
		name: "OpenRouter",
		url: FIXED_ADDRESSES.openrouter,
		models: [
			model("anthropic/claude-sonnet-5.6", 200_000),
			model("google/gemini-3.5-flash", 1_000_000),
			model("qwen/qwen4-coder"),
			model("moonshotai/kimi-k3"),
			model("deepseek/deepseek-v4.1"),
		],
		trouble: "OutOfCredit",
	},
	{
		id: "opencode",
		kind: "opencode",
		name: "OpenCode",
		url: FIXED_ADDRESSES.opencode,
		models: [model("glm-5.3"), model("deepseek-v4.1-flash")],
		trouble: "ReconnectNeeded",
	},
	{
		id: "studio",
		kind: "custom",
		name: "Studio server",
		url: STUDIO,
		models: [model("llama-5-70b-instruct", 32_000)],
	},
];

const MODEL_C = { id: "model-c", name: "Model C" };
const OTHERS = [
	{ id: "model-f", name: "Model F" },
	{ id: "model-g", name: "Model G" },
];
const RESETS_AT = new Date("2027-01-01T00:00:00Z");
const MONTH: IncludedMonth = {
	models: [MODEL_C, ...OTHERS],
	used: 1_840_000,
	limit: 5_000_000,
	resetsAt: RESETS_AT,
};
const INCLUDED_DEFAULT: ChosenModel = {
	connectionId: INCLUDED,
	model: MODEL_C.id,
	name: MODEL_C.name,
};
const OWN_DEFAULT: ChosenModel = { connectionId: "openai", model: "gpt-6-luna" };

const CONNECT_STARTS: Record<(typeof CONNECT_STATES)[number], ConnectStart> = {
	"connect-provider": { step: "provider" },
	"connect-key": { step: "key" },
	"connect-address": { step: "key", kind: "custom" },
	"connect-models": {
		step: "model",
		kind: "openrouter",
		key: "sample-key",
		listed: LISTED.openrouter,
		accepted: true,
		models: [model("anthropic/claude-sonnet-5.6", 200_000), model("z-ai/glm-5.3")],
	},
	"connect-typed": {
		step: "model",
		key: "sample-key",
		listed: LISTED.openai,
		accepted: true,
		models: [model("gpt-6-luna-2026-12-20", 400_000)],
	},
	"connect-no-list": { step: "model", kind: "custom", url: NO_LIST, key: "sample-key" },
	"wrong-key": { step: "key", key: WRONG_KEY, failure: "KeyRefused" },
	"provider-silent": { step: "key", key: SILENT_KEY, failure: "AddressSilent" },
	"address-silent": {
		step: "key",
		kind: "custom",
		url: SILENT,
		key: "sample-key",
		failure: "AddressSilent",
	},
	"address-refused": {
		step: "key",
		kind: "custom",
		url: "http://localhost:8080/v1",
		key: "sample-key",
		failure: "AddressRefused",
	},
	"no-credit": {
		step: "model",
		kind: "openrouter",
		key: "sample-key",
		listed: LISTED.openrouter,
		accepted: true,
		models: [model(NO_CREDIT)],
		failure: "OutOfCredit",
	},
	"model-unknown": {
		step: "model",
		key: "sample-key",
		listed: LISTED.openai,
		accepted: true,
		models: [model(UNKNOWN_MODEL)],
		failure: "ModelUnknown",
	},
	"model-no-tools": {
		step: "model",
		key: "sample-key",
		listed: LISTED.openai,
		accepted: true,
		models: [model(NO_TOOLS)],
		failure: "ModelWithoutTools",
	},
};

const EDIT_STARTS: Partial<Record<PanelState, EditStart>> = {
	edit: { id: "openrouter", listed: LISTED.openrouter },
	"edit-address": {
		id: "studio",
		url: "https://models-eu.lovelace.studio/v1",
		listed: LISTED.custom,
	},
	"edit-reconnect": { id: "opencode", listed: LISTED.opencode },
};

function monthOf(state: PanelState): IncludedMonth {
	switch (state) {
		case "month-near":
			return { ...MONTH, used: 4_370_000 };
		case "month-reached":
		case "month-reached-alone":
			return { ...MONTH, used: 5_000_000, reached: "account" };
		case "month-no-limit":
			return { ...MONTH, limit: undefined };
		case "month-deployment":
			return { ...MONTH, reached: "deployment" };
		case "included-one-down":
			return { ...MONTH, models: [{ ...MODEL_C, unavailable: true }, ...OTHERS] };
		case "included-down":
			return { ...MONTH, models: MONTH.models.map((each) => ({ ...each, unavailable: true })) };
		case "included-removed":
			return { ...MONTH, models: OTHERS };
		default:
			return MONTH;
	}
}

const isOneOf = <T extends string>(states: readonly T[], state: string): state is T =>
	states.some((each) => each === state);

const noop = () => {};
type Wait = (ms: number) => Promise<void>;

function addressFailure({ url, key }: Pick<ProviderAccess, "url" | "key">) {
	const address = URL.canParse(url) ? new URL(url) : undefined;
	if (
		address?.protocol !== "https:" ||
		address.username ||
		address.hostname === "localhost" ||
		/^\[|^[\d.]+$/.test(address.hostname)
	)
		return "AddressRefused";
	if (url === SILENT || key === SILENT_KEY) return "AddressSilent";
	return key === WRONG_KEY ? "KeyRefused" : undefined;
}

function modelFailure(models: readonly ConnectedModel[]): ConnectFailure | undefined {
	const first = models[0]?.id;
	if (first === UNKNOWN_MODEL) return "ModelUnknown";
	if (first === NO_CREDIT) return "OutOfCredit";
	return first === NO_TOOLS ? "ModelWithoutTools" : undefined;
}

const urlOf = ({ kind, url }: ProviderAccess) => (kind === "custom" ? url : FIXED_ADDRESSES[kind]);

function useSampleConnections(state: PanelState, wait: Wait) {
	const [connections, setConnections] = useState(
		state === "no-connections" || state === "month-reached-alone" ? [] : SEVERAL,
	);
	const [defaultModel, setDefaultModel] = useState<ChosenModel | undefined>(
		isOneOf(INCLUDED_STATES, state) || state === "no-connections" ? INCLUDED_DEFAULT : OWN_DEFAULT,
	);
	return {
		connections,
		defaultModel,
		onDefaultModelChange: setDefaultModel,
		onCheckKey: async (access) => {
			await wait(900);
			const url = urlOf(access);
			return (
				addressFailure({ url, key: access.key }) ?? {
					listed: url === NO_LIST ? "none" : LISTED[access.kind],
					accepted: url !== NO_LIST,
				}
			);
		},
		onConnect: async (access) => {
			await wait(900);
			const url = urlOf(access);
			const failure = addressFailure({ url, key: access.key }) ?? modelFailure(access.models);
			if (failure) return failure;
			const { kind, models } = access;
			const name = providerName(kind, url);
			setConnections((now) => [...now, { id: crypto.randomUUID(), kind, name, url, models }]);
			toast({ message: `${name} is connected`, state: "success" });
		},
		onListModels: async (id) => {
			await wait(600);
			const connection = connections.find((each) => each.id === id);
			return connection ? LISTED[connection.kind] : "none";
		},
		onSave: async (id, { name, url, key, models }) => {
			await wait(900);
			const failure = addressFailure({ url, key: key ?? "" }) ?? modelFailure(models);
			if (failure) return failure;
			setConnections((now) =>
				now.map((each) =>
					each.id === id
						? { ...each, name, url, models, trouble: key ? undefined : each.trouble }
						: each,
				),
			);
		},
		onCheck: async (id) => {
			await wait(900);
			setConnections((now) =>
				now.map((each) => (each.id === id ? { ...each, trouble: undefined } : each)),
			);
		},
		onDisconnect: async (id) => {
			await wait(600);
			setConnections((now) => now.filter((each) => each.id !== id));
			toast(`${connections.find((each) => each.id === id)?.name} is disconnected`);
		},
	} satisfies ModelConnectionsProps;
}

function ConnectionsPanel({ state, wait }: { state: PanelState; wait: Wait }) {
	return (
		<ModelConnections
			{...useSampleConnections(state, wait)}
			included={monthOf(state)}
			initialConnect={isOneOf(CONNECT_STATES, state) ? CONNECT_STARTS[state] : undefined}
			initialEdit={EDIT_STARTS[state]}
			initialLeaving={state === "leave" ? "openrouter" : undefined}
			initialSelectOpen={state === "included-choose"}
		/>
	);
}

function ConnectionsPreview({ state, wait }: { state: PanelState; wait: Wait }) {
	const [section, setSection] = useState<SettingsSection | undefined>("models");
	return (
		<SettingsView
			account={previewAccount}
			section={section}
			onOpen={setSection}
			onLink={noop}
			onSignOut={noop}
			panels={{ models: <ConnectionsPanel state={state} wait={wait} /> }}
		/>
	);
}

const STOPS: Record<ReplyState, IncludedStop> = {
	"reply-limit": { cause: "account", resetsAt: RESETS_AT },
	"reply-limit-alone": { cause: "account", resetsAt: RESETS_AT },
	"reply-deployment": { cause: "deployment", resetsAt: RESETS_AT },
	"reply-down": { cause: "unavailable" },
	"reply-removed": { cause: "removed" },
	"reply-moved": { cause: "account", resetsAt: RESETS_AT },
};
const OWN_PAIR = "gpt-6-luna · OpenAI";

function ReplyPreview({ state, wait }: { state: ReplyState; wait: Wait }) {
	const [panelOpen, setPanelOpen] = useState(false);
	const [carriedOnWith, setCarriedOnWith] = useState(
		state === "reply-moved" ? OWN_PAIR : undefined,
	);
	return (
		<WorkspaceView
			account={previewAccount}
			workspace={{
				workspaceId: "ws-preview",
				chiefOfStaff: { id: "bot-preview", name: "Ditto" },
				computer: "stopped",
			}}
			sidebarPinned
			panelOpen={panelOpen}
			onPanelOpenChange={setPanelOpen}
			onSignOut={noop}
			composer="ready"
			panelTabs={sampleTabs("Ditto").slice(0, 1)}
			messages={
				<MessageScrollerItem messageId="draft">
					<Conversation>
						<ConversationBubble variant="sent">
							<ConversationContent>
								Draft the weekly update from this week’s notes.
							</ConversationContent>
						</ConversationBubble>
						<ConversationBubble>
							<ConversationContent>
								I got through the first two sections. Hiring and the launch date are next.
							</ConversationContent>
						</ConversationBubble>
						<IncludedInterruption
							model={MODEL_C.name}
							stop={STOPS[state]}
							resumePair={state === "reply-limit-alone" ? undefined : OWN_PAIR}
							carriedOnWith={carriedOnWith}
							onResume={async () => {
								await wait(900);
								setCarriedOnWith(OWN_PAIR);
							}}
							onCheck={() => wait(900)}
						/>
					</Conversation>
				</MessageScrollerItem>
			}
		/>
	);
}

export type ConnectionPreviewState = PanelState | ReplyState;

export const CONNECTION_PREVIEW_STATES: readonly ConnectionPreviewState[] = [
	...CONNECTION_STATES,
	...CONNECT_STATES,
	...INCLUDED_STATES,
	...REPLY_STATES,
];

export function ModelConnectionPreview({
	state,
	wait,
}: {
	state: ConnectionPreviewState;
	wait: Wait;
}) {
	return isOneOf(REPLY_STATES, state) ? (
		<ReplyPreview state={state} wait={wait} />
	) : (
		<ConnectionsPreview state={state} wait={wait} />
	);
}
