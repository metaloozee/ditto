// The Credentials object's RPC surface, kept free of Worker imports like `workspace-rpc.ts`.

import type { Rpc } from "@cloudflare/workers-types";

import type { Connection, ConnectionState, Interruption, Pair } from "./lib/model-access.ts";
import type { CredentialsTestRpc } from "./lib/test-stage.ts";

/**
 * What an account's model access looks like to its owner. Never carries a key. A limit's
 * reset time travels as an ISO string; `accessOf` revives it.
 */
export interface ModelAccessView {
	connections: (Omit<Connection, "resetsAt"> & { resetsAt?: string })[];
	defaultPair: Pair | null;
	/** The included model's name, when the operator offers one. */
	included?: string;
}

/** What stopped a turn on its connection, and when a limit lifts if the provider said. */
export interface Fault {
	state: Exclude<Interruption, "Settled">;
	resetsAt?: string;
}

/**
 * The gates on the ChatGPT plan, as the operator recorded them. Self-deployed needs the
 * open-source license; hosted also needs OpenAI's approval. Empty means not recorded.
 */
export interface Deployment {
	mode: "self-deployed" | "hosted";
	license?: string;
	approval?: string;
}

/** Why a key wasn't stored: OpenCode refused it, didn't answer, or the model isn't offered. */
export type ConnectRefusal = "rejected" | "unavailable" | "unknown-model";

/**
 * What one inference call on `pair` needs, handed to the Bot for that call alone: the pair and
 * its credential, never the stored connection. Refused when the pair names no usable connection.
 */
export type Grant =
	| { pair: Pair; credential: { type: "api_key"; key: string } }
	/** The included model, by its Workers AI ID. No credential: requests go through `included()`. */
	| { pair: Pair; included: string }
	| { refused: "no-model" }
	/** The pair's source has a fault, so the turn waits for it instead of calling. */
	| { refused: "interrupted"; pair: Pair; fault: Fault };

/** An idle tidy-up of bot `botId`'s memory: when it ended, and how many facts it merged and dropped. */
export interface Tidy {
	botId: string;
	at: string;
	merged: number;
	dropped: number;
}

/**
 * Whether the account's idle bots may start a model call of their own to tidy their memory,
 * and the latest one that did.
 */
export interface IdleBots {
	on: boolean;
	last?: Tidy;
}

/** `IdleBots` as the owner reads it: the latest tidy-up names its bot instead of its ID. */
export interface IdleBotsView {
	on: boolean;
	last?: Omit<Tidy, "botId"> & { bot: string };
}

export interface CredentialsRpc extends Rpc.DurableObjectBranded, CredentialsTestRpc {
	view(): Promise<ModelAccessView>;
	idleBots(): Promise<IdleBots>;
	/** Lets the account's idle bots tidy their memory, or stops them from their next idle run. */
	letIdleBotsTidy(on: boolean): Promise<void>;
	/**
	 * The credential for an idle bot's one tidy-up call on `pair`, as `grant` would give it, or
	 * `off` while the owner hasn't let idle bots tidy. Never waits for a connection to recover.
	 */
	idleGrant(accountId: string, pair: Pair | null): Promise<Grant | { refused: "off" }>;
	/** Records `tidy` as the account's latest idle tidy-up. */
	tidied(tidy: Tidy): Promise<void>;
	/** Checks `key` with OpenCode on `model`, then stores it encrypted for `accountId`. */
	connectOpenCode(
		accountId: string,
		key: string,
		model: string,
	): Promise<{ connected: true } | { refused: ConnectRefusal }>;
	/**
	 * Stores a Sign in with ChatGPT credential made on the owner's machine, encrypted for
	 * `accountId`, replacing any earlier import. Refused while the deployment doesn't offer the
	 * plan, and unless it carries a client ID and the plan-usage scope.
	 */
	importChatGPT(
		accountId: string,
		credential: unknown,
	): Promise<"imported" | "malformed" | "not-offered">;
	/** Whether this deployment offers the ChatGPT plan, from its recorded gates alone. */
	offersChatGPT(): Promise<boolean>;
	/** False when the pair names no connection of this account, or a model it doesn't offer. */
	chooseDefault(pair: Pair): Promise<boolean>;
	/**
	 * Forgets the connection and its stored access, and the default pair when it named it, so no
	 * later grant can use it. False when the account has no such connection.
	 */
	disconnect(connectionId: string): Promise<boolean>;
	/** The credential for one call on `pair`, or on the default pair when it is null. */
	grant(accountId: string, pair: Pair | null, waitingBot?: string): Promise<Grant>;
	/**
	 * A ChatGPT access token for one more try after OpenAI `refused` one before it expired:
	 * rotated once, unless a rotation already replaced it, or the fault the rotation met. Null
	 * without a plan to use.
	 */
	replaceAccess(
		accountId: string,
		refused: string,
	): Promise<{ key: string } | { fault: Fault } | null>;
	/**
	 * Sends one Workers AI chat completion `body` to the included model, through AI Gateway with
	 * this object's own account in its metadata. Refused with 403 when none is offered.
	 */
	included(body: string): Promise<Response>;
	/**
	 * Records the `fault` a call on `pair` met, if it met one, and `botId` as having work
	 * waiting on that source. The object probes the provider with backoff and calls each
	 * waiting bot's `recover` once it answers. Answers the source's fault, or null without one.
	 * A fault met at `metAt` isn't recorded once the object has heard of the source since, so one
	 * reported again counts once.
	 * Rejects when no probe could be scheduled, though the fault may be saved: until a later call
	 * succeeds, nothing may wake the bot.
	 */
	recordFault(
		accountId: string,
		botId: string | null,
		pair: Pair,
		fault?: Fault,
		metAt?: string,
	): Promise<Fault | null>;
	/**
	 * Probes a connection with a fault once, now, and answers its state afterwards; recovery
	 * wakes its bots as a scheduled probe would. A ReconnectNeeded key is never sent again, so
	 * that state answers without a probe. Null when the account has no such connection.
	 */
	check(accountId: string, connectionId: string): Promise<ConnectionState | null>;
}
