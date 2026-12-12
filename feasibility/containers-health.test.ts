// The shared computer's lifetime at the trial Worker's fetch seam (#37).
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
	call,
	owner,
	type Platform,
	platform,
	RUN_KEY,
	socketOf,
} from "./containers-platform.fake.ts";

const W = "/w/ws-trial";
afterEach(() => {
	vi.useRealTimers();
});

describe("the instance stays up only while it is used", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	});

	/** The bot's DevTools socket through the Worker, as the owner's loopback doorway opens it. */
	async function devtools(p: Platform) {
		const response = await call(
			p.env,
			`${W}/devtools/devtools/browser/fake-browser`,
			{ headers: { upgrade: "websocket" } },
			RUN_KEY,
		);
		const socket = socketOf(response);
		let id = 0;
		return {
			get open() {
				return socket.open;
			},
			close: () => socket.close(1000),
			command(method: string) {
				const sent = ++id;
				return new Promise<unknown>((resolve) => {
					socket.addEventListener("message", ({ data }) => {
						const message = JSON.parse(String(data)) as { id: number };
						if (message.id === sent) resolve(message);
					});
					socket.send(JSON.stringify({ id: sent, method }));
				});
			},
		};
	}

	it("keeps the instance through a bot's DevTools session longer than Cloudflare's idle window", async () => {
		const p = platform();
		await owner(p.env, `${W}/start`);
		const session = await devtools(p);

		for (let minute = 0; minute < 10; minute++) {
			const answered = session.command("Target.getTargets");
			await p.elapse(60_000);
			expect(await answered).toMatchObject({ result: {} });
		}

		expect(p.running).toBe(true);
		expect(session.open).toBe(true);
	});

	it("stops an unheld instance five minutes after its last use", async () => {
		const p = platform();
		await owner(p.env, `${W}/start`);
		const session = await devtools(p);
		await session.command("Target.getTargets");
		session.close();

		await p.elapse(4 * 60_000);
		expect(p.running).toBe(true);
		await p.elapse(2 * 60_000);

		expect(p.running).toBe(false);
	});

	it("holds the instance for a task, then stops it five minutes after release", async () => {
		const p = platform();
		await owner(p.env, `${W}/start`);
		await owner(p.env, `${W}/hold/task`);

		await p.elapse(20 * 60_000);
		expect(p.running).toBe(true);

		const release = await owner(p.env, `${W}/hold/task`, "DELETE");
		expect(await release.json()).toMatchObject({ holds: [] });
		await p.elapse(4 * 60_000);
		expect(p.running).toBe(true);
		await p.elapse(2 * 60_000);
		expect(p.running).toBe(false);
	});

	it("keeps holds across Durable Object eviction", async () => {
		const p = platform();
		await owner(p.env, `${W}/start`);
		await owner(p.env, `${W}/hold/task`);
		p.evict();

		await owner(p.env, `${W}/status`, "GET");
		await p.elapse(20 * 60_000);

		expect(p.running).toBe(true);
	});

	it("neither touches nor keeps the instance when the owner polls its status", async () => {
		const p = platform();
		await owner(p.env, `${W}/start`);
		const started = (await (await owner(p.env, `${W}/status`, "GET")).json()) as {
			lastActivityAt: number;
		};
		const before = p.forwarded.length;

		for (let poll = 0; poll < 8 && p.running; poll++) {
			await owner(p.env, `${W}/status`, "GET");
			expect(p.forwarded.length).toBe(before);
			await p.elapse(30_000);
		}
		await p.elapse(2 * 60_000);

		expect(p.running).toBe(false);
		const status = await (await owner(p.env, `${W}/status`, "GET")).json();
		expect(status).toMatchObject({
			running: false,
			holds: [],
			lastActivityAt: started.lastActivityAt,
		});
	});

	it("destroys a held instance at the spending deadline", async () => {
		const p = platform();
		await owner(p.env, `${W}/start`);
		await owner(p.env, `${W}/hold/task`);

		await p.elapse(59 * 60_000);
		expect(p.destroyed).toBe(0);
		await p.elapse(2 * 60_000);

		expect(p.destroyed).toBe(1);
	});
});

describe("instance size", () => {
	it("reports the instance type on a start that reuses the running instance", async () => {
		const p = platform();
		await owner(p.env, `${W}/start`);

		const again = await owner(p.env, `${W}/start`);

		expect(await again.json()).toMatchObject({ reused: true, instanceType: "standard-1" });
	});
});
