import { createFileRoute } from "@tanstack/react-router";
import { type ComponentProps, type ReactNode, useState } from "react";

import {
	AppApprovalRequest,
	MissingApp,
	ReconnectRequest,
	UncertainAppRequest,
} from "#/components/app-requests.tsx";
import { AppUseChip } from "#/components/app-use.tsx";
import { AppsPage } from "#/components/apps.tsx";
import { Desk, type DeskDecision, type DeskRequest } from "#/components/desk.tsx";
import { BotSettings } from "#/components/model-access.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { usePolling } from "#/hooks/use-polling.ts";
import type {
	AppApproval,
	AppConnection,
	AppUse,
	ReconnectRequestState,
	UncertainAppChange,
	UnrevokedApp,
} from "#/lib/apps.ts";
import { CONNECT_PROBLEMS } from "#/lib/apps.ts";

import { usePreviewApps } from "./-apps-preview.ts";
import {
	appNamed,
	APPS,
	COMMENT,
	CONNECTIONS,
	CUT_REPOSITORIES,
	DELETION,
	EMAIL_CHANGE,
	GITHUB,
	GMAIL,
	NO_REPOSITORIES,
	NOT_SENT,
	OTHER_ACCOUNT,
	RELEASE,
	RESEARCHER_APPS,
	RULESET,
	SUPPORT_APPS,
	UNCERTAIN,
	UNREAD_REPOSITORIES,
	USES,
	WRITER_APPS,
} from "./-apps-sample.ts";
import { BotAppsPreview, PREVIEW_ACCESS } from "./-bot-apps-preview.tsx";
import { botAt, DITTO, FULL_TEAM, Home, Messages, Said, StateNav, useHome } from "./-sample.tsx";

const PAGE_STATES = [
	"browse",
	"first",
	"loading",
	"unavailable",
	"off",
	"off-connected",
	"cancelled",
	"failed",
	"expired",
	"spent",
	"not-asked",
	"already-connected",
	"connected",
	"connected-github",
	"disconnecting",
	"unrevoked",
	"unrevoked-shared",
	"unrevoked-notice",
] as const;
const STATES = [
	...PAGE_STATES,
	"bot",
	"bot-empty",
	"no-repositories",
	"repositories-unread",
	"repositories-cut",
	"bot-loading",
	"bot-unread",
	"used",
	"working",
	"reconnect",
	"other-account",
	"missing",
	"approve",
	"not-sent",
	"uncertain",
	"desk",
] as const;
type State = (typeof STATES)[number];

