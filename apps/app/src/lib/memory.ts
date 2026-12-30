import type { Fact, FactChange, FactVersion } from "#/bot-rpc.ts";

export type MemoryScope = Fact["scope"];

interface MemoryVersion {
	text: string;
	when: string;
	how: FactVersion["how"];
}

export type MemorySource =
	| {
			kind: "message";
			exchange?: string;
			when: string;
			via?: string;
			scheduled?: true;
	  }
	| { kind: "computer"; when: string }
	| { kind: "site"; host: string; when: string }
	| { kind: "email"; from: string; when: string }
	| { kind: "app"; app: string; when: string }
	| { kind: "bot"; bot: string; when: string };

export const messageInWords = ({
	via,
	scheduled,
}: Pick<Extract<MemorySource, { kind: "message" }>, "via" | "scheduled">) =>
	scheduled
		? `from scheduled work${via ? ` of ${via}` : ""}`
		: `from your message${via ? ` to ${via}` : ""}`;

export type UntrustedSource = Exclude<MemorySource, { kind: "message" }>;

export function cameFrom(source: UntrustedSource): string {
	switch (source.kind) {
		case "computer":
			return "from the shared computer";
		case "site":
			return `read on ${source.host}`;
		case "email":
			return `in an email from ${source.from}`;
		case "app":
			return `read in ${source.app}`;
		case "bot":
			return `from ${source.bot}`;
	}
}

export interface RememberedFact {
	id: string;
	versions: readonly MemoryVersion[];
	source: MemorySource;
	unverified: boolean;
	forgotten: boolean;
}

export interface MemoryChange {
	id: string;
	kind: FactChange["kind"];
}
