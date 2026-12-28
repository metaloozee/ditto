import type { TransactionalKv } from "./timeline.ts";

const LIFETIME = "computerLifetime";

export interface LifetimeSettings {
	normalMs: number;
	hardLimitMs: number;
	stepMs: number;
	savingMs: number;
}

interface KeptLifetime {
	startedAt: number;
	grantedMs: number;
	saveBy?: number;
}

export class ComputerLifetime {
	readonly #kv: TransactionalKv["kv"];
	readonly #settings: LifetimeSettings;

	constructor(kv: TransactionalKv["kv"], settings: LifetimeSettings) {
		this.#kv = kv;
		this.#settings = settings;
	}

	get #mostBeforeSavingMs(): number {
		return this.#settings.hardLimitMs - this.#settings.savingMs;
	}

	begin(now: number): number {
		const { normalMs, hardLimitMs, savingMs } = this.#settings;
		if (!Number.isFinite(normalMs) || normalMs <= 0) {
			throw new Error("COMPUTER_LIFETIME_SECONDS must be a positive number");
		}
		if (!Number.isFinite(hardLimitMs) || hardLimitMs <= savingMs) {
			throw new Error(
				`COMPUTER_MAX_LIFETIME_SECONDS must be more than ${savingMs / 1000}, the time kept for saving files`,
			);
		}
		const grantedMs = Math.min(normalMs, this.#mostBeforeSavingMs);
		this.#kv.put<KeptLifetime>(LIFETIME, { startedAt: now, grantedMs });
		return now + grantedMs;
	}

	extend(now: number): number | null {
		const kept = this.#kv.get<KeptLifetime>(LIFETIME);
		if (!kept || kept.saveBy !== undefined) return null;
		const moreMs = Math.min(
			this.#settings.stepMs,
			this.#mostBeforeSavingMs - kept.grantedMs,
			kept.startedAt + this.#mostBeforeSavingMs - now,
		);
		if (!(moreMs > 0)) return null;
		this.#kv.put<KeptLifetime>(LIFETIME, { ...kept, grantedMs: kept.grantedMs + moreMs });
		return now + moreMs;
	}

	savingTimeLeft(now: number): number {
		const { hardLimitMs, savingMs } = this.#settings;
		const kept = this.#kv.get<KeptLifetime>(LIFETIME) ?? { startedAt: now, grantedMs: 0 };
		const saveBy = kept.saveBy ?? Math.min(now + savingMs, kept.startedAt + hardLimitMs);
		this.#kv.put<KeptLifetime>(LIFETIME, { ...kept, saveBy });
		return Math.min(savingMs, Math.max(0, saveBy - now));
	}

	forget(): void {
		this.#kv.delete(LIFETIME);
	}
}
