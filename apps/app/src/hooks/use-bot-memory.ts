import { useState } from "react";

import type { Fact, FactChange, FactEdit, FactSource, MemoryMatch } from "#/bot-rpc.ts";
import type { BotMemory } from "#/components/bot-memory.tsx";
import { sentAt } from "#/components/conversation-history.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { changeFact, undoFactChange } from "#/lib/memory-api.ts";
import type { MemorySource, RememberedFact } from "#/lib/memory.ts";

const when = (at: string) => {
	const { day, time } = sentAt(at);
	return `${day}, ${time}`;
};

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
			...(source.scheduled && { scheduled: true }),
		};
	}
	const { turnId: _, at: __, ...untrusted } = source;
	return { ...untrusted, when: at };
}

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

type Changes = Readonly<Record<string, FactChange | undefined>>;
export type MemoryChanges = ReturnType<typeof useMemoryChanges>;

export const useMemoryChanges = () => useState<Changes>({});

export function useBotMemory({
	path,
	name,
	facts,
	onFacts,
	exchangeOf,
	changes: [changes, setChanges],
}: {
	path: string;
	name: string;
	facts: Fact[];
	onFacts: (facts: Fact[]) => void;
	exchangeOf: (turnId: string) => string | undefined;
	changes: MemoryChanges;
}): BotMemory {
	const recent = changes[path];
	const setLatest = (latest?: FactChange) => setChanges((all) => ({ ...all, [path]: latest }));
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
			setLatest(changed.change);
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
				setLatest();
			});
		},
	};
}
