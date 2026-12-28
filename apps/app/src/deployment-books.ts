export interface AccountMonth {
	month: string;
	accountId: string;
	owed: number;
	revision: number;
}

export interface Room {
	atLeast: number;
	limit: number;
}

interface Database {
	prepare(query: string): {
		bind(...values: (string | number)[]): { first(): Promise<object | null> };
	};
}

const KEEP_THE_NEWEST = `
	ON CONFLICT (month, account_id) DO UPDATE SET owed = excluded.owed, revision = excluded.revision
	WHERE excluded.revision > included_spending.revision
	RETURNING revision`;

const CLAIM = `
	INSERT INTO included_spending (month, account_id, owed, revision)
	SELECT ?1, ?2, ?3 + ?5, ?4
	WHERE ?3 + ?6 + (
		SELECT coalesce(sum(owed), 0) FROM included_spending WHERE month = ?1 AND account_id <> ?2
	) <= ?7
	${KEEP_THE_NEWEST}`;

const REPORT = `
	INSERT INTO included_spending (month, account_id, owed, revision)
	VALUES (?1, ?2, ?3, ?4)
	${KEEP_THE_NEWEST}`;

const HAS_ROOM = `
	SELECT 1 AS room FROM (
		SELECT coalesce(sum(owed), 0) AS owed FROM included_spending WHERE month = ?1
	) WHERE owed + ?2 <= ?3`;

const LONGEST_WAIT_MS = 5_000;

async function inTime(asked: Promise<object | null>): Promise<boolean> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() => reject(new Error("The deployment's count of included spending didn't answer")),
			LONGEST_WAIT_MS,
		);
	});
	try {
		return (await Promise.race([asked, late])) !== null;
	} finally {
		clearTimeout(timer);
	}
}

export class DeploymentBooks {
	readonly #db: Database;

	constructor(db: Database) {
		this.#db = db;
	}

	claim(before: AccountMonth, cost: number, { atLeast, limit }: Room): Promise<boolean> {
		const { month, accountId, owed, revision } = before;
		return this.#ask(CLAIM, month, accountId, owed, revision, cost, Math.max(cost, atLeast), limit);
	}

	async report({ month, accountId, owed, revision }: AccountMonth): Promise<void> {
		await this.#ask(REPORT, month, accountId, owed, revision);
	}

	hasRoom(month: string, { atLeast, limit }: Room): Promise<boolean> {
		return this.#ask(HAS_ROOM, month, atLeast, limit);
	}

	#ask(query: string, ...values: (string | number)[]): Promise<boolean> {
		return inTime(
			this.#db
				.prepare(query)
				.bind(...values)
				.first(),
		);
	}
}
