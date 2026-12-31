import type { Rpc } from "@cloudflare/workers-types";

import type { AppFailure, CatalogueAction, ChangeAnswer } from "./app-rpc.ts";
import type {
	ConnectedApp,
	ConnectReturn,
	Disconnected,
	OfferedApps,
	CodeProblem,
	PrivateCode,
	UnrevokedApp,
	WhyUnrevoked,
} from "./lib/apps.ts";
import type { OperatorModel } from "./lib/included-settings.ts";
import type { ConnectionState, Pair } from "./lib/model-access.ts";
import type {
	ConnectedModel,
	ConnectFailure,
	ConnectionEdit,
	FaultState,
	IncludedMonth,
	KeyAnswer,
	ModelConnection,
	NewConnection,
	ProviderAccess,
	ProviderKind,
} from "./lib/model-connections.ts";
import type { OpenedPullRequest } from "./lib/pushes.ts";
import type { LimitScope } from "./lib/spending.ts";
import type { CredentialsTestRpc } from "./lib/test-stage.ts";
import type { GitRefusal } from "./private-git.ts";
import type { AnsweredVia } from "./workspace-rpc.ts";

export type RepositoryUse = "read" | "look" | "push" | "open-pull-request";

export interface BranchStanding {
	into: string;
	intoCommit: string;
	commit: string | null;
}

export interface PullRequestOrder {
	branch: string;
	into: string;
	commit: string;
	title: string;
	body: string;
}

export type PullRequestAnswer =
	| { opened: OpenedPullRequest }
	| { refused: GitRefusal | "refused-by-github" }
	| { lost: true };

export interface ModelAccessView {
	connections: (Omit<ModelConnection, "resetsAt"> & { resetsAt?: string })[];
	defaultPair: Pair | null;
	included?: Omit<IncludedMonth, "resetsAt"> & { resetsAt: string };
}

export interface Fault {
	state: FaultState;
	resetsAt?: string;
	spendingLimit?: LimitScope;
}

export interface MetFault {
	fault: Fault;
	at: string;
	keyId?: string;
}

export interface GrantedPair {
	pair: Pair;
	isRecovering?: true;
}

export interface OwnGrant extends GrantedPair {
	key: string;
	keyId: string;
	kind: ProviderKind;
	url: string;
	model: ConnectedModel;
}

export interface IncludedGrant extends GrantedPair {
	included:
		| "workers-ai"
		| { url: string; model: Pick<OperatorModel, "id" | "contextWindow" | "maxTokens"> };
}

export interface NoModel {
	refused: "no-model";
	gone?: { what: "connection" | "model"; pair: Pair };
}

export type Grant =
	| OwnGrant
	| IncludedGrant
	| NoModel
	| { refused: "interrupted"; pair: Pair; fault: Fault };

export interface Tidy {
	botId: string;
	at: string;
	merged: number;
	dropped: number;
}

export interface IdleBots {
	on: boolean;
	last?: Tidy;
}

export interface IdleBotsView {
	on: boolean;
	last?: Omit<Tidy, "botId"> & { bot: string };
}

export type AppConnectRefusal =
	| "off"
	| "unavailable"
	| "not-offered"
	| "not-asked"
	| "not-connected";

export type NameRefusal =
	| Extract<AppConnectRefusal, "off" | "unavailable" | "not-connected">
	| "name-taken";

export interface AppReturn {
	attemptId: string;
	accountId?: string;
	failed: boolean;
}

export interface AppRepository {
	id: number;
	name: string;
}

export interface ListedRepositories {
	repositories: AppRepository[];
	isCut?: true;
}

export type AppRepositories = ListedRepositories | { refused: "not-connected" | "unavailable" };

export type PrivateCodeStartRefusal = "off" | "not-one-account" | "unavailable";

export interface PrivateCodeReturn {
	state?: string;
	code?: string;
	isDenied: boolean;
	awaitsOrganization: boolean;
}

export type PrivateCodeFinish = { goTo: string } | { problem: CodeProblem } | { added: true };

export type PrivateRepositoryOpening =
	| { token: string; isPrivate: boolean }
	| { refused: GitRefusal };

