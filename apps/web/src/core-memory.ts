// A bot's core memory, as its Bot object keeps it in SQLite: each fact with its source, its scope
// and every version it has had, and the owner's last change so it can be undone. Every fact in
// use goes to the model with each request, so the memory is bounded.

import { defineTool, type PromptSection, type ToolRegistration } from "@earendil-works/pi-durable";
import { obj, opt, str } from "@earendil-works/pi-schema";
import * as z from "zod/mini";

import {
	type Fact,
	FACT_LENGTH,
	FACT_LIMIT,
	type FactChange,
	type FactEdit,
	type FactSource,
	type FactVersion,
	type MovedFact,
	refOf,
} from "./bot-rpc.ts";

/** A source as its table keeps it: no turn is "", and `source_ref` names the untrusted one. */
export type SourceColumns = {
	source_kind: FactSource["kind"];
	source_turn: string;
	source_ref: string;
	source_at: string;
};

type FactRow = SourceColumns & {
	id: string;
	scope: Fact["scope"];
	unverified: number;
	forgotten: number;
};

/**
 * What an idle tidy-up does to the facts in use: each group in `merge` becomes its first fact,
 * with `text` as its newest version, and the facts in `drop` are no longer used.
 */
interface TidyPlan {
	merge: { ids: string[]; text: string }[];
	drop: string[];
}

/** What an idle tidy-up changed: how many facts it merged, and how many it dropped. */
export interface Tidied {
	merged: number;
	dropped: number;
}

/** A dropped fact's mark in `tidied_away`; a merged one names the fact it went into. */
const DROPPED = "dropped";

export function sourceOf(row: SourceColumns): FactSource {
	const turn = row.source_turn ? { turnId: row.source_turn } : {};
	const at = row.source_at;
	switch (row.source_kind) {
		case "computer":
			return { kind: "computer", ...turn, at };
		case "site":
			return { kind: "site", host: row.source_ref, ...turn, at };
		case "email":
			return { kind: "email", from: row.source_ref, ...turn, at };
		case "bot":
			return { kind: "bot", bot: row.source_ref, ...turn, at };
		case "message":
			return { kind: "message", turnId: row.source_turn, at };
	}
}

/** `source` as the values of its columns: kind, turn, ref and when. */
export function sourceValues(source: FactSource): [string, string, string, string] {
	return [source.kind, source.turnId ?? "", refOf(source), source.at];
}

/** Whether `text` holds `needle` as written, ignoring case. */
export const holds = (text: string, needle: string) =>
	text.toLowerCase().includes(needle.toLowerCase());

type VersionRow = { fact_id: string; text: string; how: FactVersion["how"]; at: string };

/**
 * The owner's last change, and what its fact was before it, which Undo puts back. `unverified`
 * is -1 on a change kept before it was recorded.
 */
type ChangeRow = {
	id: string;
	fact_id: string;
	kind: FactChange["kind"];
	versions: number;
	forgotten: number;
	unverified: number;
};

/** Why a fact can't be `text`, or undefined when it can. */
function refusedText(text: string): string | undefined {
	if (!text.trim()) return "There is nothing to remember.";
	if (text.trim().length > FACT_LENGTH) return `A fact may hold at most ${FACT_LENGTH} characters.`;
	return undefined;
}

export class CoreMemory {
	readonly #sql: SqlStorage;
	/** Who the facts kept here are for. */
	readonly #scope: Fact["scope"];

