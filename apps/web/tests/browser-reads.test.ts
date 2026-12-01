import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { readFrame } from "../src/lib/conversation-socket.ts";
import { sendSignUpCode } from "../src/lib/email-code-client.ts";
import { readModelAccess } from "../src/lib/model-access-api.ts";
import { resumeTurn, startTurn } from "../src/lib/turn.ts";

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
	const start = () => startTurn("w1", "b1", "hello", "k1");

	it("starts under the ID its stream leads with, skipping an event type this client doesn't know", async () => {
		streams(
			{ type: "usage", tokens: 12 },
			{ type: "start", turnId: "t1", pair },
			{ type: "delta", text: "po" },
		);
		await expect(start()).resolves.toEqual({ id: "t1", queued: false });
	});

	it("is queued under the ID the server names", async () => {
		answers({ queued: "t2" }, 202);
		await expect(start()).resolves.toEqual({ id: "t2", queued: true });
	});

	it.each([{ queued: 7 }, {}, null])(
		"stays queued without an ID when 202 carries %j",
		async (body) => {
			answers(body, 202);
			await expect(start()).resolves.toEqual({ queued: true });
		},
	);

	it("was never sent when the bot refuses it", async () => {
		answers({ error: "A turn is already running" }, 409);
		await expect(start()).resolves.toBeNull();
	});
});

describe("a conversation socket frame", () => {
	const turn = {
		id: "t1",
		pair,
		message: "hello",
		reply: "po",
		status: "interrupted",
		interruption: "Throttled",
		startedAt: "2026-11-29T00:00:00.000Z",
	};
	const queued = { id: "t2", message: "again", queuedAt: "2026-11-29T00:00:01.000Z" };

	it.each([
		{ type: "sync", turns: [turn], unfinished: "t1", queue: [queued] },
		{ type: "turn", turn, key: "k1" },
		{ type: "delta", turnId: "t1", at: 2, text: "ng" },
		{ type: "queued", queued },
	])("is read as the bot sent it: %j", (frame) => {
		expect(readFrame(JSON.stringify(frame))).toEqual(frame);
	});

	it.each([
		JSON.stringify({ type: "site-request", host: "example.com" }),
		JSON.stringify({ type: "delta", turnId: "t1", text: "ng" }),
		JSON.stringify({ type: "turn", turn: { ...turn, status: "exploded" } }),
		JSON.stringify({ type: "sync", turns: [], queue: [] }),
		"{",
		new ArrayBuffer(2),
	])("is skipped when this page can't read it: %s", (data) => {
		expect(readFrame(data)).toBeNull();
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
