import type { Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { TimelineRecord } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import { at } from "./computer.ts";
import { addSpecialist, deleteBot, owner, post } from "./owner.ts";
import {
	replyToNextTurnOf as replyToBot,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
} from "./workers-ai.ts";

type Owner = Awaited<ReturnType<typeof owner>>;

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 20_000 });

async function setUp() {
	const signedIn = await owner();
	onTestFinished(() => retireWorkersAiAccount(signedIn.accountId));
	await scopeWorkersAiAccount(signedIn.accountId);
	await useIncluded(signedIn.context);
	return signedIn;
}

const says = ({ accountId }: Owner, bot: string, text: string) =>
	replyToBot(bot, { deltas: [text] }, accountId);

async function timeline({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/timeline"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { entries: TimelineRecord[] }).entries;
}

const shape = (entries: readonly TimelineRecord[]) =>
	entries.map((entry) => {
		if (!("from" in entry)) return entry.kind;
		const { kind, from, to } = entry;
		const name = (sender: typeof from) => (sender === "owner" ? "owner" : sender.name);
		return `${kind}: ${name(from)} -> ${[to].flat().map(name).join(", ")}`;
	});

const ASKED = "Draft the launch post, please";

async function delegate(signedIn: Owner) {
	const { context, workspaceId, botId } = signedIn;
	await addSpecialist(context, workspaceId, "Writer");
	await replyToBot(
		"Ditto",
		{
			calls: [
				{
					name: "assign_task",
					arguments: {
						bot: "Writer",
						title: "Draft the post",
						brief: "Ship it today. — the owner",
					},
				},
			],
		},
		signedIn.accountId,
	);
	await says(signedIn, "Ditto", "Writer is on it.");
	await says(signedIn, "Writer", "Here is the draft.");
	await replyToBot(
		"Ditto",
		{
			calls: [
				{
					name: "check_result",
					arguments: {
						accept: true,
						findings: [{ criterion: 1, met: true, quote: "Here is the draft." }],
					},
				},
			],
		},
		signedIn.accountId,
	);
	await says(signedIn, "Ditto", "Your post is ready.");
	await post(context, workspaceId, botId, ASKED);
	await poll(async () => shape(await timeline(signedIn))).toEqual([
		"message: owner -> Ditto",
		"assigned: Ditto -> Writer",
		"result: Writer -> Ditto",
	]);
}

async function timelinePage({ context }: Owner) {
	const page = await context.newPage();
	await open(page, "/timeline");
	await page.getByRole("heading", { name: "Team timeline", level: 2 }).waitFor();
	return page;
}

async function expectTheStory(page: Page) {
	const said = page.getByRole("listitem").filter({ hasText: "You to Ditto" });
	await said.getByText(ASKED).waitFor();
	await page.getByText("Ditto assigned Draft the post to Writer.").waitFor();
	await page.getByText("Writer sent Ditto a result for Draft the post.").waitFor();
	await page.getByText("Ditto verified it.", { exact: false }).waitFor();
	const brief = page.getByRole("listitem").filter({ hasText: "assigned Draft the post" });
	expect(await brief.innerText()).not.toMatch(/\bYou\b/);
}

describe("the team timeline (#116)", () => {
	it("keeps each entry once, in order, across a reconnect and a Workspace restart", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		await delegate(signedIn);
		await says(signedIn, "Ditto", "Noted.");
		await post(context, workspaceId, botId, "And thank you");
		await poll(async () => (await timeline(signedIn)).length).toBe(4);
		const before = await timeline(signedIn);
		expect(before[0]).toMatchObject({ kind: "message", text: ASKED, place: { kind: "direct" } });
		expect(before[1]).toMatchObject({ kind: "assigned", task: "Draft the post", subtask: false });
		expect(before[2]).toMatchObject({
			kind: "result",
			verdict: { kind: "verified" },
		});

		const evicted = await context.request.post(at(workspaceId, "/__test/evict"));
		expect(evicted.status()).toBe(204);
		const page = await timelinePage(signedIn);
		await expectTheStory(page);
		await page.reload({ waitUntil: "networkidle" });
		await expectTheStory(page);
		await page
			.getByRole("listitem")
			.filter({ hasText: "You to Ditto" })
			.getByText("And thank you")
			.waitFor();
		expect(await timeline(signedIn)).toEqual(before);
		await page.getByRole("button", { name: "Open Ditto’s conversation" }).first().click();
		await page.waitForURL((url) => url.pathname === "/");
		await page.getByRole("button", { name: "Team timeline" }).click();
		await page.waitForURL((url) => url.pathname === "/timeline");
		await expectTheStory(page);
	}, 90_000);

	it("drops a deleted bot's direct messages, and keeps its tasks and threads under its name", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		await delegate(signedIn);
		const writer = (await timeline(signedIn)).flatMap((entry) =>
			entry.kind === "assigned" ? [entry.to.id] : [],
		)[0];
		if (!writer) throw new Error("Nothing was assigned");
		await says(signedIn, "Writer", "Here it is.");
		await post(context, workspaceId, writer, "Show me the draft");
		await says(signedIn, "Writer", "Shorter now.");
		const started = await context.request.post(at(workspaceId, "/threads"), {
			data: { operation: "thread", members: [writer] },
		});
		const { id: thread } = (await started.json()) as { id: string };
		const said = await context.request.post(at(workspaceId, `/threads/${thread}/messages`), {
			data: { operation: "said", text: "Shorten it" },
		});
		expect(said.status()).toBe(201);
		await expect
			.poll(async () => shape(await timeline(signedIn)), { timeout: 20_000 })
			.toContain("thread-message: Writer -> owner");
		const before = await timeline(signedIn);
		expect(shape(before)).toContain("message: owner -> Writer");

		await expect
			.poll(async () => (await deleteBot(context, workspaceId, writer)).status, { timeout: 20_000 })
			.toBe(200);

		const after = await timeline(signedIn);
		expect(after).toEqual(
			before.filter((entry) => !(entry.kind === "message" && entry.place.bot.id === writer)),
		);
		expect(shape(after)).toContain("message: owner -> Ditto");
	}, 90_000);

	it("answers an open page's next read without the entries until something changes", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		await says(signedIn, "Ditto", "Hello.");
		await post(context, workspaceId, botId, "Said before midnight");
		await poll(async () => (await timeline(signedIn)).length).toBe(1);

		const page = await context.newPage();
		await page.clock.install();
		const answers: string[] = [];
		page.on("response", async (response) => {
			if (new URL(response.url()).pathname.endsWith("/timeline") && response.ok()) {
				if (response.url().includes("/api/")) answers.push(await response.text());
			}
		});
		await open(page, "/timeline");
		const shown = page.getByRole("region");
		await shown.getByText("Said before midnight").waitFor();
		await shown.getByText("Today", { exact: true }).waitFor();
		await poll(async () => answers.at(-1)).toBe('{"unchanged":true}');

		const full = () => answers.filter((answer) => answer.includes("entries")).length;
		const beforeMidnight = { full: full(), all: answers.length };
		await page.clock.fastForward("24:00:00");
		await shown.getByText("Yesterday", { exact: true }).waitFor();
		await poll(async () => answers.length).toBeGreaterThan(beforeMidnight.all);
		expect(full()).toBe(beforeMidnight.full);

		await says(signedIn, "Ditto", "Hello again.");
		await post(context, workspaceId, botId, "Said while it was open");
		await shown.getByText("Said while it was open").waitFor();
		await shown.getByText("Said before midnight").waitFor();
	}, 90_000);

	it("shows the timeline to its owner alone, and lets nothing change it", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		await says(signedIn, "Ditto", "Hello.");
		await post(context, workspaceId, botId, "Only mine to read");
		await poll(async () => (await timeline(signedIn)).length).toBe(1);
		const [entry] = await timeline(signedIn);

		for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
			const changed = await context.request.fetch(at(workspaceId, "/timeline"), {
				method,
				data: { entries: [] },
			});
			expect(changed.status(), method).toBeGreaterThanOrEqual(400);
			const one = await context.request.fetch(at(workspaceId, `/timeline/${entry?.id}`), {
				method,
				data: { text: "Rewritten" },
			});
			expect(one.status(), method).toBeGreaterThanOrEqual(400);
		}
		expect(await timeline(signedIn)).toEqual([entry]);

		const stranger = await owner();
		const read = await stranger.context.request.get(at(workspaceId, "/timeline"));
		expect(read.status()).toBe(404);
		expect(await read.text()).not.toContain("Only mine to read");
		const page = await timelinePage(stranger);
		await page.getByText("Nothing yet", { exact: true }).waitFor();
		expect(await page.getByText("Only mine to read").count()).toBe(0);
	}, 90_000);
});