	constructor(sql: SqlStorage, scope: Fact["scope"] = "bot") {
		this.#sql = sql;
		this.#scope = scope;
		sql.exec(
			`CREATE TABLE IF NOT EXISTS ditto_facts (
				id TEXT PRIMARY KEY,
				scope TEXT NOT NULL,
				source_kind TEXT NOT NULL,
				source_turn TEXT NOT NULL,
				source_ref TEXT NOT NULL DEFAULT '',
				source_at TEXT NOT NULL,
				unverified INTEGER NOT NULL DEFAULT 0,
				forgotten INTEGER NOT NULL DEFAULT 0,
				tidied_away TEXT NOT NULL DEFAULT ''
			)`,
		);
		// Facts kept before an untrusted source could be named came from the owner's messages,
		// and none kept before idle tidy-ups was tidied away.
		const columns = sql.exec<{ name: string }>("PRAGMA table_info(ditto_facts)").toArray();
		if (!columns.some((column) => column.name === "source_ref")) {
			sql.exec("ALTER TABLE ditto_facts ADD COLUMN source_ref TEXT NOT NULL DEFAULT ''");
		}
		if (!columns.some((column) => column.name === "tidied_away")) {
			sql.exec("ALTER TABLE ditto_facts ADD COLUMN tidied_away TEXT NOT NULL DEFAULT ''");
		}
		sql.exec(
			`CREATE TABLE IF NOT EXISTS ditto_fact_versions (
				fact_id TEXT NOT NULL,
				n INTEGER NOT NULL,
				text TEXT NOT NULL,
				how TEXT NOT NULL,
				at TEXT NOT NULL,
				PRIMARY KEY (fact_id, n)
			)`,
		);
		// At most one row: the owner's latest change, until it is undone or another replaces it.
		sql.exec(
			`CREATE TABLE IF NOT EXISTS ditto_fact_last_change (
				id TEXT PRIMARY KEY,
				fact_id TEXT NOT NULL,
				kind TEXT NOT NULL,
				versions INTEGER NOT NULL,
				forgotten INTEGER NOT NULL,
				unverified INTEGER NOT NULL DEFAULT -1
			)`,
		);
		const changeColumns = sql
			.exec<{ name: string }>("PRAGMA table_info(ditto_fact_last_change)")
			.toArray();
		if (!changeColumns.some((column) => column.name === "unverified")) {
			sql.exec(
				"ALTER TABLE ditto_fact_last_change ADD COLUMN unverified INTEGER NOT NULL DEFAULT -1",
			);
		}
	}

	/**
	 * Every fact, oldest first, with a forgotten one only while its forgetting can be undone. A
	 * fact an idle tidy-up merged or dropped stays stored, with its source and versions, but is
	 * none of these.
	 */
	facts(): Fact[] {
		const versions = new Map<string, FactVersion[]>();
		for (const row of this.#sql
			.exec<VersionRow>(
				`SELECT v.fact_id, v.text, v.how, v.at FROM ditto_fact_versions v
				JOIN ditto_facts f ON f.id = v.fact_id
				WHERE f.tidied_away = '' ORDER BY v.fact_id, v.n`,
			)
			.toArray()) {
			const kept = versions.get(row.fact_id) ?? [];
			kept.push({ text: row.text, how: row.how, at: row.at });
			versions.set(row.fact_id, kept);
		}
		return this.#sql
			.exec<FactRow>("SELECT * FROM ditto_facts WHERE tidied_away = '' ORDER BY rowid")
			.toArray()
			.map((row) => ({
				id: row.id,
				scope: row.scope,
				source: sourceOf(row),
				unverified: row.unverified === 1,
				forgotten: row.forgotten === 1,
				versions: versions.get(row.id) ?? [],
			}));
	}

	/** The facts the bot uses now, oldest first: neither forgotten nor unverified. */
	inUse(): Fact[] {
		return this.facts().filter((fact) => !fact.forgotten && !fact.unverified);
	}

	/** What the bot uses now: the newest version of each fact in use. */
	current(): string[] {
		return this.#sql
			.exec<{ text: string }>(
				`SELECT v.text FROM ditto_facts f
				JOIN ditto_fact_versions v ON v.fact_id = f.id
					AND v.n = (SELECT max(n) FROM ditto_fact_versions WHERE fact_id = f.id)
				WHERE f.tidied_away = '' AND f.forgotten = 0 AND f.unverified = 0
				ORDER BY f.rowid`,
			)
			.toArray()
			.map((row) => row.text);
	}

