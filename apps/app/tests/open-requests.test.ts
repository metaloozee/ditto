import { beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { LONGEST_SILENCE_MS, OpenRequests } from "../src/open-requests.ts";

const settle = vi.fn();
let requests: OpenRequests;

beforeEach(() => {
	vi.useFakeTimers();
	onTestFinished(() => void vi.useRealTimers());
	settle.mockReset();
	requests = new OpenRequests(settle);
});

describe("an open included request", () => {
	it("ends and settles in full once the provider has been silent for ten minutes", () => {
		const signal = requests.open("one");
		vi.advanceTimersByTime(LONGEST_SILENCE_MS - 1);
		requests.heard("one");
		vi.advanceTimersByTime(LONGEST_SILENCE_MS - 1);
		expect(signal.aborted).toBe(false);
		expect(settle).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);
		expect(signal.aborted).toBe(true);
		expect(settle.mock.calls).toEqual([["one", undefined]]);
	});

	it("settles at once and only once when it is stopped, at its cost if that is known", () => {
		const signal = requests.open("one");
		requests.costs("one", () => 20);
		requests.stop("one", "Stopped");
		requests.stop("one", "Stopped");
		vi.advanceTimersByTime(2 * LONGEST_SILENCE_MS);
		expect(signal.reason).toEqual(new Error("Stopped"));
		expect(settle.mock.calls).toEqual([["one", 20]]);
	});

	it("leaves no timer behind that would keep the object awake after it closes", () => {
		requests.open("one");
		requests.heard("one");
		requests.close("one");
		requests.heard("one");
		expect(vi.getTimerCount()).toBe(0);
	});
});
