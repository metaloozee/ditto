import { describe, expect, it } from "vite-plus/test";

import { readAnswer } from "../src/lib/actions.ts";

describe("an owner's answer about an uncertain action, still owed to the bot", () => {
	const owed = { id: "dispatch-1", bot: "b1", turn: "t1", command: "./deploy.sh" };

	it("is about a shell command when it was stored before actions had kinds", () => {
		expect(readAnswer({ ...owed, answer: "once" })).toEqual({
			...owed,
			kind: "shell",
			answer: "once",
		});
	});
});