	/** The facts not forgotten whose newest version holds `needle` as written, ignoring case. */
	matching(needle: string): Fact[] {
		return this.facts().filter(
			(fact) => !fact.forgotten && holds(fact.versions.at(-1)?.text ?? "", needle),
		);
	}

	/**
	 * Saves `text` as a new fact from `source`: unverified unless it is the owner's message.
	 * Answers why not when it is empty or too long, or the memory is full.
	 */
	save(text: string, source: FactSource): { saved: string } | { refused: string } {
		const refused = refusedText(text);
		if (refused) return { refused };
		if (this.#count() >= FACT_LIMIT) {
			return { refused: `Memory already holds ${FACT_LIMIT} facts, the most it keeps.` };
		}
		const id = crypto.randomUUID();
		this.#sql.exec(
			`INSERT INTO ditto_facts (id, scope, source_kind, source_turn, source_ref, source_at, unverified)
			VALUES (?, 'bot', ?, ?, ?, ?, ?)`,
			id,
			...sourceValues(source),
			source.kind === "message" ? 0 : 1,
		);
		this.#addVersion(id, 0, text.trim(), "saved", source.at);
		return { saved: id };
	}

	/**
	 * Gives every fact in use that reads `replaces` the owner's corrected words `text`, as its
	 * newest version: their earlier words stay among their versions, and none still reads
	 * `replaces`. Answers why not when no fact the bot uses reads that, or `source` is not the
	 * owner's message.
	 */
	correct(
		replaces: string,
		text: string,
		source: FactSource,
	): { corrected: string } | { refused: string } {
		const refused = refusedText(text);
		if (refused) return { refused };
		if (source.kind !== "message") {
			return { refused: "Only the owner's own words can change what you remember." };
		}
		const wording = replaces.trim().toLowerCase();
		const facts = this.inUse().filter(
			(each) => each.versions.at(-1)?.text.toLowerCase() === wording,
		);
		const [first] = facts;
		if (!first) return { refused: `You remember nothing that reads "${replaces.trim()}".` };
		for (const fact of facts) {
			// An owner's change from before would take this correction with it if undone.
			this.#sql.exec("DELETE FROM ditto_fact_last_change WHERE fact_id = ?", fact.id);
			this.#addVersion(fact.id, fact.versions.length, text.trim(), "saved", source.at);
		}
		return { corrected: first.id };
	}

	/** Takes unverified fact `id` as true, the owner's word. Undefined: no such fact to confirm. */
	confirm(id: string): FactChange | undefined {
		const fact = this.#inUse(id);
		if (!fact?.unverified) return undefined;
		return this.#change(fact, "confirmed", () =>
			this.#sql.exec("UPDATE ditto_facts SET unverified = 0 WHERE id = ?", id),
		);
	}

	/**
	 * The owner's new wording for fact `id`, as its newest version. The words are the owner's
	 * own, so an unverified fact is confirmed with them; Undo makes it unverified again.
	 * Undefined: no such fact.
	 */
	edit(id: string, text: string): FactChange | undefined {
		const fact = this.#inUse(id);
		if (!fact || refusedText(text)) return undefined;
		return this.#change(fact, "edited", () => {
			this.#addVersion(id, fact.versions.length, text.trim(), "edited");
			if (fact.unverified) this.#sql.exec("UPDATE ditto_facts SET unverified = 0 WHERE id = ?", id);
		});
	}

	/** Brings version `index` of fact `id` back as its newest. Undefined: no such fact or version. */
	restore(id: string, index: number): FactChange | undefined {
		const fact = this.#inUse(id);
		const version = fact?.versions[index];
		if (!fact || !version) return undefined;
		return this.#change(fact, "restored", () =>
			this.#addVersion(id, fact.versions.length, version.text, "restored"),
		);
	}

	/** Stops using fact `id`, which stays until the owner can no longer undo that. */
	forget(id: string): FactChange | undefined {
		const fact = this.#inUse(id);
		if (!fact) return undefined;
		return this.#change(fact, "forgotten", () =>
			this.#sql.exec("UPDATE ditto_facts SET forgotten = 1 WHERE id = ?", id),
		);
	}

	/** Puts back what the owner's change `id` changed, if it is still the latest. */
	undo(id: string): boolean {
		const last = this.#lastChange();
		if (last?.id !== id) return false;
		this.#sql.exec(
			"DELETE FROM ditto_fact_versions WHERE fact_id = ? AND n >= ?",
			last.fact_id,
			last.versions,
		);
		this.#sql.exec(
			"UPDATE ditto_facts SET forgotten = ? WHERE id = ?",
			last.forgotten,
			last.fact_id,
		);
		// A change kept before it recorded this only ever confirmed by being a confirmation.
		const unverified =
			last.unverified === -1 ? (last.kind === "confirmed" ? 1 : -1) : last.unverified;
		if (unverified !== -1) {
			this.#sql.exec(
				"UPDATE ditto_facts SET unverified = ? WHERE id = ?",
				unverified,
				last.fact_id,
			);
		}
		this.#sql.exec("DELETE FROM ditto_fact_last_change");
		return true;
	}

	/** The fact the owner's change `id` changed, while that change is still the latest. */
	changedBy(id: string): string | undefined {
		const last = this.#lastChange();
		return last?.id === id ? last.fact_id : undefined;
	}

	/**
	 * Keeps `fact`, which moved here from another memory, as a new fact for this memory's scope,
	 * with its source and every version it had. Answers why not when its wording is empty or too
	 * long, or the memory is full.
	 */
	keep({ source, versions }: MovedFact): { saved: string } | { refused: string } {
		const refused = refusedText(versions.at(-1)?.text ?? "");
		if (refused) return { refused };
		if (this.#count() >= FACT_LIMIT) {
			return { refused: `Memory already holds ${FACT_LIMIT} facts, the most it keeps.` };
		}
		const id = crypto.randomUUID();
		this.#sql.exec(
			`INSERT INTO ditto_facts (id, scope, source_kind, source_turn, source_ref, source_at)
			VALUES (?, ?, ?, ?, ?, ?)`,
			id,
			this.#scope,
			...sourceValues(source),
		);
		versions.forEach(({ text, how, at }, n) => this.#addVersion(id, n, text, how, at));
		return { saved: id };
	}

	/** The owner's change `edit` to fact `id`. Undefined: no such fact in use, or no such version. */
	apply(id: string, edit: FactEdit): FactChange | undefined {
		if ("edit" in edit) return this.edit(id, edit.edit);
		if ("restore" in edit) return this.restore(id, edit.restore);
		if ("confirm" in edit) return this.confirm(id);
		return this.forget(id);
	}

	/** Drops fact `id` with every version, as when it moves to another memory. */
	remove(id: string): void {
		if (this.#lastChange()?.fact_id === id) this.#sql.exec("DELETE FROM ditto_fact_last_change");
		this.#sql.exec("DELETE FROM ditto_fact_versions WHERE fact_id = ?", id);
		this.#sql.exec("DELETE FROM ditto_facts WHERE id = ?", id);
	}

	/**
	 * Applies an idle tidy-up's `plan` to the facts in use, as of `at`. Each merged group keeps
	 * its first fact, its source, audience and versions, with the merged wording as its newest
	 * version; the rest of the group, and each dropped fact, stay stored but out of use. The
	 * owner's last change can no longer be undone, as after any later change.
	 */
	tidy(plan: TidyPlan, at = new Date().toISOString()): Tidied {
		// Nothing to change, so the owner's last change can still be undone.
		if (plan.merge.length === 0 && plan.drop.length === 0) return { merged: 0, dropped: 0 };
		const inUse = new Map(this.inUse().map((fact) => [fact.id, fact]));
		this.#endUndo();
		let merged = 0;
		for (const { ids, text } of plan.merge) {
			const [kept, ...others] = ids;
			const fact = kept === undefined ? undefined : inUse.get(kept);
			if (!fact) continue;
			this.#addVersion(fact.id, fact.versions.length, text.trim(), "tidied", at);
			for (const id of others) {
				this.#sql.exec("UPDATE ditto_facts SET tidied_away = ? WHERE id = ?", fact.id, id);
			}
			merged += ids.length;
		}
		for (const id of plan.drop) {
			this.#sql.exec("UPDATE ditto_facts SET tidied_away = ? WHERE id = ?", DROPPED, id);
		}
		return { merged, dropped: plan.drop.length };
	}

	/** Ends the owner's last change's Undo: a fact that change forgot is gone for good. */
	#endUndo(): void {
		const before = this.#lastChange();
		if (before?.kind === "forgotten") {
			this.#sql.exec("DELETE FROM ditto_fact_versions WHERE fact_id = ?", before.fact_id);
			this.#sql.exec("DELETE FROM ditto_facts WHERE id = ? AND forgotten = 1", before.fact_id);
		}
		this.#sql.exec("DELETE FROM ditto_fact_last_change");
	}

	/**
	 * Makes `apply`, the owner's change to `fact`, the one Undo reverses. The change it replaces
	 * can no longer be undone.
	 */
	#change(fact: Fact, kind: FactChange["kind"], apply: () => void): FactChange {
		const change: FactChange = { id: crypto.randomUUID(), factId: fact.id, kind };
		this.#endUndo();
		this.#sql.exec(
			`INSERT INTO ditto_fact_last_change (id, fact_id, kind, versions, forgotten, unverified)
			VALUES (?, ?, ?, ?, ?, ?)`,
			change.id,
			fact.id,
			kind,
			fact.versions.length,
			fact.forgotten ? 1 : 0,
			fact.unverified ? 1 : 0,
		);
		apply();
		return change;
	}

	#lastChange(): ChangeRow | undefined {
		return this.#sql.exec<ChangeRow>("SELECT * FROM ditto_fact_last_change").toArray()[0];
	}

	/** Fact `id`, unless there is none or the owner forgot it. */
	#inUse(id: string): Fact | undefined {
		return this.facts().find((fact) => fact.id === id && !fact.forgotten);
	}

	#addVersion(
		id: string,
		n: number,
		text: string,
		how: FactVersion["how"],
		at = new Date().toISOString(),
	): void {
		this.#sql.exec(
			"INSERT INTO ditto_fact_versions (fact_id, n, text, how, at) VALUES (?, ?, ?, ?, ?)",
			id,
			n,
			text,
			how,
			at,
		);
	}

	/**
	 * How many facts take a place in memory: those not forgotten, and one the owner forgot while
	 * Undo can still bring it back, so bringing it back never passes the limit.
	 */
	#count(): number {
		return this.#sql
			.exec<{ count: number }>(
				`SELECT COUNT(*) AS count FROM ditto_facts WHERE tidied_away = '' AND (forgotten = 0
					OR id IN (SELECT fact_id FROM ditto_fact_last_change WHERE kind = 'forgotten'))`,
			)
			.one().count;
	}
}

