import { describe, expect, it } from "vite-plus/test";

import { isUnseen, mostUrgent, shownActivity } from "../src/lib/bot-activity.ts";
import type { BotActivity } from "../src/workspace-rpc.ts";

const latest = (status: BotActivity["status"], seen?: true): BotActivity => ({
	turn: "turn-1",
	status,
	subject: "Ship the launch post",
	...(seen ? { seen } : {}),
});

describe("what the sidebar says a bot is doing", () => {
	it.each([
		["running", "working"],
		["completed", "done"],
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
		["one seen to finish", latest("completed", true)],
		["one seen to fail", latest("failed", true)],
	])("shows nothing for %s", (_, activity) => {
		expect(shownActivity({ writer: activity }, [])).toEqual({});
	});

	it("puts a waiting request before the turn that asked, and shows one with no turn", () => {
		expect(shownActivity({ writer: latest("paused") }, ["writer", "analyst"])).toEqual({
			writer: { state: "waiting", about: "Ship the launch post" },
			analyst: { state: "waiting" },
		});
	});

	it("doesn't call the open conversation unseen, but still says it is working", () => {
		expect(shownActivity({ writer: latest("completed") }, [], "writer")).toEqual({});
		expect(shownActivity({ writer: latest("running") }, [], "writer")).toMatchObject({
			writer: { state: "working" },
		});
	});

	it("reports only an ended turn nobody has looked at as unseen", () => {
		expect(isUnseen(latest("completed"))).toBe(true);
		expect(isUnseen(latest("completed", true))).toBe(false);
		expect(isUnseen(latest("running"))).toBe(false);
		expect(isUnseen(undefined)).toBe(false);
	});

	it("speaks for a closed section with its most urgent bot", () => {
		expect(mostUrgent(["done", undefined, "working", "waiting"])).toBe("waiting");
		expect(mostUrgent(["done", "working", "failed"])).toBe("failed");
		expect(mostUrgent([undefined])).toBeUndefined();
	});
});
