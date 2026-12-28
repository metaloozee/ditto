import type { Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { ActionApproval, ShellJob } from "../../src/workspace-rpc.ts";
import { COMPUTER_LIFETIME_SECONDS } from "../auth/setup.ts";
import { open } from "../auth/visitor.ts";
import { at, computer, computerStatus, reachDeadline, start, stop } from "./computer.ts";
import { botPath, botStored, evictBot, holdBot, owner, post } from "./owner.ts";
import {
	expectEveryRequestCounted,
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
} from "./workers-ai.ts";

type Owner = Awaited<ReturnType<typeof owner>>;

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 15_000 });

async function setUp() {
	const signedIn = await owner();
	await useIncluded(signedIn.context);
	await computer(signedIn.context, signedIn.workspaceId, []);
	await start(signedIn.context, signedIn.workspaceId);
	return signedIn;
}

const runs = (command: string, also: { wait?: true } = {}) =>
	replyToNextWorkersAiTurn({
		deltas: ["On it."],
		calls: [{ name: "shell", arguments: { command, ...also }, id: "call_shell" }],
	});

const reviews = (answer: string) => replyToNextWorkersAiTurn({ deltas: [answer] });

const says = (text: string) => replyToNextWorkersAiTurn({ deltas: [text] });

async function turnFor({ context, workspaceId, botId }: Owner, message: string) {
	const stored = await botStored(context, workspaceId, botId);
	return Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.find((turn) => turn.message === message);
}