export const Route = createFileRoute("/design_/apps")({
	head: () => ({ meta: [{ title: "App connections prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "browse",
	}),
	component: AppDesigns,
});

function AppDesigns() {
	const { state } = Route.useSearch();
	return (
		<>
			<StateNav label="App states" to="/design/apps" states={STATES} state={state} />
			<Preview key={state} state={state} />
		</>
	);
}

const noop = () => {};

interface Doors {
	onSettings: () => void;
	onApps: () => void;
}

const TALKS: Partial<Record<State, { bot: string; talk: (doors: Doors) => ReactNode }>> = {
	used: { bot: "researcher", talk: UsedTalk },
	working: { bot: "researcher", talk: WorkingTalk },
	missing: { bot: "writer", talk: MissingTalk },
	reconnect: { bot: "support", talk: ReconnectTalk },
	"other-account": { bot: "support", talk: OtherAccountTalk },
	approve: { bot: "support", talk: ApproveTalk },
	"not-sent": { bot: "support", talk: NotSentTalk },
	uncertain: { bot: "support", talk: UncertainTalk },
};

const isPage = (state: State): state is PageState => PAGE_STATES.some((each) => each === state);
type PageState = (typeof PAGE_STATES)[number];

const SETTINGS_STATES: readonly State[] = [
	"bot",
	"bot-empty",
	"no-repositories",
	"repositories-unread",
	"repositories-cut",
	"bot-loading",
	"bot-unread",
];

const problemIn = (state: PageState) => CONNECT_PROBLEMS.find((each) => each === state);

function Preview({ state }: { state: State }) {
	const talk = TALKS[state];
	const start = talk?.bot ?? (state === "desk" ? "support" : "researcher");
	const home = useHome(start, false);
	const inBot = SETTINGS_STATES.includes(state);
	const settingsOf = botAt(start);
	const [settings, setSettings] = useState(inBot);
	const [pane, setPane] = useState<"apps" | "desk" | undefined>(
		isPage(state) ? "apps" : state === "desk" ? "desk" : undefined,
	);
	const Talk = talk?.talk;
	return (
		<Home
			home={{
				...home,
				setPlace: (place) => {
					setPane(undefined);
					home.setPlace(place);
				},
			}}
			bots={FULL_TEAM}
			activeBot={pane || home.place === "ditto" ? undefined : home.place}
			apps={{
				open: pane === "apps",
				onOpen: () => setPane("apps"),
				trouble: state === "browse" ? "Gmail: sign in again" : undefined,
			}}
			desk={{
				pending: state === "desk" ? WAITING.length : 0,
				open: pane === "desk",
				onOpen: () => setPane("desk"),
			}}
			main={
				pane === "apps" ? (
					<PagePreview state={isPage(state) ? state : "browse"} />
				) : pane === "desk" ? (
					<DeskPreview
						onOpenApps={() => setSettings(true)}
						onOpenConversation={(id) => {
							setPane(undefined);
							home.setPlace(id);
						}}
					/>
				) : undefined
			}
			messages={
				Talk && home.place === start ? (
					<Talk onSettings={() => setSettings(true)} onApps={() => setPane("apps")} />
				) : undefined
			}
			onOpenSettings={() => setSettings(true)}
			botSettings={
				<BotSettings
					name={settingsOf.name}
					role={settingsOf.role ?? "Specialist"}
					face={settingsOf.face}
					access={PREVIEW_ACCESS}
					defaultPair={{ connectionId: "oc", model: "Model A" }}
					override={undefined}
					onOverrideChange={noop}
					open={settings}
					onOpenChange={setSettings}
					apps={
						<BotAppsPreview
							bot={settingsOf.name}
							read={
								state === "bot-loading" ? "loading" : state === "bot-unread" ? "unread" : "ready"
							}
							start={appsIn(state)}
							onOpenApps={() => {
								setSettings(false);
								setPane("apps");
							}}
						/>
					}
				/>
			}
		/>
	);
}

const appsIn = (state: State) =>
	state === "bot-empty"
		? []
		: state === "no-repositories"
			? NO_REPOSITORIES
			: state === "repositories-unread"
				? UNREAD_REPOSITORIES
				: state === "repositories-cut"
					? CUT_REPOSITORIES
					: state === "missing"
						? WRITER_APPS
						: state === "desk" || state === "other-account"
							? SUPPORT_APPS
							: RESEARCHER_APPS;

const TEAM = [DITTO, ...FULL_TEAM];

const JUST_CONNECTED: Partial<Record<PageState, AppConnection>> = {
	connected: {
		id: "linear",
		app: appNamed("linear"),
		connectedAt: new Date().toISOString(),
		bots: [],
		rules: [],
	},
	"connected-github": {
		id: "github-ada",
		app: GITHUB,
		who: "ada-lovelace",
		connectedAt: new Date().toISOString(),
		bots: [],
		rules: [],
	},
};

function PagePreview({ state }: { state: PageState }) {
	const fresh = JUST_CONNECTED[state];
	const problem = problemIn(state);
	const bare =
		state === "first" ||
		state === "off" ||
		(problem !== undefined && problem !== "already-connected");
	const [unrevoked, setUnrevoked] = useState(state === "unrevoked-notice" ? UNREVOKED : []);
	const { connections, setConnections, change, handlers } = usePreviewApps(
		bare ? [] : fresh ? [...CONNECTIONS.filter(({ id }) => id !== fresh.id), fresh] : CONNECTIONS,
		TEAM,
	);
	const [catalogue, setCatalogue] = useState<ComponentProps<typeof AppsPage>["catalogue"]>(
		state === "loading" || state === "unavailable" || state === "off"
			? { state }
			: state === "off-connected"
				? { state: "off" }
				: { state: "ready", apps: APPS },
	);
	return (
		<AppsPage
			catalogue={catalogue}
			connections={connections}
			unrevoked={unrevoked}
			opened={problem ? GITHUB : fresh?.app}
			problem={problem}
			justConnected={fresh?.id}
			{...handlers}
			onConnect={async () => "This preview doesn’t leave for a real app."}
			onReconnect={async (id) => {
				change(id, (was) => ({ ...was, expired: false }));
				return undefined;
			}}
			onDisconnect={async (id) => {
				if (state === "disconnecting") return new Promise<never>(noop);
				setConnections((was) => was.filter((each) => each.id !== id));
				if (state === "unrevoked") return { revoked: false, why: "trying-again" };
				if (state === "unrevoked-shared") return { revoked: false, why: "shared" };
				return { revoked: true };
			}}
			onSeenUnrevoked={async (id) => {
				setUnrevoked((was) => was.filter((each) => each.id !== id));
				return undefined;
			}}
			onReload={() => setCatalogue({ state: "ready", apps: APPS })}
		/>
	);
}

const UNREVOKED: readonly UnrevokedApp[] = [
	{ id: "github-old", app: GITHUB, who: "ada-lovelace", why: "not-possible" },
	{ id: "gmail-old", app: GMAIL, who: "ada@home.example", why: "trying-again" },
];

function Reply({ use, children }: { use: AppUse; children?: string }) {
	return (
		<Conversation>
			<ConversationBubble className="w-full">
				<AppUseChip use={use} />
			</ConversationBubble>
			{children && (
				<ConversationBubble>
					<ConversationContent className="whitespace-pre-line">{children}</ConversationContent>
				</ConversationBubble>
			)}
		</Conversation>
	);
}

const TOP_ISSUES =
	"Three stand out:\n• #482 Checkout fails on Safari 19, 31 reactions\n• #479 Invoices show the wrong tax, 18 reactions\n• #465 Dark mode flashes on load, 12 reactions";

function UsedTalk() {
	return (
		<Messages>
			<Said you>What are the top issues in acme/web?</Said>
			<Reply use={USES.read}>{TOP_ISSUES}</Reply>
			<Said you>Which of those is the oldest?</Said>
			<Reply use={USES.earlier}>#465, the dark mode flash. It was opened on October 2.</Reply>
			<Said you>Tell people on 482 that it’s fixed.</Said>
			<Reply use={USES.changed}>Done. My comment is on #482.</Reply>
			<Said you>Did any customer email me about it?</Said>
			<Reply use={USES.failed}>
				I couldn’t reach Gmail just now. Ask me again in a few minutes.
			</Reply>
		</Messages>
	);
}

function WorkingTalk() {
	const [reads, setReads] = useState(0);
	usePolling({
		read: async () => true,
		onAnswer: () => setReads((was) => was + 1),
		everyMs: 2_500,
	});
	const working = reads % 2 === 1;
	return (
		<Messages>
			<Said you>What are the top issues in acme/web?</Said>
			<Reply use={working ? USES.working : USES.read}>{working ? undefined : TOP_ISSUES}</Reply>
		</Messages>
	);
}

function ReconnectTalk({ onSettings }: Doors) {
	return <Reconnecting onOpenApps={onSettings} />;
}

function OtherAccountTalk({ onSettings }: Doors) {
	return <Reconnecting signedInAs={OTHER_ACCOUNT} onOpenApps={onSettings} />;
}

function Reconnecting({ signedInAs, onOpenApps }: { signedInAs?: string; onOpenApps: () => void }) {
	const [request, setRequest] = useState<ReconnectRequestState>({
		app: GMAIL,
		who: "ada@acme.example",
		status: "waiting",
	});
	return (
		<Messages>
			<Said you>Reply to the refund email from this morning.</Said>
			<Conversation>
				<ReconnectRequest
					request={request}
					bot="Support"
					onAnswer={async (answer) => {
						setRequest({
							...request,
							status: answer === "not-now" ? "declined" : signedInAs ? "different" : "reconnected",
							signedInAs,
						});
						return undefined;
					}}
					onOpenApps={onOpenApps}
				/>
			</Conversation>
		</Messages>
	);
}

function MissingTalk({ onSettings, onApps }: Doors) {
	return (
		<Messages>
			<Said you>What did the customer say in yesterday’s email?</Said>
			<Conversation>
				<MissingApp app={GMAIL} bot="Writer" accounts={2} onOpen={onSettings} />
			</Conversation>
			<Said you>Did anyone answer in Slack?</Said>
			<Conversation>
				<MissingApp app={appNamed("slack")} bot="Writer" accounts={0} onOpen={onApps} />
			</Conversation>
		</Messages>
	);
}

const answered = (
	approval: AppApproval,
	decision: "approve" | "always" | "decline",
): AppApproval => ({
	...approval,
	status: decision === "decline" ? "declined" : "used",
	always: decision === "always",
});

function ApprovalPreview({ start }: { start: AppApproval }) {
	const [approval, setApproval] = useState(start);
	return (
		<Conversation>
			<AppApprovalRequest
				approval={approval}
				bot="Support"
				onAnswer={async (decision) => {
					setApproval(answered(approval, decision));
					return undefined;
				}}
			/>
		</Conversation>
	);
}

function ApproveTalk() {
	return (
		<Messages>
			<Said you>
				Answer Marco, tidy up the branch rules, and tell people on 482 that it’s fixed.
			</Said>
			{[EMAIL_CHANGE, DELETION, RULESET, COMMENT, RELEASE].map((change) => (
				<ApprovalPreview key={change.change.action} start={change} />
			))}
		</Messages>
	);
}

function NotSentTalk() {
	return (
		<Messages>
			<Said you>Tell people on 482 that it’s fixed, and delete the old branch.</Said>
			{NOT_SENT.map((change) => (
				<ApprovalPreview key={change.change.action} start={change} />
			))}
		</Messages>
	);
}

function UncertainTalk() {
	const [uncertain, setUncertain] = useState<UncertainAppChange>(UNCERTAIN);
	return (
		<Messages>
			<Said you>Answer Marco about the checkout.</Said>
			<Conversation>
				<UncertainAppRequest
					uncertain={uncertain}
					onAnswer={async (status) => {
						setUncertain({ ...uncertain, status });
						return undefined;
					}}
				/>
			</Conversation>
		</Messages>
	);
}

const SUPPORT = botAt("support");
const REFUND = "refund";
const WAITING: readonly DeskRequest[] = [
	{
		id: "reply",
		bot: SUPPORT,
		task: "Answer Marco about the checkout",
		waited: 18,
		kind: "app-uncertain",
		uncertain: UNCERTAIN,
	},
	{
		id: "comment",
		bot: SUPPORT,
		task: "Tell people on 482 that it’s fixed",
		waited: 6,
		kind: "app-change",
		approval: COMMENT,
	},
	{
		id: "calendar",
		bot: botAt("scheduler"),
		task: "Find an hour with Marco this week",
		waited: 3,
		kind: "reconnect",
		reconnect: { app: GMAIL, who: "ada@acme.example", status: "waiting" },
	},
	{
		id: REFUND,
		bot: SUPPORT,
		task: "Reply to the refund email",
		waited: 2,
		kind: "reconnect",
		reconnect: { app: GMAIL, who: "ada@acme.example", status: "waiting" },
	},
	...[
		{ id: "invoice", task: "Send Marco the new invoice", approval: EMAIL_CHANGE },
		{ id: "rules", task: "Tidy up the branch rules", approval: RULESET },
		{ id: "branch", task: "Clear out old branches", approval: DELETION },
	].map((each) => ({ ...each, bot: SUPPORT, waited: 1, kind: "app-change" as const })),
];

function settle(request: DeskRequest, decision: DeskDecision): DeskRequest {
	const at = (label: string) => ({ label, where: "desk" as const, at: "2:31 PM" });
	if (request.kind === "app-change" && decision.kind === "approval") {
		return {
			...request,
			approval: answered(request.approval, decision.decision),
			answered: at(decision.decision === "decline" ? "Denied" : "Allowed"),
		};
	}
	if (request.kind === "app-uncertain" && decision.kind === "uncertain") {
		return {
			...request,
			uncertain: { ...request.uncertain, status: decision.decision },
			answered: at(decision.decision === "once" ? "One more try" : "Not tried again"),
		};
	}
	if (request.kind === "reconnect" && decision.kind === "reconnect") {
		const back = decision.answer === "reconnect";
		if (back && request.id === REFUND) {
			return {
				...request,
				reconnect: { ...request.reconnect, status: "different", signedInAs: OTHER_ACCOUNT },
				answered: at("Signed in with a different account"),
			};
		}
		return {
			...request,
			reconnect: { ...request.reconnect, status: back ? "reconnected" : "declined" },
			answered: at(back ? "Reconnected" : "Not now"),
		};
	}
	return request;
}

function DeskPreview({
	onOpenApps,
	onOpenConversation,
}: {
	onOpenApps: (bot: string) => void;
	onOpenConversation: (bot: string) => void;
}) {
	const [requests, setRequests] = useState(WAITING);
	return (
		<Desk
			requests={requests}
			onAnswer={async (id, decision) => {
				setRequests((was) =>
					was.map((request) => (request.id === id ? settle(request, decision) : request)),
				);
				return undefined;
			}}
			onReadList={async () => "Pasting a list isn’t in this preview."}
			onOpenConversation={onOpenConversation}
			onOpenApps={onOpenApps}
		/>
	);
}
