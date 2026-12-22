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
		{ type: "delta", turnId: "t1", at: 2, text: "ng" },
	])("is read as the bot sent it: %j", (frame) => {
		expect(readFrame(JSON.stringify(frame))).toEqual(frame);
	});

	it("is skipped when this page can't read it", () => {
		expect(readFrame(JSON.stringify({ type: "site-request", host: "example.com" }))).toBeNull();
	});
});

it("gives the server's reason for a refused resume", async () => {
	answers({ error: "That model can’t take this turn now" }, 409);
	await expect(resumeTurn("w1", "b1", "t1", pair)).resolves.toBe(
		"That model can’t take this turn now",
	);
});

it("reads model access as the server sent it", async () => {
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
	answers(view);
	await expect(readModelAccess()).resolves.toEqual(view);
});

describe("an email code request", () => {
	it("succeeds with the wait the server names", async () => {
		answers({ resendIn: 30 });
		await expect(sendSignUpCode("ada@example.com")).resolves.toEqual({
			ok: true,
			data: { resendIn: 30 },
		});
	});

	it("keeps what it can read of a refusal", async () => {
		answers({ code: "TOO_MANY_ATTEMPTS", attemptsLeft: "none" }, 429);
		await expect(sendSignUpCode("ada@example.com")).resolves.toEqual({
			ok: false,
			error: { code: "TOO_MANY_ATTEMPTS", attemptsLeft: undefined, retryAfter: undefined },
		});
	});
});
