import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import { AppsPage } from "#/components/apps.tsx";
import { BotSettings } from "#/components/model-access.tsx";
import {
	PullRequestLink,
	PushApprovalRequest,
	UncertainPushRequest,
	WorkflowPushRefused,
} from "#/components/push-requests.tsx";
import {
	SITE_SET_CHOICES,
	SiteRequest,
	type SiteRequestState,
} from "#/components/site-request.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import type { BotApp, PrivateCode } from "#/lib/apps.ts";
import type { ProposedPush, PushApproval, UncertainPush } from "#/lib/pushes.ts";

import { APPS, CONNECTIONS, GITHUB, RESEARCHER_APPS } from "./-apps-sample.ts";
import { BotAppsPreview, PREVIEW_ACCESS } from "./-bot-apps-preview.tsx";
import {
	LONG_PULL_REQUEST,
	MANY_FILES,
	NEWER_PUSH,
	OTHER_PULL_REQUEST,
	PULL_REQUEST,
	PUSH,
	WORKFLOW_PUSH,
} from "./-pushes-sample.ts";
import { botAt, Home, StateNav, useHome } from "./-sample.tsx";

const ADDED: PrivateCode = { state: "added", repositories: 20 };

const GITHUB_STATES = {
	new: { state: "absent" },
	"signed-in": { state: "absent" },
	connected: ADDED,
	cancelled: { state: "absent", problem: "cancelled" },
	failed: { state: "absent", problem: "failed" },
	removed: { state: "absent", problem: "removed" },
	"not-set-up": { state: "not-set-up" },
} as const satisfies Record<string, PrivateCode>;

const BOT_STATES = { bot: true, "bot-without-code": false } as const;

const SITE_STATES = {
	sites: ["acme/web"],
	"sites-many": ["acme/web", "acme/api", "acme/billing", "acme/auth-service", "acme/infra"],
	"sites-without-code": [],
	"sites-allowed": ["acme/web"],
} as const satisfies Record<string, readonly string[]>;

const TALKS = {
	push: <Pushing />,
	"push-many-files": <Pushing push={MANY_FILES} />,
	"push-changed": <ChangedPush />,
	"push-workflow": <RefusedPush />,
	"push-checking": <LostPush status="checking" />,
	"push-missing": <LostPush status="missing" />,
	"push-allowed": <Pushing status="approved" />,
	"push-denied": <Pushing status="declined" />,
	"push-expired": <Pushing status="expired" />,
	pull: (
		<>
			<Received>The fix is ready for review. 50 runs in a row passed.</Received>
			<PullRequestLink pull={PULL_REQUEST} />
		</>
	),
	"pull-long": (
		<>
			<Received>The fix is ready for review. 50 runs in a row passed.</Received>
			<PullRequestLink pull={LONG_PULL_REQUEST} />
		</>
	),
	"pull-several": (
		<>
			<Received>Both pull requests are open.</Received>
			<PullRequestLink pull={PULL_REQUEST} />
			<PullRequestLink pull={OTHER_PULL_REQUEST} />
		</>
	),
} as const satisfies Record<string, ReactNode>;

type GitHubState = keyof typeof GITHUB_STATES;
type BotState = keyof typeof BOT_STATES;
type SiteState = keyof typeof SITE_STATES;
type TalkState = keyof typeof TALKS;
type State = GitHubState | BotState | SiteState | TalkState;

const isIn = <K extends string>(states: Record<K, unknown>, state: unknown): state is K =>
	typeof state === "string" && Object.hasOwn(states, state);

const ALL = { ...GITHUB_STATES, ...BOT_STATES, ...SITE_STATES, ...TALKS };