/**
 * The model's way to save to `memory` during a turn. The fact's source is what the bot knows
 * the running turn took in, `source()`, never anything the model says.
 */
export function rememberTool(
	memory: () => CoreMemory,
	source: () => FactSource | undefined,
): ToolRegistration {
	return defineTool({
		name: "remember",
		description: `Keeps one thing the owner asked you to remember, such as a preference or a deadline, in your own memory: only you use it, from the next message on. Write it as one short sentence that stands on its own, at most ${FACT_LENGTH} characters. When the owner corrects something you remember, put its words as you remember them in \`replaces\`: the correction takes their place.`,
		parameters: obj({ text: str(), replaces: opt(str()) }),
		execute: async (args) => {
			const from = source();
			const saved = !from
				? { refused: "Nothing can be saved outside the owner's turn." }
				: args.replaces === undefined
					? memory().save(args.text, from)
					: memory().correct(args.replaces, args.text, from);
			return "refused" in saved
				? { output: [{ type: "text", text: saved.refused }], isError: true }
				: { output: [{ type: "text", text: "Saved." }] };
		},
	});
}

/** How an idle tidy-up's model asks to change the facts, by their numbers in the request. */
const tidyAnswer = z.object({
	merge: z.optional(z.array(z.object({ facts: z.array(z.number()), text: z.string() }))),
	drop: z.optional(z.array(z.number())),
});

