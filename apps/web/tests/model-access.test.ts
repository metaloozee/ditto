import { expect, it } from "vite-plus/test";

import { interruptionActions } from "../src/lib/model-access.ts";

// A limit never moves a turn by itself: the owner resumes it on the default pair.
it("offers to resume a limited turn on the default pair only when it differs", () => {
	const turn = { connectionId: "oc-1", model: "Model A" };
	const other = { connectionId: "oc-1", model: "Model B" };
	expect(interruptionActions("Throttled", turn, other)).toEqual([
		{ kind: "resume", pair: other, primary: true },
		{ kind: "settings", primary: false },
	]);
	expect(interruptionActions("Throttled", turn, { ...turn })).toEqual([
		{ kind: "settings", primary: false },
	]);
	expect(interruptionActions("Throttled", turn, undefined)).toEqual([
		{ kind: "settings", primary: false },
	]);
});
