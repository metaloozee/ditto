import type { LoggedMessage, TranscriptMessage, Untrusted } from "../bot-rpc.ts";
import type { Deployment } from "../credentials-rpc.ts";
import type { Member } from "../workspace-rpc.ts";

/** Refuses a test-only call anywhere but the test stage, the same way every time. */
export function testStageOnly(env: { TEST_HOOKS?: string }, message = "Test stage only"): void {
	if (env.TEST_HOOKS !== "on") throw new Error(message);
}

export interface WorkspaceTestRpc {
	/** Test stage only, until specialist creation exists: adds a bot to membership. */
	addSpecialist(member: Member): Promise<void>;
	evict(): void;
}

export interface BotTestRpc {
	/** Test stage only: everything the object stores, exactly as stored. */
	stored(): Promise<Record<string, unknown>>;
	/** Test stage only: drops the live instance, as an eviction would. */
	evict(): void;
	/** Test stage only: stores `records` as they are, as an earlier version of the Bot would have. */
	writeStored(records: Record<string, unknown>): Promise<void>;
	/** Test stage only: carries stored records forward again, as a retried upgrade would. */
	upgrade(): Promise<void>;
	/** Test stage only: what the bot keeps of its conversation. */
	conversation(): Promise<KeptConversation>;
	/** Test stage only: the providers the object holds a credential for in memory now. */
	heldCredentials(): Promise<string[]>;
	/**
	 * Test stage only, until mail and bot-to-bot messages reach a bot: keeps a memory file it
	 * took in from `source`, as that would. False when the file can't be kept.
	 */
	keepMemoryFile(name: string, text: string, source: Untrusted): boolean;
}

/**
 * Ditto's log of a bot's conversation, Pi's transcript as the model sees it, and the tokens the
 * provider reported for each model reply in that transcript, in order.
 */
export interface KeptConversation {
	log: LoggedMessage[];
	transcript: TranscriptMessage[];
	usage: { input: number; output: number }[];
}

export interface CredentialsTestRpc {
	/** Test stage only: answers this account as if the stage were configured as `deployment`. */
	deployAs(deployment: Deployment): Promise<void>;
	/**
	 * Test stage only: the next ChatGPT rotation saves its replacement, then drops the live
	 * instance before answering anyone, as an eviction at that moment would.
	 */
	evictAfterRotation(): Promise<void>;
	/** Test stage only: everything the object stores, exactly as stored. */
	stored(): Promise<Record<string, unknown>>;
	/** Test stage only: offers this account the included model, or not, whatever the stage says. */
	offerIncluded(offered: boolean): Promise<void>;
}
