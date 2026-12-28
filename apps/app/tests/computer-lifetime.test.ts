import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { ComputerLifetime, type LifetimeSettings } from "../src/computer-lifetime.ts";
import { memoryStorage } from "./memory-storage.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SHIPPED: LifetimeSettings = {
	normalMs: HOUR,
	hardLimitMs: 4 * HOUR,
	stepMs: 15 * MINUTE,
	savingMs: 5 * MINUTE,
};

function computerWith(settings: Partial<LifetimeSettings> = {}) {
	const { storage } = memoryStorage();
	const kept = { ...SHIPPED, ...settings };
	return { evicted: () => new ComputerLifetime(storage.kv, kept) };
}

describe("how long the shared computer may run (#208)", () => {
	it("extends in steps, and leaves the last minutes before the hard limit for saving files", () => {
		const { evicted } = computerWith();
		let deadline = evicted().begin(0);
		const deadlines = [deadline];
		for (let next = evicted().extend(deadline); next !== null; next = evicted().extend(deadline)) {
			deadline = next;
			deadlines.push(deadline);
		}
		expect(deadlines.slice(0, 3)).toEqual([60, 75, 90].map((at) => at * MINUTE));
		expect(deadlines.at(-1)).toBe(235 * MINUTE);
		expect(evicted().savingTimeLeft(deadline)).toBe(5 * MINUTE);
	});

	it("starts saving early when the normal lifetime reaches the hard limit", () => {
		const { evicted } = computerWith({ normalMs: 6 * HOUR });
		expect(evicted().begin(0)).toBe(235 * MINUTE);
		expect(evicted().extend(235 * MINUTE)).toBeNull();
	});

	it("gives a save that an eviction interrupted only the rest of its time, and no extension", () => {
		const { evicted } = computerWith();
		const deadline = evicted().begin(0);
		expect(evicted().savingTimeLeft(deadline)).toBe(5 * MINUTE);
		expect(evicted().savingTimeLeft(deadline + 2 * MINUTE)).toBe(3 * MINUTE);
		expect(evicted().extend(deadline + 2 * MINUTE)).toBeNull();
		expect(evicted().savingTimeLeft(deadline + 9 * MINUTE)).toBe(0);
	});

	it("extends nothing for a computer whose start it never recorded", () => {
		const { evicted } = computerWith();
		expect(evicted().extend(HOUR)).toBeNull();
		expect(evicted().savingTimeLeft(HOUR)).toBe(5 * MINUTE);
	});

	it("refuses settings that leave no time before the files are saved", () => {
		expect(() =>
			computerWith({ hardLimitMs: 5 * MINUTE })
				.evicted()
				.begin(0),
		).toThrow(/COMPUTER_MAX_LIFETIME_SECONDS/);
	});

	it("stops by the hard limit in any order of late alarms, evictions and clock steps", () => {
		const events = fc.array(
			fc.record({
				lateMs: fc.integer({ min: 0, max: 30 * MINUTE }),
				clockStepMs: fc.integer({ min: -2 * HOUR, max: 2 * HOUR }),
			}),
			{ minLength: 1, maxLength: 20 },
		);
		const normal = fc.integer({ min: 1, max: 6 * HOUR });
		void fc.assert(
			fc.property(events, normal, fc.boolean(), (happens, normalMs, hasSteadyClock) => {
				const { evicted } = computerWith({ normalMs });
				let clock = 1_000 * HOUR;
				let promisedMs = 0;
				let ranMs = 0;
				let lastLateMs = 0;
				let deadline: number | null = evicted().begin(clock);
				for (let turn = 0; deadline !== null; turn++) {
					const { lateMs, clockStepMs } = happens[turn % happens.length]!;
					const waitMs: number = deadline - clock;
					promisedMs += waitMs;
					ranMs += waitMs + lateMs;
					lastLateMs = lateMs;
					clock += waitMs + lateMs + (hasSteadyClock ? 0 : clockStepMs);
					deadline = evicted().extend(clock);
				}
				const savingMs = evicted().savingTimeLeft(clock);
				expect(savingMs).toBeGreaterThanOrEqual(0);
				expect(promisedMs + savingMs).toBeLessThanOrEqual(SHIPPED.hardLimitMs);
				if (hasSteadyClock) {
					expect(ranMs + savingMs).toBeLessThanOrEqual(SHIPPED.hardLimitMs + lastLateMs);
				}
			}),
		);
	});
});
