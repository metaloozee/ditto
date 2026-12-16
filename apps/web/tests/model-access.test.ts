import { expect, it } from "vite-plus/test";

import { canMessage, interruptionActions, type ConnectionState } from "../src/lib/model-access.ts";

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

it.each([
	["Connected", true],
	["Refreshing", true],
	["Unavailable", false],
	["Throttled", false],
	["ReconnectNeeded", false],
] satisfies [ConnectionState, boolean][])(
	"gates messages when a connection is %s",
	(state, allowed) => {
		expect(
			canMessage({
				connections: [{ id: "oc-1", provider: "opencode", state, models: ["Model A"] }],
			}),
		).toBe(allowed);
	},
);

it("can start a message without a connection when the included model is available", () => {
	expect(canMessage({ connections: [] })).toBe(false);
	expect(canMessage({ connections: [], included: "Model C" })).toBe(true);
});

it("offers the recovery action for an interrupted turn and clears actions when it settles", () => {
	const turn = { connectionId: "oc-1", model: "Model A" };
	const fallback = { connectionId: "included", model: "Model C" };
	expect(interruptionActions("Unavailable", turn, fallback)).toEqual([
		{ kind: "check", primary: false },
	]);
	expect(interruptionActions("ReconnectNeeded", turn, fallback)).toEqual([
		{ kind: "reconnect", primary: true },
	]);
	expect(interruptionActions("Settled", turn, fallback)).toEqual([]);
});
