import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { readFrame } from "../src/lib/conversation-socket.ts";
import { sendSignUpCode } from "../src/lib/email-code-client.ts";
import { readThread } from "../src/lib/threads.ts";
import { readTimeline } from "../src/lib/timeline.ts";
import { resumeTurn, startTurn } from "../src/lib/turn.ts";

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

describe("an email code request", () => {
	it("keeps what it can read of a refusal", async () => {
		answers({ code: "TOO_MANY_ATTEMPTS", attemptsLeft: "none" }, 429);
		await expect(sendSignUpCode("ada@example.com")).resolves.toEqual({
			ok: false,
			error: { code: "TOO_MANY_ATTEMPTS", attemptsLeft: undefined, retryAfter: undefined },
		});
	});
});

it("sends the timeline revision it has, and takes 'unchanged' for an answer", async () => {
	const asked = vi.fn(async (_url: string) => Response.json({ unchanged: true }));
	vi.stubGlobal("fetch", asked);
	await expect(readTimeline("w1", "seq:3")).resolves.toEqual({ unchanged: true });
	await readTimeline("w1");
	expect(asked.mock.calls.map(([url]) => url)).toEqual([
		"/api/workspaces/w1/timeline?revision=seq%3A3",
		"/api/workspaces/w1/timeline",
	]);
});

it("asks for a thread's entries after the last one it has, and takes an answer that holds only those", async () => {
	const record = { id: "t1", members: [], createdAt: "2026-12-25T09:00:00.000Z" };
	const answer = { ...record, after: 3, newEntries: [] };
	const asked = vi.fn(async (_url: string) => Response.json(answer));
	vi.stubGlobal("fetch", asked);
	await expect(readThread("w1", "t1", 3)).resolves.toEqual(answer);
	await readThread("w1", "t1");
	expect(asked.mock.calls.map(([url]) => url)).toEqual([
		"/api/workspaces/w1/threads/t1?after=3",
		"/api/workspaces/w1/threads/t1",
	]);
});