/**
 * The request an idle tidy-up sends about `facts`, the ones in use, oldest first, numbered from
 * 1, on `today`.
 */
export function tidyRequest(facts: Fact[], today: string): { system: string; prompt: string } {
	return {
		system: [
			"You tidy a bot's memory while its owner is away. You get the facts it keeps for the owner, numbered, with the day each was saved.",
			"Merge facts that say the same thing, or that belong in one sentence, into one sentence that keeps everything they say. Drop a fact only when a later one contradicts it, or when it is plainly over, such as a deadline that has passed. Change nothing else; when in doubt, leave a fact as it is.",
			'Answer with JSON only, in this shape: {"merge":[{"facts":[1,2],"text":"One sentence."}],"drop":[3]}. Answer {"merge":[],"drop":[]} when nothing needs tidying.',
		].join("\n\n"),
		prompt: [
			`Today is ${today}.`,
			...facts.map(
				(fact, index) =>
					`${index + 1}. (saved ${fact.source.at.slice(0, 10)}) ${fact.versions.at(-1)?.text ?? ""}`,
			),
		].join("\n"),
	};
}

/**
 * The tidy-up the model's `answer` asks for, of `facts` as `tidyRequest` numbered them. Null
 * unless every change in it can be made: each number names a fact once at most, a merge joins
 * at least two facts for the same audience into wording a fact may hold. Each group keeps its
 * oldest fact.
 */