async function shells({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/__test/computer/control/shells"));
	expect(response.status()).toBe(200);
	return (await response.json()) as string[];
}

async function approvals({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/approvals"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { approvals: ActionApproval[] }).approvals;
}

async function decide({ context, workspaceId }: Owner, approval: ActionApproval, decision: string) {
	const response = await context.request.post(at(workspaceId, `/approvals/${approval.id}`), {
		data: { decision, digest: approval.digest },
	});
	expect(response.status(), await response.text()).toBe(200);
}

async function requests(accountId: string) {
	return (await workersAiConversations(accountId)).map((said) =>
		said.map((each) => `${each.role}: ${each.text}`).join("\n"),
	);
}

async function pausedOn(signedIn: Owner, message: string, command: string) {
	await runs(command);
	await reviews("I'm not sure.");
	await post(signedIn.context, signedIn.workspaceId, signedIn.botId, message);
	await poll(async () => (await turnFor(signedIn, message))?.status).toBe("paused");
	const [asked] = await approvals(signedIn);
	if (!asked) throw new Error("No approval request");
	return asked;
}

describe("a bot's shell command (ADR-0015)", () => {
	it("runs a command the reviewer allows, and tells the model its output", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "List the files in your folder";
		try {
			await runs("ls -la");
			await reviews('{"verdict": "allow", "reason": "It only lists files."}');
			await says("Here they are.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");

			expect(await shells(signedIn)).toEqual(["ls -la"]);
			expect(await approvals(signedIn)).toEqual([]);
			const [turn, review, after] = await requests(accountId);
			expect(turn).toContain(message);
			expect(review).toContain(message);
			expect(review).toContain("ls -la");
			expect(after).toContain("ran: ls -la");
			expect(after).toMatch(/exit(ed)? (with )?(code )?0/);
			await expectEveryRequestCounted(context, accountId);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("keeps an approval across bot eviction and runs the reviewed command once", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Clear out the old build";
		try {
			const asked = await pausedOn(signedIn, message, "rm -rf build");
			expect(asked).toMatchObject({
				status: "pending",
				action: { kind: "shell", command: "rm -rf build" },
			});
			await evictBot(context, workspaceId, signedIn.botId);
			expect(await turnFor(signedIn, message)).toMatchObject({
				status: "paused",
				waitsForAnswers: [asked.id],
			});
			expect(await shells(signedIn)).toEqual([]);

			await runs("rm -rf build");
			await says("Cleared.");
			await decide(signedIn, asked, "approve");
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect(await shells(signedIn)).toEqual(["rm -rf build"]);
			const all = await requests(accountId);
			expect(all).toHaveLength(4);
			expect(all[2]).toContain("approved");
			expect(all[3]).toContain("ran: rm -rf build");
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("tells the model a declined command didn't run, and never runs it", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Push the fix";
		try {
			const asked = await pausedOn(signedIn, message, "git push --force");
			await says("Understood, I won't push it.");
			await decide(signedIn, asked, "decline");
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect(await shells(signedIn)).toEqual([]);
			expect((await requests(accountId)).at(-1)).toContain("declined");
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("marks the turn as having read a site its command reached through the filter", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const message = "What does the API say?";
		try {
			await runs("curl -s https://api.example.com/data");
			await reviews('{"verdict": "allow"}');
			await says("It says hello.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect((await turnFor(signedIn, message))?.read).toMatchObject({
				kind: "site",
				host: "api.example.com",
			});
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("tells the model what it and the shared browser were refused, not what another screen or command was (#130)", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Compare the three pages";
		const command =
			"curl https://own.example; agent-browser open https://tab.example; echo https://other.example https://another.example";
		try {
			await computer(context, workspaceId, [
				{ host: "own.example", kind: "subresource", screen: "shell" },
				{ host: "tab.example", kind: "navigation", screen: 0 },
				{ host: "other.example", kind: "navigation", screen: 1 },
				{ host: "another.example", kind: "subresource", screen: "shell", job: "another" },
			]);
			await runs(command);
			await reviews('{"verdict": "allow"}');
			await says("Two are blocked.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect((await requests(accountId)).at(-1)).toContain(
				"The shared computer's filter blocked own.example, tab.example. Use",
			);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("asks no reviewer about a command the owner's rule decides", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Publish the branch";
		try {
			const rule = await context.request.post(at(workspaceId, "/rules"), {
				data: { effect: "deny", kind: "shell", pattern: "git push*" },
			});
			expect(rule.status()).toBe(201);
			await runs("git push origin main");
			await says("Your rules don't let me push.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");

			const all = await requests(accountId);
			expect(all).toHaveLength(2);
			expect(all[1]).toContain("never allow");
			expect(await shells(signedIn)).toEqual([]);
		} finally {
			await stop(context, workspaceId);
		}
	});
});

async function desk({ context }: Owner) {
	const page = await context.newPage();
	await open(page, "/");
	await page.getByRole("button", { name: /^Desk, / }).click();
	await page.getByRole("heading", { name: "Desk", level: 2 }).waitFor();
	return page;
}

const card = (page: Page) =>
	page.getByLabel("Messages", { exact: true }).getByRole("region", { name: "Approval request" });

describe("a request nobody answers (#115)", () => {
	it("stays pending past 15 minutes and across a restart, on the Desk and in its conversation, and nothing runs", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		const message = "Clear out the old build";
		try {
			const asked = await pausedOn(signedIn, message, "rm -rf build");

			const passed = await context.request.post(at(workspaceId, "/__test/computer/pass-time"), {
				data: { ms: 16 * 60_000 },
			});
			expect(passed.status()).toBe(204);
			const swept = await context.request.post(
				at(workspaceId, "/__test/computer/expire-approvals"),
			);
			expect(swept.status()).toBe(204);
			await evictBot(context, workspaceId, botId);
			const evicted = await context.request.post(at(workspaceId, "/__test/evict"));
			expect(evicted.status()).toBe(204);
			await computer(context, workspaceId, []);
			await start(context, workspaceId);

			const [still] = await approvals(signedIn);
			expect(still).toMatchObject({ id: asked.id, status: "pending" });
			expect(still?.expiresAt).toBeUndefined();
			expect(await turnFor(signedIn, message)).toMatchObject({
				status: "paused",
				waitsForAnswers: [asked.id],
			});
			const again = await context.request.post(at(workspaceId, "/__test/computer/action"), {
				data: { bot: botId, task: asked.task, action: asked.action, verdict: "allow" },
			});
			expect(await again.json()).toMatchObject({
				refused: "awaiting-approval",
				approval: { id: asked.id },
			});

			const page = await desk(signedIn);
			await expect
				.poll(() => page.getByRole("button", { name: /^Desk, / }).getAttribute("aria-label"))
				.toBe("Desk, 1 request waiting");
			const entry = page.getByRole("listitem", { name: `Ditto, for “${message}”` });
			await expect.poll(() => entry.getByText("Waiting 16 min").isVisible()).toBe(true);
			await page.getByRole("button", { name: "Open Ditto’s conversation" }).first().click();
			await expect.poll(() => card(page).getByText("rm -rf build").isVisible()).toBe(true);
			expect(await card(page).getByRole("button", { name: "Allow once" }).count()).toBe(1);

			expect(await shells(signedIn)).toEqual([]);
			const sent = await context.request.get(
				at(workspaceId, "/__test/computer/stored?prefix=dispatch:"),
			);
			expect(await sent.json()).toEqual({});
		} finally {
			await stop(context, workspaceId);
		}
	});
});

describe("a shell command whose answer is lost (#103)", () => {
	const allow = '{"verdict": "allow"}';

	it("asks the owner in the conversation when nobody can tell, and refuses a retry they don't want", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Send the form";
		const send = "curl -X POST https://forms.example/quote";
		try {
			await computer(context, workspaceId, [], undefined, "unrecorded");
			await runs(send);
			await reviews(allow);
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("paused");

			await runs(send);
			await says("It may have been sent. I left it at that.");
			const page = await context.newPage();
			await open(page, "/");
			const lost = page
				.getByLabel("Messages", { exact: true })
				.getByRole("region", { name: "Uncertain action" });
			await lost.getByRole("button", { name: "Don’t try again" }).click();
			await poll(() => lost.getByText(/^It wasn’t tried again\./).isVisible()).toBe(true);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect((await requests(accountId)).at(-1)).toContain("nobody can tell whether it ran");
			expect(await shells(signedIn)).toEqual([send]);
			expect(await approvals(signedIn)).toEqual([]);
		} finally {
			await stop(context, workspaceId);
		}
	});
});

describe("a command its turn waits for (#192)", () => {
	const BUILD = "pnpm build";

	async function jobs({ context, workspaceId }: Owner) {
		const response = await context.request.get(at(workspaceId, "/__test/computer/control/jobs"));
		expect(response.status()).toBe(200);
		return (await response.json()) as ShellJob[];
	}

	async function waitingOnBuild(signedIn: Owner, message: string) {
		const { context, workspaceId, botId } = signedIn;
		await computer(context, workspaceId, [], undefined, undefined, true);
		await replyToNextWorkersAiTurn({
			deltas: ["Building."],
			calls: [{ name: "shell", arguments: { command: BUILD, timeout: 1_500, wait: true } }],
		});
		await reviews('{"verdict": "allow"}');
		await post(context, workspaceId, botId, message);
		await poll(async () => (await turnFor(signedIn, message))?.status).toBe("paused");
		const [job] = await jobs(signedIn);
		if (!job) throw new Error("The build never started");
		return job.job;
	}

	it("answers other messages meanwhile, and starts the turn again once, with no model call while it waits", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId, accountId } = signedIn;
		const message = "Build the site";
		const control = (path: string) => at(workspaceId, `/__test/computer/control${path}`);
		try {
			const job = await waitingOnBuild(signedIn, message);
			expect(await (await context.request.get(control("/timeouts"))).json()).toEqual([1_500]);
			await evictBot(context, workspaceId, botId);
			await says("Noon.");
			await post(context, workspaceId, botId, "What time is it?");
			await poll(async () => (await turnFor(signedIn, "What time is it?"))?.reply).toBe("Noon.");
			expect((await turnFor(signedIn, message))?.status).toBe("paused");
			expect(await requests(accountId)).toHaveLength(3);

			await replyToNextWorkersAiTurn({ calls: [{ name: "shell", arguments: { job } }] });
			await says("It built.");
			await context.request.put(at(workspaceId, "/__test/tell-fails"), { data: { count: 1 } });
			await context.request.put(at(workspaceId, "/__test/lose-acks"), {
				data: { of: ["command"] },
			});
			expect((await context.request.post(control(`/jobs/${job}/end`))).status()).toBe(200);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			await poll(async () =>
				(await context.request.get(at(workspaceId, "/__test/lose-acks"))).json(),
			).toEqual({ of: [] });

			expect((await turnFor(signedIn, message))?.reply).toContain("It built.");
			const all = await requests(accountId);
			expect(all).toHaveLength(5);
			expect(all[3]).toMatch(/pnpm build[\s\S]*exited with code 0/);
			expect(all[4]).toContain("ran: pnpm build");
			expect(await shells(signedIn)).toEqual([BUILD]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("tells the bot the outcome is unknown when the computer is lost, and never runs it again", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Build the site";
		await waitingOnBuild(signedIn, message);
		await says("I can't tell whether it built.");
		await stop(context, workspaceId);
		await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
		expect((await requests(accountId)).at(-1)).toContain("its outcome is unknown");
		await start(context, workspaceId);
		expect(await shells(signedIn)).toEqual([BUILD]);
		await stop(context, workspaceId);
	});

	it("shows the bot at work while it waits, and Stop stops the command", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const message = "Build the site";
		try {
			await waitingOnBuild(signedIn, message);
			const page = await context.newPage();
			await open(page, "/");
			const status = page
				.getByLabel("Messages", { exact: true })
				.getByRole("status")
				.filter({ hasText: "Using the computer" });
			await poll(() => status.isVisible()).toBe(true);
			await page.getByRole("button", { name: "Stop", exact: true }).click();
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("stopped");
			await poll(async () => (await jobs(signedIn)).map(({ state }) => state)).toEqual(["killed"]);
			await poll(() => status.isVisible()).toBe(false);
		} finally {
			await stop(context, workspaceId);
		}
	});

	const deadlineOf = async ({ context, workspaceId }: Owner) => {
		const status = await computerStatus(context, workspaceId);
		return status.computer === "running" ? Date.parse(status.deadline ?? "") : null;
	};

	it("stays stopped, and so does its command, when the bot restarts before Stop was carried out", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		const message = "Build the site";
		try {
			await computer(context, workspaceId, [], undefined, undefined, true);
			const finish = await holdBot(context, workspaceId, botId, "finish");
			await runs(BUILD, { wait: true });
			await reviews('{"verdict": "allow"}');
			const cutOff = post(context, workspaceId, botId, message).catch(() => {});
			await finish.reached();
			const turn = await turnFor(signedIn, message);
			expect(turn).toMatchObject({ status: "running", waitsForCommands: [expect.any(String)] });
			const stopped = await context.request.post(`${botPath(workspaceId, botId)}/stop`, {
				data: { turn: turn?.id },
			});
			expect(stopped.status()).toBe(200);
			await evictBot(context, workspaceId, botId);
			await cutOff;
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("stopped");
			await poll(async () => (await jobs(signedIn)).map(({ state }) => state)).toEqual(["killed"]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("keeps the computer up past its deadline, and never past the hard limit (#208)", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Build the site";
		try {
			await waitingOnBuild(signedIn, message);
			const first = await deadlineOf(signedIn);
			await reachDeadline(context, workspaceId);
			expect(await deadlineOf(signedIn)).toBeGreaterThan(first ?? Infinity);
			expect((await jobs(signedIn)).map(({ state }) => state)).toEqual(["running"]);
			expect((await turnFor(signedIn, message))?.status).toBe("paused");

			await says("I can't tell whether it built.");
			await reachDeadline(context, workspaceId);
			expect(await deadlineOf(signedIn)).toBeNull();
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect((await requests(accountId)).at(-1)).toContain("its outcome is unknown");
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("stops at once when the owner switches the computer off, and the next start has a normal lifetime (#208)", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		try {
			await waitingOnBuild(signedIn, "Build the site");
			await reachDeadline(context, workspaceId);
			await says("I can't tell whether it built.");
			await stop(context, workspaceId);
			expect(await deadlineOf(signedIn)).toBeNull();

			const before = Date.now();
			await start(context, workspaceId);
			const deadline = await deadlineOf(signedIn);
			expect(deadline).toBeGreaterThan(before);
			expect(deadline).toBeLessThanOrEqual(Date.now() + COMPUTER_LIFETIME_SECONDS * 1000);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("doesn't keep the computer up for a development server no turn waits on (#208)", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		try {
			await computer(context, workspaceId, [], undefined, undefined, true);
			const ran = await context.request.post(at(workspaceId, "/__test/computer/action"), {
				data: {
					bot: botId,
					task: "t1",
					action: { kind: "shell", command: "pnpm dev" },
					verdict: "allow",
				},
			});
			expect(ran.status(), await ran.text()).toBe(200);
			expect((await jobs(signedIn)).map(({ state }) => state)).toEqual(["running"]);
			await reachDeadline(context, workspaceId);
			expect(await deadlineOf(signedIn)).toBeNull();
		} finally {
			await stop(context, workspaceId);
		}
	});
});