export const Route = createFileRoute("/design_/private-repositories")({
	head: () => ({ meta: [{ title: "Private repositories prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: isIn(ALL, search.state) ? search.state : "new",
	}),
	component: PrivateRepositoryDesigns,
});

function PrivateRepositoryDesigns() {
	const { state } = Route.useSearch();
	return (
		<>
			<StateNav
				label="Private repository states"
				to="/design/private-repositories"
				states={Object.keys(ALL)}
				state={state}
			/>
			<Preview key={state} state={state} />
		</>
	);
}

function Preview({ state }: { state: State }) {
	if (isIn(GITHUB_STATES, state)) return <GitHubInApps state={state} />;
	if (isIn(BOT_STATES, state)) return <RepositoriesOfBot hasPrivateCode={BOT_STATES[state]} />;
	if (isIn(SITE_STATES, state)) {
		return (
			<Talk asked="Check our checkout against Stripe’s docs.">
				<EverySite repositories={SITE_STATES[state]} isAllowed={state === "sites-allowed"} />
			</Talk>
		);
	}
	return <Talk asked="Fix the flaky checkout test and open a pull request.">{TALKS[state]}</Talk>;
}

const nothing = async () => undefined;

function GitHubInApps({ state }: { state: GitHubState }) {
	const home = useHome("ditto", false);
	const [connections, setConnections] = useState(
		state === "new" ? [] : CONNECTIONS.filter(({ app }) => app === GITHUB),
	);
	const [access, setAccess] = useState<PrivateCode>(GITHUB_STATES[state]);
	const [returns, setReturns] = useState(0);
	return (
		<Home
			home={home}
			threads={[]}
			apps={{ open: true, onOpen: () => {} }}
			main={
				<AppsPage
					key={returns}
					catalogue={{ state: "ready", apps: APPS }}
					connections={connections}
					privateCode={{
						access,
						onChoose: async () => {
							setAccess(ADDED);
							return undefined;
						},
					}}
					opened={GITHUB}
					onConnect={async () => {
						setConnections(CONNECTIONS.filter(({ app }) => app === GITHUB));
						setReturns((was) => was + 1);
						return undefined;
					}}
					onReconnect={nothing}
					onDisconnect={async () => {
						setConnections([]);
						setAccess({ state: "absent" });
						return { revoked: true };
					}}
					onSeenUnrevoked={nothing}
					onRemoveRule={async (_, rule) => {
						setConnections((was) =>
							was.map((each) => ({ ...each, rules: each.rules.filter(({ id }) => id !== rule) })),
						);
						return undefined;
					}}
					onReload={() => {}}
				/>
			}
		/>
	);
}

const withPrivateCode = (apps: readonly BotApp[], hasPrivateCode: boolean): readonly BotApp[] =>
	apps.map(({ repositories, ...app }) => ({
		...app,
		...(repositories && { repositories: { ...repositories, hasPrivateCode } }),
	}));

function RepositoriesOfBot({ hasPrivateCode }: { hasPrivateCode: boolean }) {
	const home = useHome("researcher", false);
	const [open, setOpen] = useState(true);
	const bot = botAt("researcher");
	return (
		<Home
			home={home}
			threads={[]}
			onOpenSettings={() => setOpen(true)}
			botSettings={
				<BotSettings
					name={bot.name}
					role={bot.role ?? "Specialist"}
					face={bot.face}
					access={PREVIEW_ACCESS}
					defaultPair={{ connectionId: "oc", model: "Model A" }}
					override={undefined}
					onOverrideChange={() => {}}
					open={open}
					onOpenChange={setOpen}
					apps={
						<BotAppsPreview
							bot={bot.name}
							start={withPrivateCode(RESEARCHER_APPS, hasPrivateCode)}
							onOpenApps={() => {}}
						/>
					}
				/>
			}
		/>
	);
}

function Received({ children }: { children: ReactNode }) {
	return (
		<ConversationBubble>
			<ConversationContent>{children}</ConversationContent>
		</ConversationBubble>
	);
}

function Talk({ asked, children }: { asked: string; children: ReactNode }) {
	const home = useHome("ditto", false);
	return (
		<Home
			home={home}
			threads={[]}
			messages={
				<MessageScrollerItem messageId="private-repositories">
					<Conversation>
						<ConversationBubble variant="sent">
							<ConversationContent>{asked}</ConversationContent>
						</ConversationBubble>
						{children}
					</Conversation>
				</MessageScrollerItem>
			}
		/>
	);
}

const DOCS = { host: "docs.stripe.com", url: "https://docs.stripe.com/payments/checkout" };

function EverySite({
	repositories,
	isAllowed,
}: {
	repositories: readonly string[];
	isAllowed: boolean;
}) {
	const [request, setRequest] = useState<SiteRequestState>(
		isAllowed
			? { ...DOCS, status: "allowed", answer: { kind: "all" } }
			: { ...DOCS, status: "pending" },
	);
	return (
		<SiteRequest
			request={request}
			task="Check our checkout against Stripe’s docs"
			sets={SITE_SET_CHOICES}
			privateCode={{ repositories, askedBy: "Ditto" }}
			initialChoice={isAllowed ? undefined : "all"}
			onAnswer={async (answer) => {
				setRequest({
					...DOCS,
					status: answer.kind === "not-now" ? "declined" : "allowed",
					answer,
				});
				return undefined;
			}}
			onUndo={async () => {
				setRequest({ ...DOCS, status: "pending" });
				return undefined;
			}}
			onReadList={async () => "This preview doesn’t read lists."}
		/>
	);
}

function Approval({ push, status: first }: PushApproval) {
	const [status, setStatus] = useState(first);
	return (
		<>
			<PushApprovalRequest
				approval={{ push, status }}
				app={GITHUB}
				bot="Ditto"
				onAnswer={async (decision) => {
					setStatus(decision === "approve" ? "used" : "declined");
					return undefined;
				}}
			/>
			{status === "used" && (
				<>
					<Received>The pull request is open.</Received>
					<PullRequestLink pull={{ ...PULL_REQUEST, title: push.title }} />
				</>
			)}
		</>
	);
}

function Pushing({
	push = PUSH,
	status = "pending",
}: {
	push?: ProposedPush;
	status?: PushApproval["status"];
}) {
	return (
		<>
			<Received>The fix is ready. I need your OK to push it and open a pull request.</Received>
			<Approval push={push} status={status} />
		</>
	);
}

function ChangedPush() {
	return (
		<>
			<Approval push={PUSH} status="replaced" />
			<Received>I found one more test to fix, so there’s a new commit.</Received>
			<Approval push={NEWER_PUSH} status="pending" />
		</>
	);
}

function RefusedPush() {
	return (
		<>
			<Received>The fix works, but I can’t push it as it is.</Received>
			<WorkflowPushRefused refused={WORKFLOW_PUSH} bot="Ditto" />
		</>
	);
}

function LostPush({ status: first }: { status: UncertainPush["status"] }) {
	const [status, setStatus] = useState(first);
	return (
		<>
			<Received>GitHub didn’t answer when I pushed.</Received>
			<UncertainPushRequest
				uncertain={{ push: PUSH, sentAt: "2:34 PM", status }}
				app={GITHUB}
				onAnswer={async (answer) => {
					setStatus(answer);
					return undefined;
				}}
			/>
		</>
	);
}
