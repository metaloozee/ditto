import { describe, expect, it } from "vite-plus/test";

import {
	canMessage,
	interruptionActions,
	offeredPair,
	ownPair,
	pairLabel,
	samePair,
	withModelId,
} from "../src/lib/model-access.ts";
import type {
	ConnectionTrouble,
	IncludedModel,
	IncludedMonth,
} from "../src/lib/model-connections.ts";

const monthOf = (models: readonly IncludedModel[]): IncludedMonth => ({
	models,
	used: 0,
	resetsAt: new Date("2027-01-01T00:00:00Z"),
});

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
	expect(canMessage({ connections: [], included: monthOf([{ id: "c", name: "Model C" }]) })).toBe(
		true,
	);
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
	const included = monthOf([
		{ id: "vendor/large", name: "Large" },
		{ id: "vendor/small", name: "Small" },
	]);
	const access = { connections: [], included };
	const small = { connectionId: "included", model: "vendor/small" };

	it("is kept with its name, so it can still be named once the operator removes it", () => {
		const kept = offeredPair(access, small);
		expect(kept).toEqual({ ...small, name: "Small" });
		const without = { connections: [], included: monthOf(included.models.slice(0, 1)) };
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

describe("a reply stopped by the spending limit", () => {
	const connection = (id: string, trouble?: ConnectionTrouble) => ({
		id,
		kind: "custom" as const,
		name: id,
		url: "https://models.example.com/v1",
		models: [{ id: "first", contextWindow: 128_000 }],
		trouble,
	});
	const included = monthOf([{ id: "vendor/large", name: "Large" }]);
	const large = { connectionId: "included", model: "vendor/large" };

	it("can move to a pair of the owner’s, never to another included model", () => {
		const own = { connectionId: "studio", model: "first" };
		const connections = [connection("broken", "ReconnectNeeded"), connection("studio")];
		expect(ownPair({ connections, included }, large)).toEqual(own);
		const chosen = { connectionId: "broken", model: "first" };
		expect(ownPair({ connections, included }, chosen)).toEqual(chosen);
		expect(ownPair({ connections: [], included }, large)).toBeUndefined();
	});
});
