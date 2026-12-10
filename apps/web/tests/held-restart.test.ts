// A taken-over computer whose restart fails is tried again less and less often, and after half
// an hour of failures it stays stopped, as after the owner's stop (#94).
import { describe, expect, it } from "vite-plus/test";

import { nextRestartTry } from "../src/workspace-rpc.ts";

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
