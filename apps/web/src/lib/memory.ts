import type { Fact, FactChange, FactVersion } from "#/bot-rpc.ts";

/** Whose memory a fact is in: one bot's own, or the shared profile every bot reads. */
export type MemoryScope = Fact["scope"];

/** One version of a remembered fact. */
interface MemoryVersion {
	text: string;
	/** When it was made, formatted for the reader. */
	when: string;
	/** `tidied`: merged by the bot's idle tidy-up. */
	how: FactVersion["how"];
}

/** Where a fact came from. */
export type MemorySource =
	| {
			kind: "message";
			/** None once the conversation it was said in is deleted with its bot. */
			exchange?: string;
			when: string;
			/** The bot the owner said it to, when that isn't the bot listing it. */
			via?: string;
	  }
	/**
	 * Not the owner's word, so unverified until the owner confirms it: read on a site while
	 * working, in an email, or from another bot.
	 */
	| { kind: "computer"; when: string }
	| { kind: "site"; host: string; when: string }
	| { kind: "email"; from: string; when: string }
	| { kind: "bot"; bot: string; when: string };

/** A source that isn't the owner's word. */
export type UntrustedSource = Exclude<MemorySource, { kind: "message" }>;

/** Where `source` came from, mid-sentence: "read on posthog.com/pricing", "from Researcher". */
export function cameFrom(source: UntrustedSource): string {
	switch (source.kind) {
		case "computer":
			return "from the shared computer";
		case "site":
			return `read on ${source.host}`;
		case "email":
			return `in an email from ${source.from}`;
		case "bot":
			return `from ${source.bot}`;
	}
}

/** Something a bot keeps in its private memory, with every version it has had. */
export interface RememberedFact {
	id: string;
	/** Oldest first; the last is what the bot uses. */
	versions: readonly MemoryVersion[];
	source: MemorySource;
	unverified: boolean;
	forgotten: boolean;
}

/** A change the owner just made to one fact. */
export interface MemoryChange {
	id: string;
	kind: FactChange["kind"];
}
