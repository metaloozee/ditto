/** Whose memory a fact is in: one bot's own, or the shared profile every bot reads. */
export type MemoryScope = "bot" | "team";

/** One version of a remembered fact. */
export interface MemoryVersion {
	text: string;
	/** When it was made, formatted for the reader. */
	when: string;
	how: "saved" | "edited" | "restored";
}

/** Where a fact came from. */
export type MemorySource =
	| {
			kind: "message";
			exchange: string;
			when: string;
			/** The bot the owner said it to, when that isn't the bot listing it. */
			via?: string;
	  }
	/** Read while working, not the owner's word: unverified until the owner confirms it. */
	| { kind: "site"; host: string; when: string };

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
	kind: "edited" | "restored" | "confirmed" | "forgotten";
}