export function tidyPlan(answer: string, facts: Fact[]): TidyPlan | null {
	const json = answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1);
	let sent: unknown;
	try {
		sent = JSON.parse(json);
	} catch {
		return null;
	}
	const read = tidyAnswer.safeParse(sent);
	if (!read.success) return null;
	const named = new Set<number>();
	const factOf = (number: number) => {
		const fact = Number.isInteger(number) && !named.has(number) ? facts[number - 1] : undefined;
		named.add(number);
		return fact;
	};
	const plan: TidyPlan = { merge: [], drop: [] };
	for (const group of read.data.merge ?? []) {
		const joined = [...group.facts].sort((a, b) => a - b).map(factOf);
		const scope = joined[0]?.scope;
		if (joined.length < 2 || refusedText(group.text)) return null;
		if (joined.some((fact) => !fact || fact.scope !== scope)) return null;
		plan.merge.push({ ids: joined.flatMap((fact) => fact?.id ?? []), text: group.text });
	}
	for (const number of read.data.drop ?? []) {
		const fact = factOf(number);
		if (!fact) return null;
		plan.drop.push(fact.id);
	}
	return plan;
}

/** What the bot remembers, in the system prompt of every request; nothing while it remembers nothing. */
export function memorySection(memory: () => CoreMemory): PromptSection {
	return {
		key: "memory",
		render: () => {
			const current = memory().current();
			if (!current.length) return undefined;
			return [
				"What you remember for the owner, from what they told you. Follow it in every answer.",
				...current.map((text) => `- ${text}`),
			].join("\n");
		},
	};
}
