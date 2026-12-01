import { useCallback, useState } from "react";

import type { Fact, FactChange, FactEdit, FactSource } from "#/bot-rpc.ts";
import type { BotMemory } from "#/components/bot-memory.tsx";
import { sentAt } from "#/components/conversation-history.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { changeFact, readMemory, undoFactChange } from "#/lib/memory-api.ts";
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
	exchangeOf: (turnId: string) => string,
	via: string | undefined,
): MemorySource {
	const at = when(source.at);
	switch (source.kind) {
		case "message":
			return {
				kind: "message",
				exchange: exchangeOf(source.turnId),
				when: at,
				...(via ? { via } : {}),
			};
		case "site":
			return { kind: "site", host: source.host, when: at };
		case "email":
			return { kind: "email", from: source.from, when: at };
		case "bot":
			return { kind: "bot", bot: source.bot, when: at };
	}
}

/**
 * A fact as `name`'s sheet shows it, its source named by the exchange `exchangeOf` its turn, and
 * by the bot the owner said it to when a shared fact came from another bot.
 */
const shown = (
	fact: Fact,
	name: string,
	exchangeOf: (turnId: string) => string,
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
 * The memory at `path`, a bot's own or the shared profile, starting from `initial`, as bot
 * `name`'s sheet uses it: each change goes to it at once, and the owner's latest one can be
 * undone. `refresh` reads it again, after a turn that may have changed it. `facts` are as kept.
 */
export function useBotMemory({
	path,
	name,
	initial,
	exchangeOf,
}: {
	path: string;
	name: string;
	initial: Fact[];
	exchangeOf: (turnId: string) => string;
}): { memory: BotMemory; facts: Fact[]; refresh: () => void } {
	const [facts, setFacts] = useState(initial);
	const [recent, setRecent] = useState<FactChange>();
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
			setFacts(changed.facts);
			setRecent(changed.change);
		});
	const refresh = useCallback(() => {
		void readMemory(path).then((read) => read && setFacts(read));
	}, [path]);
	return {
		facts,
		refresh,
		memory: {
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
					setFacts(undone);
					setRecent(undefined);
				});
			},
		},
	};
}
