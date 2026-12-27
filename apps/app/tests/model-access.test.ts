import { expect, it } from "vite-plus/test";

import { canMessage, interruptionActions } from "../src/lib/model-access.ts";
import type { ConnectionTrouble } from "../src/lib/model-connections.ts";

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
	[undefined, true],
	["Unavailable", false],
	["Throttled", false],
	["ReconnectNeeded", false],
] satisfies [ConnectionTrouble | undefined, boolean][])(
	"gates messages when a connection’s trouble is %s",
	(trouble, allowed) => {
		expect(
			canMessage({
				connections: [
					{
						id: "one",
						kind: "custom",
						name: "Studio",
						url: "https://models.example.com/v1",
						models: [{ id: "Model A", contextWindow: 128_000 }],
						trouble,
					},
				],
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
