import { describe, expect, it } from "vite-plus/test";

import { isNewsAfter, isUnseen, mostUrgent, shownActivity } from "../src/lib/bot-activity.ts";
import type { BotActivity } from "../src/workspace-rpc.ts";

const latest = (status: BotActivity["status"], seen?: true): BotActivity => ({
	turn: "turn-1",
	status,
	at: "2026-12-25T06:00:00.000Z",
	subject: "Ship the launch post",
	...(seen ? { seen } : {}),
});

describe("what the sidebar says a bot is doing", () => {
	it.each([
		["running", "working"],
		["failed", "failed"],
		["paused", "paused"],
		["interrupted", "paused"],
	] as const)("shows a %s turn as %s, with what it is about", (status, state) => {
		expect(shownActivity({ writer: latest(status) }, [])).toEqual({
			writer: { state, about: "Ship the launch post" },
		});
	});

	it.each([
		["one the owner stopped", latest("stopped")],
		["one that finished", latest("completed")],
		["one seen to fail", latest("failed", true)],
	])("shows nothing for %s", (_, activity) => {
		expect(shownActivity({ writer: activity }, [])).toEqual({});
	});

	it("says what an unread bot wrote about, with no state once its turn is over", () => {
		const activity = { writer: latest("completed"), analyst: latest("completed") };
		expect(shownActivity(activity, [], { unread: ["writer"] })).toEqual({
			writer: { about: "Ship the launch post" },
		});
	});

	it("puts a waiting request before the turn that asked, and shows one with no turn", () => {
		expect(shownActivity({ writer: latest("paused") }, ["writer", "analyst"])).toEqual({
			writer: { state: "waiting", about: "Ship the launch post" },
			analyst: { state: "waiting" },
		});
	});

	it("doesn't call the open conversation failed, but still says it is working", () => {
		expect(shownActivity({ writer: latest("failed") }, [], { open: "writer" })).toEqual({});
		expect(shownActivity({ writer: latest("running") }, [], { open: "writer" })).toMatchObject({
			writer: { state: "working" },
		});
	});

	it("reports only a failure nobody has looked at as unseen", () => {
		expect(isUnseen(latest("failed"))).toBe(true);
		expect(isUnseen(latest("failed", true))).toBe(false);
		expect(isUnseen(latest("completed"))).toBe(false);
		expect(isUnseen(latest("running"))).toBe(false);
		expect(isUnseen(undefined)).toBe(false);
	});

	it("keeps a bot's latest turn when an older one is edited, stopped or told again", () => {
		const older = (status: BotActivity["status"], at: string): BotActivity => ({
			...latest(status),
			turn: "turn-0",
			at,
		});
		const before = "2026-12-25T05:00:00.000Z";
		const after = "2026-12-25T07:00:00.000Z";
		expect(isNewsAfter(latest("running"), older("completed", before))).toBe(false);
		expect(isNewsAfter(latest("completed", true), older("completed", before))).toBe(false);
		expect(isNewsAfter(latest("running"), older("stopped", after))).toBe(false);
		expect(isNewsAfter(latest("completed", true), latest("completed"))).toBe(false);
	});

	it("follows the latest turn as it moves, a new one, and an old one carried on", () => {
		const other = (status: BotActivity["status"]): BotActivity => ({
			...latest(status),
			turn: "turn-0",
			at: "2026-12-25T07:00:00.000Z",
		});
		expect(isNewsAfter(latest("running"), latest("completed"))).toBe(true);
		expect(isNewsAfter(latest("completed"), other("running"))).toBe(true);
		expect(isNewsAfter(latest("running"), other("running"))).toBe(true);
		expect(isNewsAfter(latest("paused"), other("completed"))).toBe(true);
	});

	it("speaks for a closed section with its most urgent bot", () => {
		expect(mostUrgent(["paused", undefined, "working", "waiting"])).toBe("waiting");
		expect(mostUrgent(["paused", "working", "failed"])).toBe("failed");
		expect(mostUrgent([undefined])).toBeUndefined();
	});
});
