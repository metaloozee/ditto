import type { Rpc } from "@cloudflare/workers-types";

import type { AppFailure, CatalogueAction, ChangeAnswer } from "./app-rpc.ts";
import type {
	ConnectedApp,
	ConnectReturn,
	Disconnected,
	OfferedApps,
	UnrevokedApp,
	WhyUnrevoked,
} from "./lib/apps.ts";
import type { Connection, ConnectionState, Interruption, Pair } from "./lib/model-access.ts";
import type { CredentialsTestRpc } from "./lib/test-stage.ts";
import type { AnsweredVia } from "./workspace-rpc.ts";

export interface ModelAccessView {
	connections: (Omit<Connection, "resetsAt"> & { resetsAt?: string })[];
	defaultPair: Pair | null;
	included?: string;
}

export interface Fault {
	state: Exclude<Interruption, "Settled">;
	resetsAt?: string;
}

export interface Deployment {
	mode: "self-deployed" | "hosted";
	license?: string;
	approval?: string;
}

export type ConnectRefusal = "rejected" | "unavailable" | "unknown-model";

export type Grant =
	| { pair: Pair; credential: { type: "api_key"; key: string } }
	| { pair: Pair; included: string }
	| { refused: "no-model" }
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

export interface CredentialsRpc extends Rpc.DurableObjectBranded, CredentialsTestRpc {
	view(): Promise<ModelAccessView>;
	idleBots(): Promise<IdleBots>;
	letIdleBotsTidy(on: boolean): Promise<void>;
	idleGrant(accountId: string, pair: Pair | null): Promise<Grant | { refused: "off" }>;
	tidied(tidy: Tidy): Promise<void>;
	connectOpenCode(
		accountId: string,
		key: string,
		model: string,
	): Promise<{ connected: true } | { refused: ConnectRefusal }>;
	importChatGPT(
		accountId: string,
		credential: unknown,
	): Promise<"imported" | "malformed" | "not-offered">;
	offersChatGPT(): Promise<boolean>;
	chooseDefault(pair: Pair): Promise<boolean>;
	disconnect(connectionId: string): Promise<boolean>;
	grant(accountId: string, pair: Pair | null, waitingBot?: string): Promise<Grant>;
	replaceAccess(
		accountId: string,
		refused: string,
	): Promise<{ key: string } | { fault: Fault } | null>;
	included(body: string, session?: string): Promise<Response>;
	recordFault(
		accountId: string,
		botId: string | null,
		pair: Pair,
		fault?: Fault,
		metAt?: string,
	): Promise<Fault | null>;
	check(accountId: string, connectionId: string): Promise<ConnectionState | null>;
	connectedApps(): Promise<ConnectedApp[]>;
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
}
