import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { sendSignUpCode } from "../src/lib/email-code-client.ts";
import { readModelAccess } from "../src/lib/model-access-api.ts";
import { pendingTurns, resumeTurn, sendTurn } from "../src/lib/turn.ts";

// What the browser does with an answer the server never meant to send.
const answers = (body: unknown, status = 200) =>
	vi.stubGlobal("fetch", async () => Response.json(body, { status }));
const streams = (...events: unknown[]) =>
	vi.stubGlobal(
		"fetch",
		async () => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")),
	);
afterEach(() => vi.unstubAllGlobals());

const pair = { connectionId: "c1", model: "m1" };

describe("a turn", () => {
	const send = async () => {
		const seen = { started: [] as string[], reply: "" };
		const status = await sendTurn(
			"w1",
			"b1",
			"hello",
			(text) => (seen.reply += text),
			(id) => seen.started.push(id),
		);
		return { status, ...seen };
	};

	it("streams its reply, skipping an event type this client doesn't know", async () => {
		streams(
			{ type: "start", turnId: "t1", pair },
			{ type: "usage", tokens: 12 },
			{ type: "delta", text: "po" },
			{ type: "delta", text: "ng" },
			{ type: "end", status: "completed" },
		);
		await expect(send()).resolves.toEqual({ status: "completed", started: ["t1"], reply: "pong" });
	});

	it.each([
		{ type: "delta", text: 5 },
		{ type: "end", status: "exploded" },
		{ type: "start", pair },
	])("fails on a known event it can't read: %j", async (event) => {
		streams({ type: "start", turnId: "t1", pair }, { type: "delta", text: "po" }, event, {
			type: "end",
			status: "completed",
		});
		await expect(send()).resolves.toMatchObject({ status: "failed", reply: "po" });
	});

	it("is queued under the ID the server names", async () => {
		answers({ queued: "t2" }, 202);
		await expect(send()).resolves.toEqual({ status: "queued", started: ["t2"], reply: "" });
	});

	it.each([{ queued: 7 }, {}, null])(
		"stays queued without an ID when 202 carries %j",
		async (body) => {
			answers(body, 202);
			await expect(send()).resolves.toEqual({ status: "queued", started: [], reply: "" });
		},
	);
});

describe("pending turns", () => {
	const pending = {
		turns: [
			{
				id: "t1",
				pair,
				message: "hello",
				reply: "po",
				status: "interrupted",
				interruption: "Throttled",
				startedAt: "2026-11-29T00:00:00.000Z",
			},
		],
		unfinished: "t1",
		queue: [{ id: "t2", message: "again", queuedAt: "2026-11-29T00:00:01.000Z" }],
	};

	it("are read as the server sent them", async () => {
		answers(pending);
		await expect(pendingTurns("w1", "b1", [])).resolves.toEqual(pending);
	});

	it.each([
		{ ...pending, turns: "none" },
		{ ...pending, queue: [{ id: "t2" }] },
		{ ...pending, turns: [{ ...pending.turns[0], status: "exploded" }] },
		{ turns: [] },
	])("read as unreachable when malformed: %j", async (body) => {
		answers(body);
		await expect(pendingTurns("w1", "b1", [])).resolves.toBeNull();
	});
});

describe("a refused resume", () => {
	it("gives the server's reason", async () => {
		answers({ error: "That model can’t take this turn now" }, 409);
		await expect(resumeTurn("w1", "b1", "t1", pair)).resolves.toBe(
			"That model can’t take this turn now",
		);
	});

	it.each([{ error: 5 }, null, "no"])("reads as unreachable when it carries %j", async (body) => {
		answers(body, 500);
		await expect(resumeTurn("w1", "b1", "t1", pair)).resolves.toBe("Ditto couldn’t be reached");
	});
});

describe("model access", () => {
	const view = {
		connections: [
			{
				id: "c1",
				provider: "opencode",
				state: "Throttled",
				resetsAt: "2026-11-29T01:00:00.000Z",
				models: ["m1"],
			},
		],
		defaultPair: pair,
		included: "Included model",
	};

	it("is read as the server sent it", async () => {
		answers(view);
		await expect(readModelAccess()).resolves.toEqual(view);
	});

	it.each([
		{ ...view, connections: [{ ...view.connections[0], state: "Melted" }] },
		{ ...view, defaultPair: "c1" },
		{ connections: [] },
		null,
	])("reads as unreachable when malformed: %j", async (body) => {
		answers(body);
		await expect(readModelAccess()).resolves.toBeNull();
	});
});

describe("an email code request", () => {
	it("succeeds with the wait the server names", async () => {
		answers({ resendIn: 30 });
		await expect(sendSignUpCode("ada@example.com")).resolves.toEqual({
			ok: true,
			data: { resendIn: 30 },
		});
	});

	it.each([{}, { resendIn: "soon" }, null])("fails when its success carries %j", async (body) => {
		answers(body);
		await expect(sendSignUpCode("ada@example.com")).resolves.toEqual({ ok: false, error: {} });
	});

	it("keeps what it can read of a refusal", async () => {
		answers({ code: "TOO_MANY_ATTEMPTS", attemptsLeft: "none" }, 429);
		await expect(sendSignUpCode("ada@example.com")).resolves.toEqual({
			ok: false,
			error: { code: "TOO_MANY_ATTEMPTS", attemptsLeft: undefined, retryAfter: undefined },
		});
	});
});
