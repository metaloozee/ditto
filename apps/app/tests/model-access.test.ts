import { describe, expect, it } from "vite-plus/test";

import {
	canMessage,
	interruptionActions,
	offeredPair,
	pairLabel,
	samePair,
	withModelId,
} from "../src/lib/model-access.ts";
import { type ConnectionTrouble, withoutLimit } from "../src/lib/model-connections.ts";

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
	expect(
		canMessage({ connections: [], included: withoutLimit([{ id: "c", name: "Model C" }]) }),
	).toBe(true);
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

describe("a pair on an included model", () => {
	const included = withoutLimit([
		{ id: "vendor/large", name: "Large" },
		{ id: "vendor/small", name: "Small" },
	]);
	const access = { connections: [], included };
	const small = { connectionId: "included", model: "vendor/small" };

	it("is kept with its name, so it can still be named once the operator removes it", () => {
		const kept = offeredPair(access, small);
		expect(kept).toEqual({ ...small, name: "Small" });
		const without = { connections: [], included: withoutLimit(included.models.slice(0, 1)) };
		expect(offeredPair(without, small)).toBeUndefined();
		expect(kept && pairLabel(without, kept)).toBe("Small · Included");
		expect(kept && pairLabel({ connections: [] }, kept)).toBe("Small · Included");
	});

	it("still means the Workers AI model when it was stored by name alone", () => {
		const before = { connectionId: "included", model: "DeepSeek V4.1 Flash" };
		const now = withModelId(before);
		expect(now).toEqual({
			connectionId: "included",
			model: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
			name: "DeepSeek V4.1 Flash",
		});
		expect(samePair(before, now)).toBe(true);
		expect(offeredPair(access, before)).toBeUndefined();
		const own = { connectionId: "own", model: "DeepSeek V4.1 Flash" };
		expect(withModelId(own)).toBe(own);
	});
});
