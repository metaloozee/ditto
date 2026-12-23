import * as z from "zod/mini";

import { sameName } from "./app-access.ts";
import type { AppRead, EarlierResult, UsableApp } from "./app-rpc.ts";
import { shownAppSchema } from "./lib/apps.ts";

type Kept = Exclude<AppRead, { repositories: unknown }>;

type Row = {
	quote: string;
	result: string;
	turn_id: string;
	connection: string;
	source: string;
	at: string;
	next: number | null;
	is_empty: number;
};

type Source = Omit<EarlierResult, "id" | "connection" | "at">;

const sourceSchema: z.ZodMiniType<Source> = z.object({
	app: shownAppSchema,
	who: z.optional(z.string()),
	action: z.string(),
	repository: z.optional(z.string()),
});

export interface EarlierPart {
	result: EarlierResult;
	turn: string;
	quote: string;
	isEmpty: boolean;
	isFirst: boolean;
	next?: { from: number; wasRead: boolean };
}

interface Fetched {
	turn: string;
	call: string;
	by: Omit<UsableApp, "handle">;
	action: string;
	args: Record<string, unknown>;
	from?: number;
	read: Kept;
}

async function digestOf(asked: unknown): Promise<string> {
	const bytes = new TextEncoder().encode(JSON.stringify(asked));
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
	return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const resultOf = ({ result, connection, source, at }: Row): EarlierResult => ({
	id: result,
	connection,
	at,
	...sourceSchema.parse(JSON.parse(source)),
});

export class AppReferences {
	readonly #sql: SqlStorage;

	constructor(sql: SqlStorage) {
		this.#sql = sql;
		sql.exec(
			`CREATE TABLE IF NOT EXISTS ditto_app_results (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				quote TEXT NOT NULL UNIQUE,
				result TEXT NOT NULL,
				starts INTEGER NOT NULL,
				next INTEGER,
				is_first INTEGER NOT NULL,
				is_empty INTEGER NOT NULL,
				turn_id TEXT NOT NULL,
				call_id TEXT NOT NULL,
				asked TEXT NOT NULL,
				connection TEXT NOT NULL,
				source TEXT NOT NULL,
				at TEXT NOT NULL
			)`,
		);
		sql.exec("CREATE INDEX IF NOT EXISTS ditto_app_results_parts ON ditto_app_results (result)");
		sql.exec("CREATE INDEX IF NOT EXISTS ditto_app_results_turns ON ditto_app_results (turn_id)");
	}

	async keep({ turn, call, by, action, args, from = 0, read }: Fetched): Promise<string> {
		const { connection, app, who } = by;
		const asked = await digestOf([connection, action, args]);
		const quote = crypto.randomUUID();
		const source: Source = {
			app,
			...(who && { who }),
			action,
			...(read.repository && { repository: read.repository }),
		};
		this.#sql.exec("DELETE FROM ditto_app_results WHERE turn_id = ? AND call_id = ?", turn, call);
		const [before] = this.#sql
			.exec<{ result: string }>(
				`SELECT result FROM ditto_app_results
				WHERE turn_id = ? AND asked = ? AND next = ? ORDER BY seq DESC LIMIT 1`,
				turn,
				asked,
				from,
			)
			.toArray();
		this.#sql.exec(
			`INSERT INTO ditto_app_results
				(quote, result, starts, next, is_first, is_empty, turn_id, call_id, asked, connection, source, at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			quote,
			before?.result ?? quote.slice(0, 8),
			from,
			"part" in read ? (read.part.next ?? null) : null,
			before ? 0 : 1,
			"nothing" in read ? 1 : 0,
			turn,
			call,
			asked,
			connection,
			JSON.stringify(source),
			new Date().toISOString(),
		);
		return quote;
	}

	before(
		turn: string,
		usable: readonly Pick<UsableApp, "connection" | "repositories">[],
	): EarlierResult[] {
		const isStillOpen = ({ connection, repository }: EarlierResult) => {
			const chosen = usable.find((each) => each.connection === connection)?.repositories;
			return !chosen || chosen.some((name) => repository && sameName(name, repository));
		};
		return this.#sql
			.exec<Row>(
				`SELECT * FROM ditto_app_results
				WHERE is_first = 1 AND turn_id <> ? AND connection IN (SELECT value FROM json_each(?))
				ORDER BY seq DESC`,
				turn,
				JSON.stringify(usable.map(({ connection }) => connection)),
			)
			.toArray()
			.map(resultOf)
			.filter(isStillOpen);
	}

	part(id: string, from?: number): EarlierPart | undefined {
		const rows = this.#sql
			.exec<Row & { starts: number }>(
				"SELECT * FROM ditto_app_results WHERE result = ? ORDER BY seq",
				id,
			)
			.toArray();
		const [first] = rows;
		const found = from === undefined ? first : rows.find(({ starts }) => starts === from);
		if (!first || !found) return undefined;
		const { next } = found;
		return {
			result: resultOf(first),
			turn: found.turn_id,
			quote: found.quote,
			isEmpty: found.is_empty === 1,
			isFirst: found === first,
			...(next !== null && {
				next: { from: next, wasRead: rows.some(({ starts }) => starts === next) },
			}),
		};
	}
}
