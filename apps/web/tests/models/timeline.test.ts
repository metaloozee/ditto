// The team timeline (#116): the workspace's ordered record of who said what to whom, from the
// owner's direct messages and the tasks bots hand each other. Owner-only and read-only.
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

/** The timeline as the owner's client reads it. */
async function timeline({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/timeline"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { entries: TimelineRecord[] }).entries;
}

/** Each entry as "kind: from -> to". */
const shape = (entries: readonly TimelineRecord[]) =>
	entries.map((entry) => {
		if (!("from" in entry)) return entry.kind;
		const { kind, from, to } = entry;
		const name = (sender: typeof from) => (sender === "owner" ? "owner" : sender.name);
		return `${kind}: ${name(from)} -> ${[to].flat().map(name).join(", ")}`;
	});

const ASKED = "Draft the launch post, please";

/** The owner asks Ditto, Ditto assigns Writer, Writer proposes a result and Ditto verifies it. */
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
	// The brief is Ditto's word, never the owner's.
	const brief = page.getByRole("listitem").filter({ hasText: "assigned Draft the post" });
	expect(await brief.innerText()).not.toMatch(/\bYou\b/);
}

describe("the team timeline (#116)", () => {
	it("records a direct message, an assignment and its result in order, with who sent each to whom", async () => {
		const signedIn = await setUp();
		await delegate(signedIn);
		const entries = await timeline(signedIn);
		expect(entries[0]).toMatchObject({ kind: "message", text: ASKED, place: { kind: "direct" } });
		expect(entries[1]).toMatchObject({ kind: "assigned", task: "Draft the post", subtask: false });
		await poll(async () => (await timeline(signedIn))[2]).toMatchObject({
			kind: "result",
			verdict: { kind: "verified" },
		});

		const page = await timelinePage(signedIn);
		await expectTheStory(page);
		// The sidebar row is where the owner came from, and the message's pill opens its place.
		await page.getByRole("button", { name: "Open Ditto’s conversation" }).click();
		await page.waitForURL((url) => url.pathname === "/");
		await page.getByRole("button", { name: "Team timeline" }).click();
		await page.waitForURL((url) => url.pathname === "/timeline");
		await expectTheStory(page);
	}, 90_000);

	it("keeps each entry once, in order, across a reconnect and a Workspace restart", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		await delegate(signedIn);
		await says(signedIn, "Ditto", "Noted.");
		await post(context, workspaceId, botId, "And thank you");
		await poll(async () => (await timeline(signedIn)).length).toBe(4);
		const before = await timeline(signedIn);

		const evicted = await context.request.post(at(workspaceId, "/__test/evict"));
		expect(evicted.status()).toBe(204);
		const page = await timelinePage(signedIn);
		await expectTheStory(page);
		await page.reload({ waitUntil: "networkidle" });
		await expectTheStory(page);
		await page.getByText("And thank you").waitFor();
		expect(await timeline(signedIn)).toEqual(before);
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

	it("shows the timeline to its owner alone, and lets nothing change it", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		await says(signedIn, "Ditto", "Hello.");
		await post(context, workspaceId, botId, "Only mine to read");
		await poll(async () => (await timeline(signedIn)).length).toBe(1);
		const [entry] = await timeline(signedIn);

		// Through the timeline, nothing edits or deletes an entry.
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

		// Another account reads nothing of it, and sees its own empty timeline.
		const stranger = await owner();
		const read = await stranger.context.request.get(at(workspaceId, "/timeline"));
		expect(read.status()).toBe(404);
		expect(await read.text()).not.toContain("Only mine to read");
		const page = await timelinePage(stranger);
		await page.getByText("Nothing yet.", { exact: false }).waitFor();
		expect(await page.getByText("Only mine to read").count()).toBe(0);
	}, 90_000);
});