export interface CredentialsRpc extends Rpc.DurableObjectBranded, CredentialsTestRpc {
	view(): Promise<ModelAccessView>;
	idleBots(): Promise<IdleBots>;
	letIdleBotsTidy(on: boolean): Promise<void>;
	idleGrant(pair: Pair | null): Promise<Grant | { refused: "off" }>;
	tidied(tidy: Tidy): Promise<void>;
	checkKey(access: ProviderAccess): Promise<KeyAnswer | { failure: ConnectFailure }>;
	listModels(connectionId: string): Promise<KeyAnswer["listed"] | null>;
	connectProvider(asked: NewConnection): Promise<{ id: string } | { failure: ConnectFailure }>;
	edit(
		connectionId: string,
		edit: ConnectionEdit,
	): Promise<{ saved: true } | { failure: ConnectFailure } | null>;
	chooseDefault(pair: Pair): Promise<boolean>;
	disconnect(connectionId: string): Promise<boolean>;
	grant(pair: Pair | null, waitingBot?: string): Promise<Grant>;
	included(body: string, askId: string, session?: string): Promise<Response>;
	stopIncluded(askId: string): Promise<void>;
	recordFault(botId: string | null, pair: Pair, met?: MetFault): Promise<Fault | null>;
	turnAnswered(pair: Pair): Promise<void>;
	check(connectionId: string): Promise<ConnectionState | null>;
	connectedApps(): Promise<ConnectedApp[]>;
	nameApp(connection: string, alias: string): Promise<{ named: true } | { refused: NameRefusal }>;
	unrevokedApps(): Promise<UnrevokedApp[]>;
	sawUnrevokedApp(connection: string, why: WhyUnrevoked): Promise<void>;
	offeredApps(): Promise<OfferedApps>;
	connectApp(
		sessionId: string,
		app: string,
	): Promise<{ url: string } | { refused: AppConnectRefusal }>;
	reconnectApp(
		sessionId: string,
		asked: { workspaceId: string; request: string; via: AnsweredVia },
	): Promise<{ url: string } | { refused: AppConnectRefusal }>;
	reconnectAppFromSettings(
		sessionId: string,
		connection: string,
		workspaceId: string,
	): Promise<{ url: string } | { refused: AppConnectRefusal }>;
	finishConnectingApp(sessionId: string, returned: AppReturn): Promise<ConnectReturn>;
	abandonConnectingApp(attemptId: string): Promise<void>;
	appRepositories(connection: string): Promise<AppRepositories>;
	appRepositoryId(
		connection: string,
		owner: string,
		repo: string,
	): Promise<{ id: number } | AppFailure>;
	findAppActions(
		connection: string,
		query: string,
	): Promise<{ actions: CatalogueAction[] } | AppFailure>;
	appAction(connection: string, slug: string): Promise<{ action: CatalogueAction } | AppFailure>;
	openAppSession(connection: string, bot: string, change?: string): Promise<AppFailure | null>;
	sendAppChange(
		connection: string,
		bot: string,
		slug: string,
		args: Record<string, unknown>,
	): Promise<ChangeAnswer>;
	sendAppCall(
		connection: string,
		bot: string,
		slug: string,
		args: Record<string, unknown>,
	): Promise<{ result: string | null } | AppFailure>;
	disconnectApp(connection: string, workspaceId: string): Promise<Disconnected | null>;
	privateCode(): Promise<PrivateCode>;
	startPrivateCode(
		sessionId: string,
	): Promise<{ url: string } | { refused: PrivateCodeStartRefusal }>;
	finishPrivateCode(sessionId: string, returned: PrivateCodeReturn): Promise<PrivateCodeFinish>;
	privateRepositories(): Promise<string[]>;
	openPrivateRepository(
		connection: string,
		repository: AppRepository,
		use?: RepositoryUse,
	): Promise<PrivateRepositoryOpening>;
	branchStanding(
		connection: string,
		repository: AppRepository,
		branch: string,
	): Promise<BranchStanding | { refused: GitRefusal }>;
	openPullRequest(
		connection: string,
		repository: AppRepository,
		order: PullRequestOrder,
	): Promise<PullRequestAnswer>;
}
