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

/** Where a fact came from, as the sheet says it: the owner's message by its exchange. */
function sourceShown(source: FactSource, exchangeOf: (turnId: string) => string): MemorySource {
	const at = when(source.at);
	switch (source.kind) {
		case "message":
			return { kind: "message", exchange: exchangeOf(source.turnId), when: at };
		case "site":
			return { kind: "site", host: source.host, when: at };
		case "email":
			return { kind: "email", from: source.from, when: at };
		case "bot":
			return { kind: "bot", bot: source.bot, when: at };
	}
}

/** A fact as the sheet shows it, its source named by the exchange `exchangeOf` its turn. */
const shown = (fact: Fact, exchangeOf: (turnId: string) => string): RememberedFact => ({
	id: fact.id,
	versions: fact.versions.map((version) => ({
		text: version.text,
		how: version.how,
		when: when(version.at),
	})),
	source: sourceShown(fact.source, exchangeOf),
	unverified: fact.unverified,
	forgotten: fact.forgotten,
});

/**
 * Bot `botId`'s memory, starting from `initial`, as its sheet uses it: each change goes to the
 * bot, and the owner's latest one can be undone. `refresh` reads it again, after a turn that may
 * have saved something. `facts` are as the bot keeps them.
 */
export function useBotMemory({
	workspaceId,
	botId,
	name,
	initial,
	exchangeOf,
}: {
	workspaceId: string;
	botId: string;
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
		void changeFact(workspaceId, botId, id, edit).then((changed) => {
			if (!changed) return failed();
			setFacts(changed.facts);
			setRecent(changed.change);
		});
	const refresh = useCallback(() => {
		void readMemory(workspaceId, botId).then((read) => read && setFacts(read));
	}, [workspaceId, botId]);
	return {
		facts,
		refresh,
		memory: {
			facts: facts.map((fact) => shown(fact, exchangeOf)),
			recent: recent && { id: recent.factId, kind: recent.kind },
			edit: (id, text) => change(id, { edit: text }),
			restore: (id, index) => change(id, { restore: index }),
			confirm: (id) => change(id, { confirm: true }),
			forget: (id) => change(id, { forget: true }),
			undo: () => {
				if (!recent) return;
				void undoFactChange(workspaceId, botId, recent.id).then((undone) => {
					if (!undone) return failed();
					setFacts(undone);
					setRecent(undefined);
				});
			},
		},
	};
}
