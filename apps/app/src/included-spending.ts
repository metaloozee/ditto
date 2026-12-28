import type { DeploymentBooks } from "./deployment-books.ts";
import { hasRoom, reserve, settle, settleAllInFull, thisMonth, total } from "./lib/spending.ts";
import type { LimitScope, Spending } from "./lib/spending.ts";

interface Kv {
	get<T>(key: string): T | undefined;
	put<T>(key: string, value: T): void;
	delete(key: string): unknown;
}

export interface SpendingLimits {
	account?: number;
	deployment?: number;
	dearestRequest: number;
}

export interface SpendingHost {
	kv: Kv;
	books: DeploymentBooks;
	accountId: () => string;
	limits: () => SpendingLimits;
	scheduleReport: () => Promise<void>;
	changed: () => void;
}

interface LimitStop {
	month: string;
	needed: number;
}

interface Reported {
	month: string;
	revision: number;
	owed: number | "unknown";
}

export type Reservation = "reserved" | LimitScope | "uncounted";

const SPENDING = "included:spending";
const ACCOUNT_STOP = "included:limit-stop";
const DEPLOYMENT_STOP = "included:deployment-stop";
const REPORTED = "included:reported";
const REPORT_AGAIN_MS = 60_000;

export class IncludedSpending {
	readonly #host: SpendingHost;
	readonly #claiming = new Map<string, number>();
	#line: Promise<unknown> = Promise.resolve();

	constructor(host: SpendingHost) {
		this.#host = host;
	}

	countWhatAResetCutOff(): void {
		const spending = this.#host.kv.get<Spending>(SPENDING);
		if (spending && Object.keys(spending.held).length > 0) {
			this.#host.kv.put(SPENDING, settleAllInFull(spending));
		}
	}

	month(): Spending {
		return thisMonth(this.#host.kv.get<Spending>(SPENDING), new Date());
	}

	reached(): LimitScope | undefined {
		if (this.#isAccountStopped()) return "account";
		return this.#isDeploymentStopped() ? "deployment" : undefined;
	}

	forgetLiftedStops(): void {
		const { kv } = this.#host;
		if (!this.#isAccountStopped() && kv.get(ACCOUNT_STOP)) kv.delete(ACCOUNT_STOP);
		if (!this.#isDeploymentStopped() && kv.get(DEPLOYMENT_STOP)) kv.delete(DEPLOYMENT_STOP);
	}

	#isAccountStopped(): boolean {
		const stop = this.#host.kv.get<LimitStop>(ACCOUNT_STOP);
		const needed = stop?.month === this.month().month ? stop.needed : 1;
		return !hasRoom(this.#withClaims(), needed, this.#host.limits().account);
	}

	#isDeploymentStopped(): boolean {
		const isLimited = this.#host.limits().deployment !== undefined;
		return isLimited && this.#host.kv.get<string>(DEPLOYMENT_STOP) === this.month().month;
	}

	async reserve(id: string, cost: number): Promise<Reservation> {
		const { kv, limits, changed } = this.#host;
		const { account, deployment } = limits();
		this.forgetLiftedStops();
		if (this.#isAccountStopped()) return "account";
		if (!reserve(this.#withClaims(), id, cost, account)) {
			kv.put<LimitStop>(ACCOUNT_STOP, { month: this.month().month, needed: cost });
			return "account";
		}
		if (deployment === undefined) {
			this.#hold(id, cost);
			return "reserved";
		}
		this.#claiming.set(id, cost);
		try {
			return await this.#inLine(() => this.#claim(id, cost));
		} catch (error) {
			console.error("An included request wasn't sent, because it couldn't be counted:", error);
			return "uncounted";
		} finally {
			this.#claiming.delete(id);
			changed();
		}
	}

	settle(id: string, cost?: number): void {
		this.#host.kv.put(SPENDING, settle(this.month(), id, cost));
	}

	nextReport(): number {
		const isExpected =
			this.#claiming.size > 0 || this.#owesReport() || Object.keys(this.month().held).length > 0;
		const isCounted = this.#host.limits().deployment !== undefined;
		return isCounted && isExpected ? Date.now() + REPORT_AGAIN_MS : Infinity;
	}

	async catchUp(): Promise<void> {
		if (this.#owesReport() || this.reached() === "deployment") await this.look();
	}

	async look(): Promise<void> {
		if (this.#host.limits().deployment === undefined) return;
		try {
			await this.#inLine(() => this.#look());
		} catch (error) {
			console.error("The deployment's included spending is looked up again later:", error);
		}
		this.#host.changed();
	}

	#withClaims(): Spending {
		const spending = this.month();
		return { ...spending, held: { ...spending.held, ...Object.fromEntries(this.#claiming) } };
	}

	#hold(id: string, cost: number): void {
		const { kv } = this.#host;
		kv.put(SPENDING, reserve(this.month(), id, cost));
	}

	#inLine<T>(act: () => Promise<T>): Promise<T> {
		const acted = this.#line.then(act);
		this.#line = acted.catch(() => {});
		return acted;
	}

	#reported(): Reported {
		const reported = this.#host.kv.get<Reported>(REPORTED);
		const { month } = this.month();
		if (reported?.month === month) return reported;
		return { month, revision: reported?.revision ?? 0, owed: 0 };
	}

	#owesReport(): boolean {
		return (
			this.#host.limits().deployment !== undefined && this.#reported().owed !== total(this.month())
		);
	}

	#nextReported(): Reported {
		const { month, revision } = this.#reported();
		const next: Reported = { month, revision: revision + 1, owed: "unknown" };
		this.#host.kv.put(REPORTED, next);
		return next;
	}

	#room(): { atLeast: number; limit: number } {
		const { deployment = Infinity, dearestRequest } = this.#host.limits();
		return { atLeast: dearestRequest, limit: Math.min(deployment, Number.MAX_SAFE_INTEGER) };
	}

	async #claim(id: string, cost: number): Promise<Reservation> {
		const { kv, books, accountId, scheduleReport } = this.#host;
		await scheduleReport();
		const before = this.#reported();
		const { month, revision } = this.#nextReported();
		const owed = total(this.month());
		const isGranted = await books.claim(
			{ month, accountId: accountId(), owed, revision },
			cost,
			this.#room(),
		);
		if (!isGranted) {
			kv.put<Reported>(REPORTED, { ...before, revision });
			kv.put(DEPLOYMENT_STOP, month);
			return "deployment";
		}
		this.#hold(id, cost);
		kv.put<Reported>(REPORTED, { month, revision, owed: owed + cost });
		kv.delete(DEPLOYMENT_STOP);
		return "reserved";
	}

	async #look(): Promise<void> {
		const { kv, books, accountId } = this.#host;
		if (this.#owesReport()) {
			const { month, revision } = this.#nextReported();
			const owed = total(this.month());
			await books.report({ month, accountId: accountId(), owed, revision });
			kv.put<Reported>(REPORTED, { month, revision, owed });
		}
		const { month } = this.month();
		if (await books.hasRoom(month, this.#room())) kv.delete(DEPLOYMENT_STOP);
		else kv.put(DEPLOYMENT_STOP, month);
	}
}
