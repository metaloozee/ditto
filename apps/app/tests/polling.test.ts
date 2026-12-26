import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { readAtThePagePace } from "../src/hooks/use-polling.ts";

const page = Object.assign(new EventTarget(), { visibilityState: "visible" });

function turn(visibilityState: "visible" | "hidden") {
	page.visibilityState = visibilityState;
	page.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("window", globalThis);
	vi.stubGlobal("document", page);
	page.visibilityState = "visible";
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function follow() {
	const read = vi.fn();
	const stop = readAtThePagePace(read, 2000);
	const readsIn = (ms: number) => {
		read.mockClear();
		vi.advanceTimersByTime(ms);
		return read.mock.calls.length;
	};
	return { read, stop, readsIn };
}

it("reads a hidden page once a minute, and on return at once and on a single timer again", () => {
	const { read, stop, readsIn } = follow();
	expect(read).toHaveBeenCalledOnce();
	expect(readsIn(60_000)).toBe(30);

	read.mockClear();
	turn("hidden");
	expect(read).not.toHaveBeenCalled();
	expect(readsIn(180_000)).toBe(3);

	read.mockClear();
	turn("visible");
	expect(read).toHaveBeenCalledOnce();
	expect(readsIn(60_000)).toBe(30);
	stop();
});

it("fills a page opened in the background at once, then reads it once a minute", () => {
	page.visibilityState = "hidden";
	const { read, stop, readsIn } = follow();
	expect(read).toHaveBeenCalledOnce();
	expect(readsIn(60_000)).toBe(1);
	stop();
});

it("reads nothing more once stopped, even when the page is shown again", () => {
	const { read, stop, readsIn } = follow();
	turn("hidden");
	stop();
	read.mockClear();
	turn("visible");
	expect(read).not.toHaveBeenCalled();
	expect(readsIn(120_000)).toBe(0);
});
