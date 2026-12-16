// Group threads (#117): the owner and the bots they chose, each message attributed by the
// Workspace's record, carried to every other bot in order through the Workspace's outbox and
// recorded on the team timeline. Another bot's message is never the owner's instruction.
import type { BrowserContext, Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type {
	ActionApproval,
	GroupThreadRecord,
	ThreadEntry,
	ThreadView,
	TimelineRecord,
} from "../../src/workspace-rpc.ts";
import type { Said } from "../auth/fake-model.ts";
import { open } from "../auth/visitor.ts";
import { at, computer, start, stop } from "./computer.ts";
import { addSpecialist, owner } from "./owner.ts";
import {
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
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

/** Scripts `bot`'s next reply. An empty one says nothing in the thread. */
const says = ({ accountId }: Owner, bot: string, text: string) =>
	replyToNextTurnOf(bot, { deltas: text ? [text] : [] }, accountId);

async function startThread({ context, workspaceId }: Owner, members: string[], name?: string) {
	const response = await context.request.post(at(workspaceId, "/threads"), {
		data: { operation: crypto.randomUUID(), members, ...(name ? { name } : {}) },
	});
	expect(response.status(), await response.text()).toBe(201);
	return (await response.json()) as GroupThreadRecord;
}

async function say({ context, workspaceId }: Owner, thread: string, text: string) {
	const response = await context.request.post(at(workspaceId, `/threads/${thread}/messages`), {
		data: { operation: crypto.randomUUID(), text },
	});
	expect(response.status(), await response.text()).toBe(201);
}

async function readThread({ context, workspaceId }: Owner, thread: string) {
	const response = await context.request.get(at(workspaceId, `/threads/${thread}`));
	expect(response.status()).toBe(200);
	return (await response.json()) as ThreadView;
}

/** The thread's messages as "sender: text", in the Workspace's order. */
const said = (entries: readonly ThreadEntry[]) =>
	entries.flatMap((entry) =>
		entry.kind === "message"
			? [`${entry.from === "owner" ? "owner" : entry.from.name}: ${entry.text}`]
			: [],
	);

async function timeline({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/timeline"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { entries: TimelineRecord[] }).entries;
}

const isBot = (request: Said[], bot: string) =>
	request.some(({ role, text }) => role === "system" && text.startsWith(`You are ${bot},`));

/** The latest message each of `bot`'s model requests ended on: what its turns were given. */
async function given({ accountId }: Owner, bot: string) {
	return (await workersAiConversations(accountId))
		.filter((request) => isBot(request, bot))
		.map((request) => request.filter(({ role }) => role === "user").at(-1)?.text ?? "");
}

describe("group threads (#117)", () => {
	it("carries each message to every other bot in the thread, attributed to its real sender, and records it on the timeline", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const analyst = await addSpecialist(context, workspaceId, "Analyst");
		await says(signedIn, "Writer", "Drafting the outline now.");
		await says(signedIn, "Analyst", "Pulling last quarter's numbers.");
		// Each then reads the other's reply and has nothing to add.
		await says(signedIn, "Writer", "");
		await says(signedIn, "Analyst", "");

		const thread = await startThread(signedIn, [writer, analyst], "Launch");
		await say(signedIn, thread.id, "Plan the launch post together");

		await poll(async () => said((await readThread(signedIn, thread.id)).entries).sort()).toEqual(
			[
				"Analyst: Pulling last quarter's numbers.",
				"Writer: Drafting the outline now.",
				"owner: Plan the launch post together",
			].sort(),
		);
		const writerGot = await poll(async () => (await given(signedIn, "Writer")).length).toBe(2);
		writerGot;
		const [toWriter, fromAnalyst] = await given(signedIn, "Writer");
		expect(toWriter).toContain("The owner wrote:");
		expect(toWriter).toContain("Plan the launch post together");
		expect(fromAnalyst).toContain("Analyst wrote");
		expect(fromAnalyst).toContain("Pulling last quarter's numbers.");
		await poll(async () => (await given(signedIn, "Analyst")).length).toBe(2);
		const [, fromWriter] = await given(signedIn, "Analyst");
		expect(fromWriter).toContain("Writer wrote");
		expect(fromWriter).toContain("Drafting the outline now.");

		// The thread starts with whom the owner chose, and the owner's message comes first.
		const { entries } = await readThread(signedIn, thread.id);
		expect(entries[0]).toMatchObject({ kind: "started" });
		expect(said(entries)[0]).toBe("owner: Plan the launch post together");

		// Every message is on the team timeline, from its sender to everyone else in the thread.
		const recorded = (await timeline(signedIn)).filter((each) => each.kind === "thread-message");
		const names = (to: TimelineRecord["from"][]) =>
			to.map((each) => (each === "owner" ? "owner" : each.name)).sort();
		expect(
			recorded.map((each) =>
				each.kind === "thread-message"
					? `${each.from === "owner" ? "owner" : each.from.name} -> ${names(each.to).join(", ")}: ${each.text}`
					: "",
			),
		).toEqual(
			expect.arrayContaining([
				"owner -> Analyst, Writer: Plan the launch post together",
				"Writer -> Analyst, owner: Drafting the outline now.",
				"Analyst -> Writer, owner: Pulling last quarter's numbers.",
			]),
		);
		expect(recorded).toHaveLength(3);
	}, 90_000);
});

void ({} as { context: BrowserContext; page: Page; approval: ActionApproval });
void open;
void computer;
void start;
void stop;
void replyToNextWorkersAiTurn;
