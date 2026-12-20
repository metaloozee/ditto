import { useState } from "react";

import type { Fact, FactChange, FactEdit, FactSource, MemoryMatch } from "#/bot-rpc.ts";
import type { BotMemory } from "#/components/bot-memory.tsx";
import { sentAt } from "#/components/conversation-history.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { changeFact, undoFactChange } from "#/lib/memory-api.ts";
import type { MemorySource, RememberedFact } from "#/lib/memory.ts";

/** When something happened, as the sheet says it: "Today, 10:02 AM". */
const when = (at: string) => {
	const { day, time } = sentAt(at);
	return `${day}, ${time}`;
};

/**
 * Where a fact came from, as the sheet says it: the owner's message by its exchange, and by the
 * bot it was said to (`via`) when that isn't the bot listing it.
 */
function sourceShown(
	source: FactSource,
	exchangeOf: (turnId: string) => string | undefined,
	via: string | undefined,
): MemorySource {
	const at = when(source.at);
	if (source.kind === "message") {
		const exchange = exchangeOf(source.turnId);
		return {
			kind: "message",
			when: at,
			...(exchange ? { exchange } : {}),
			...(via ? { via } : {}),
		};
	}
	// Something untrusted keeps its kind and reference as stored.
	const { turnId: _, at: __, ...untrusted } = source;
	return { ...untrusted, when: at };
}

/**
 * A fact as `name`'s sheet shows it, its source named by the exchange `exchangeOf` its turn, and
 * by the bot the owner said it to when a shared fact came from another bot.
 */
export const shown = (
	fact: Fact,
	name: string,
	exchangeOf: (turnId: string) => string | undefined,
): RememberedFact => {
	const via = fact.shared && fact.shared.by.name !== name ? fact.shared.by.name : undefined;
	return {
		id: fact.id,
		versions: fact.versions.map((version) => ({
			text: version.text,
			how: version.how,
			when: when(version.at),
		})),
		source: sourceShown(fact.source, exchangeOf, via),
		unverified: fact.unverified,
		forgotten: fact.forgotten,
	};
};

/**
 * What a search of a bot's memory found, as find shows a fact: its text (a file's, around the
 * match) and where it came from.
 */
export const found = (
	match: MemoryMatch,
	exchangeOf: (turnId: string) => string | undefined,
): RememberedFact => ({
	id: match.kind === "fact" ? match.id : `file:${match.name}`,
	versions: [
		{
			text: match.text,
			how: "saved",
			when: when(match.kind === "file" ? match.updatedAt : match.source.at),
		},
	],
	source: sourceShown(match.source, exchangeOf, undefined),
	unverified: match.unverified,
	forgotten: false,
});

/**
 * The memory at `path`, a bot's own or the shared profile, as bot `name`'s sheet uses it: each
 * change goes to it at once, the facts as kept then reach `onFacts`, and the owner's latest
 * change can be undone. The page holds `facts`, so it can read the memory again after a turn.
 */
export function useBotMemory({
	path,
	name,
	facts,
	onFacts,
	exchangeOf,
}: {
	path: string;
	name: string;
	facts: Fact[];
	onFacts: (facts: Fact[]) => void;
	exchangeOf: (turnId: string) => string | undefined;
}): BotMemory {
	// The owner's latest change, to this memory only: another bot's sheet starts without one.
	const [latest, setLatest] = useState<{ path: string; change: FactChange }>();
	const recent = latest?.path === path ? latest.change : undefined;
	const failed = () =>
		toast({
			id: "notice-memory",
			state: "error",
			message: `${name}’s memory didn’t change`,
			description: "Ditto couldn’t be reached. Check your connection and try again.",
		});
	const change = (id: string, edit: FactEdit) =>
		void changeFact(path, id, edit).then((changed) => {
			if (!changed) return failed();
			onFacts(changed.facts);
			setLatest({ path, change: changed.change });
		});
	return {
		facts: facts.map((fact) => shown(fact, name, exchangeOf)),
		recent: recent && { id: recent.factId, kind: recent.kind },
		edit: (id, text) => change(id, { edit: text }),
		restore: (id, index) => change(id, { restore: index }),
		confirm: (id) => change(id, { confirm: true }),
		forget: (id) => change(id, { forget: true }),
		undo: () => {
			if (!recent) return;
			void undoFactChange(path, recent.id).then((undone) => {
				if (!undone) return failed();
				onFacts(undone);
				setLatest(undefined);
			});
		},
	};
}
