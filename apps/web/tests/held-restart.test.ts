// A taken-over computer whose restart fails is tried again less and less often, and after half
// an hour of failures it stays stopped, as after the owner's stop (#94).
import { describe, expect, it } from "vite-plus/test";

import { nextRestartTry, reclaimRestarts, restartFailed } from "../src/held-restart.ts";

const MINUTE = 60_000;

describe("the next try at a failed held restart", () => {
	it("doubles from 15 s with each failure, up to 5 min between tries", () => {
		const waits = [1, 2, 3, 4, 5, 6, 7].map((failures) => nextRestartTry(failures, 0));
		expect(waits).toEqual([15, 30, 60, 120, 240, 300, 300]);
	});

	it("gives up once tries have failed for 30 min", () => {
		expect(nextRestartTry(9, 29 * 60 + 59)).toBe(300);
		expect(nextRestartTry(10, 30 * 60)).toBeNull();
	});
});

describe("the owner's reclaim of a computer whose held restart failed", () => {
	const start = 1_000 * MINUTE;
	const gaveUp = restartFailed({ count: 9, since: start }, start + 30 * MINUTE).failures;

	it("starts it at once while a try waits, and once tries gave up", () => {
		expect(reclaimRestarts(restartFailed(undefined, start).failures)).toBe(true);
		expect(restartFailed({ count: 9, since: start }, start + 30 * MINUTE).wait).toBeNull();
		expect(reclaimRestarts(gaveUp)).toBe(true);
	});

	it("does nothing to a computer whose restart never failed, or the owner stopped", () => {
		expect(reclaimRestarts(undefined)).toBe(false);
	});

	it("tries again from 15 s, with half an hour to go, when its fresh try fails", () => {
		const later = start + 90 * MINUTE;
		const after = restartFailed(gaveUp, later);
		expect(after.wait).toBe(15);
		expect(after.failures).toEqual({ count: 1, since: later });
		expect(restartFailed(after.failures, later + 29 * MINUTE).wait).not.toBeNull();
	});
});
