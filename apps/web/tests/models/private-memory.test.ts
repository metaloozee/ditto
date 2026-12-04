// A bot's private memory: what it saves in a requested turn, what the owner sees and changes in
// it, and what the model is sent from the next turn on. Saving is a tool call, so these turns run
// on the included model, scripted through fake Workers AI.
import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Fact, FactChange, History } from "../../src/bot-rpc.ts";
import { open } from "../auth/visitor.ts";
import { addSpecialist, botPath, evictBot, messages, owner, post, streamedReply } from "./owner.ts";
import { replyToNextWorkersAiTurn, useIncluded, workersAiConversations } from "./workers-ai.ts";

const UNDER_150 = "The owner wants updates under 150 words.";
const UNDER_100 = "The owner wants updates under 100 words.";

/** The turn ID a turn's SSE stream started with. */
const turnIdOf = (body: string) => /"turnId":"([^"]+)"/.exec(body)?.[1];

/** What the bot remembers, as the owner reads it. */
async function memory(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/memory`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { facts: Fact[] }).facts;
}

/** The owner's change to the bot's memory, as the sheet sends it: the status and the answer. */
async function change(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	how: { edit: string; fact: string } | { restore: number; fact: string } | { forget: string },
) {
	const path = `${botPath(workspaceId, botId)}/memory`;
	const response =
		"edit" in how
			? await context.request.put(`${path}/${how.fact}`, { data: { text: how.edit } })
			: "restore" in how
				? await context.request.post(`${path}/${how.fact}/restore`, {
						data: { version: how.restore },
					})
				: await context.request.delete(`${path}/${how.forget}`);
	const status = response.status();
	return {
		status,
		...((status === 200 ? await response.json() : {}) as { change?: FactChange; facts?: Fact[] }),
	};
}

/** Undoes the owner's change `id`: the status, and the facts as they are now. */
async function undo(context: BrowserContext, workspaceId: string, botId: string, id: string) {
	const response = await context.request.post(`${botPath(workspaceId, botId)}/memory/undo`, {
		data: { change: id },
	});
	const status = response.status();
	return { status, ...((status === 200 ? await response.json() : {}) as { facts?: Fact[] }) };
}

/** A turn in which the model saves `text` to the bot's memory, then answers "Noted.". */
async function tellToRemember(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	message: string,
	text: string,
) {
	await replyToNextWorkersAiTurn({ calls: [{ name: "remember", arguments: { text } }] });
	await replyToNextWorkersAiTurn({ deltas: ["Noted."] });
	const turn = await post(context, workspaceId, botId, message);
	expect(streamedReply(turn.body)).toBe("Noted.");
	return turnIdOf(turn.body) ?? "";
}

/**
 * A plain turn, and what it gave the model as the bot's memory: the newest system message
 * that speaks of it, or "" when none does.
 */
async function nextTurnMemory(
	context: BrowserContext,
	accountId: string,
	workspaceId: string,
	botId: string,
) {
	await replyToNextWorkersAiTurn({ deltas: ["Done."] });
	const turn = await post(context, workspaceId, botId, "Draft today's update.");
	expect(streamedReply(turn.body)).toBe("Done.");
	const said = (await workersAiConversations(accountId)).at(-1) ?? [];
	return {
		said,
		memory:
			said.filter((each) => each.role === "system" && each.text.includes("memory")).at(-1)?.text ??
			"",
	};
}

/** A signed-in owner on the included model, with Writer and Researcher on the team. */
async function team() {
	const signedIn = await owner();
	await useIncluded(signedIn.context);
	const writer = await addSpecialist(signedIn.context, signedIn.workspaceId, "Writer");
	const researcher = await addSpecialist(signedIn.context, signedIn.workspaceId, "Researcher");
	return { ...signedIn, writer, researcher };
}

describe("a bot's private memory", () => {
	// Nothing runs between the owner's turns: idle consolidation is off unless the owner opts in.
	it("keeps what the model saved in the owner's turn, with that turn as its source", async () => {
		const { context, workspaceId, writer } = await team();

		const turnId = await tellToRemember(
			context,
			workspaceId,
			writer,
			"Keep my updates under 150 words, please.",
			UNDER_150,
		);

		// The owner comes back later: the fact is still there, from that message.
		await evictBot(context, workspaceId, writer);
		expect(await memory(context, workspaceId, writer)).toEqual([
			{
				id: expect.any(String),
				scope: "bot",
				source: { kind: "message", turnId, at: expect.any(String) },
				unverified: false,
				forgotten: false,
				versions: [{ text: UNDER_150, how: "saved", at: expect.any(String) }],
			},
		]);
	});

	it("gives the model the owner's edit from the next turn, and the prior value after Undo", async () => {
		const { context, accountId, workspaceId, writer } = await team();
		await tellToRemember(
			context,
			workspaceId,
			writer,
			"Keep my updates under 150 words, please.",
			UNDER_150,
		);
		expect((await nextTurnMemory(context, accountId, workspaceId, writer)).memory).toContain(
			UNDER_150,
		);
		const [fact] = await memory(context, workspaceId, writer);

		const edited = await change(context, workspaceId, writer, {
			fact: fact?.id ?? "",
			edit: UNDER_100,
		});
		expect(edited.status).toBe(200);
		expect(edited.change).toEqual({ id: expect.any(String), factId: fact?.id, kind: "edited" });
		const afterEdit = (await nextTurnMemory(context, accountId, workspaceId, writer)).memory;
		expect(afterEdit).toContain(UNDER_100);
		expect(afterEdit).not.toContain(UNDER_150);

		const undone = await undo(context, workspaceId, writer, edited.change?.id ?? "");
		expect(undone.status).toBe(200);
		expect(undone.facts?.[0]?.versions.map((each) => each.text)).toEqual([UNDER_150]);
		const afterUndo = (await nextTurnMemory(context, accountId, workspaceId, writer)).memory;
		expect(afterUndo).toContain(UNDER_150);
		expect(afterUndo).not.toContain(UNDER_100);

		// The conversation the fact came from is untouched.
		const response = await context.request.get(`${botPath(workspaceId, writer)}/history`);
		const history = (await response.json()) as History;
		expect(history.turns[0]).toMatchObject({
			message: "Keep my updates under 150 words, please.",
			reply: "Noted.",
		});
	});

	it("keeps every version, brings an old one back, and forgets until undone", async () => {
		const { context, accountId, workspaceId, writer } = await team();
		await tellToRemember(context, workspaceId, writer, "Short updates, please.", UNDER_150);
		const [fact] = await memory(context, workspaceId, writer);
		const id = fact?.id ?? "";

		await change(context, workspaceId, writer, { fact: id, edit: UNDER_100 });
		await change(context, workspaceId, writer, {
			fact: id,
			edit: "Updates: five bullets at most.",
		});
		const restored = await change(context, workspaceId, writer, { fact: id, restore: 0 });
		expect(restored.change?.kind).toBe("restored");
		expect(restored.facts?.[0]?.versions.map((each) => [each.how, each.text] as const)).toEqual([
			["saved", UNDER_150],
			["edited", UNDER_100],
			["edited", "Updates: five bullets at most."],
			["restored", UNDER_150],
		]);
		expect((await nextTurnMemory(context, accountId, workspaceId, writer)).memory).not.toContain(
			"five bullets",
		);

		// No such version, no such fact.
		expect((await change(context, workspaceId, writer, { fact: id, restore: 9 })).status).toBe(404);
		expect((await change(context, workspaceId, writer, { forget: "no-such-fact" })).status).toBe(
			404,
		);

		const forgotten = await change(context, workspaceId, writer, { forget: id });
		expect(forgotten.change?.kind).toBe("forgotten");
		expect(forgotten.facts?.[0]?.forgotten).toBe(true);
		expect((await nextTurnMemory(context, accountId, workspaceId, writer)).memory).not.toContain(
			UNDER_150,
		);
		// Only the latest change can be undone.
		expect((await undo(context, workspaceId, writer, restored.change?.id ?? "")).status).toBe(409);
		const back = await undo(context, workspaceId, writer, forgotten.change?.id ?? "");
		expect(back.facts?.[0]?.forgotten).toBe(false);
		expect((await nextTurnMemory(context, accountId, workspaceId, writer)).memory).toContain(
			UNDER_150,
		);
		// Undone once is undone.
		expect((await undo(context, workspaceId, writer, forgotten.change?.id ?? "")).status).toBe(409);
	});

	it("holds at most 40 facts of 400 characters each", async () => {
		const { context, accountId, workspaceId, writer } = await team();
		const calls = Array.from({ length: 41 }, (_, index) => ({
			name: "remember",
			arguments: { text: `Fact number ${index + 1}.` },
		}));
		await replyToNextWorkersAiTurn({
			calls: [...calls, { name: "remember", arguments: { text: "x".repeat(401) } }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["Noted."] });
		await post(context, workspaceId, writer, "Remember all of these.");

		expect(await memory(context, workspaceId, writer)).toHaveLength(40);
		// The model is told which saves were refused, and why.
		const answers = ((await workersAiConversations(accountId)).at(-1) ?? []).filter(
			(each) => each.role === "tool",
		);
		expect(answers.filter((each) => each.text === "Saved.")).toHaveLength(40);
		expect(answers.filter((each) => each.text !== "Saved.").map((each) => each.text)).toEqual(
			expect.arrayContaining([
				expect.stringContaining("40 facts"),
				expect.stringContaining("400 characters"),
			]),
		);

		// The owner's edit has the same bound.
		const [fact] = await memory(context, workspaceId, writer);
		const tooLong = await change(context, workspaceId, writer, {
			fact: fact?.id ?? "",
			edit: "y".repeat(401),
		});
		expect(tooLong.status).toBe(400);
	});

	it("corrects every copy of a repeated fact, so the old wording reaches the model no more", async () => {
		const { context, accountId, workspaceId, writer } = await team();
		await tellToRemember(context, workspaceId, writer, "Short updates, please.", UNDER_150);
		await tellToRemember(context, workspaceId, writer, "Again: short updates.", UNDER_150);
		await replyToNextWorkersAiTurn({
			calls: [{ name: "remember", arguments: { text: UNDER_100, replaces: UNDER_150 } }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["Noted."] });
		await post(context, workspaceId, writer, "Actually, under 100 words.");

		const facts = await memory(context, workspaceId, writer);
		expect(facts.map((fact) => fact.versions.at(-1)?.text)).toEqual([UNDER_100, UNDER_100]);
		const next = (await nextTurnMemory(context, accountId, workspaceId, writer)).memory;
		expect(next).toContain(UNDER_100);
		expect(next).not.toContain(UNDER_150);
	});

	it("keeps room for a forgotten fact while Undo can bring it back", async () => {
		const { context, workspaceId, writer } = await team();
		await replyToNextWorkersAiTurn({
			calls: Array.from({ length: 40 }, (_, index) => ({
				name: "remember",
				arguments: { text: `Fact number ${index + 1}.` },
			})),
		});
		await replyToNextWorkersAiTurn({ deltas: ["Noted."] });
		await post(context, workspaceId, writer, "Remember all of these.");
		const [first] = await memory(context, workspaceId, writer);
		const forgotten = await change(context, workspaceId, writer, { forget: first?.id ?? "" });
		expect(forgotten.status).toBe(200);

		// The forgotten fact still holds its place, so the memory is full.
		await tellToRemember(context, workspaceId, writer, "One more.", "Fact number 41.");
		const after = await memory(context, workspaceId, writer);
		expect(after.some((fact) => fact.versions.at(-1)?.text === "Fact number 41.")).toBe(false);

		const back = await undo(context, workspaceId, writer, forgotten.change?.id ?? "");
		expect(back.status).toBe(200);
		expect(back.facts?.filter((fact) => !fact.forgotten)).toHaveLength(40);
	});

	it("keeps Writer's preference from Researcher and from another account", async () => {
		const { context, accountId, workspaceId, writer, researcher } = await team();
		await tellToRemember(
			context,
			workspaceId,
			writer,
			"Keep my updates under 150 words, please.",
			UNDER_150,
		);
		const [fact] = await memory(context, workspaceId, writer);

		expect(await memory(context, workspaceId, researcher)).toEqual([]);
		const { said } = await nextTurnMemory(context, accountId, workspaceId, researcher);
		expect(said.some((each) => each.text.includes("150 words"))).toBe(false);

		const other = await owner();
		const path = `${botPath(workspaceId, writer)}/memory`;
		expect((await other.context.request.get(path)).status()).toBe(404);
		expect(
			(
				await other.context.request.put(`${path}/${fact?.id}`, { data: { text: "Mine now." } })
			).status(),
		).toBe(404);
		expect((await other.context.request.delete(`${path}/${fact?.id}`)).status()).toBe(404);
		expect((await memory(context, workspaceId, writer))[0]?.versions).toHaveLength(1);
	});

	it("shows the owner what Ditto saved, and lets them edit and undo it", async () => {
		const { page, context, workspaceId, botId } = await owner();
		await useIncluded(context);
		await replyToNextWorkersAiTurn({
			calls: [{ name: "remember", arguments: { text: UNDER_150 } }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["Noted."] });

		await open(page, "/");
		await page.getByRole("textbox", { name: "Message Ditto" }).fill("Keep updates short.");
		await page.getByRole("button", { name: "Send" }).click();
		await messages(page).getByText("Saved to Ditto’s memory").waitFor();

		await messages(page).getByRole("button", { name: "View" }).click();
		const sheet = page.getByRole("dialog", { name: "Ditto’s memory" });
		await sheet.getByText(UNDER_150).waitFor();
		await sheet.getByRole("button", { name: "Memory actions" }).click();
		await page.getByRole("menuitem", { name: "Edit" }).click();
		await sheet.getByRole("textbox", { name: "What it remembers" }).fill(UNDER_100);
		await sheet.getByRole("button", { name: "Save" }).click();
		await sheet.getByText("Saved · Ditto uses this from your next message").waitFor();
		await expect
			.poll(async () => (await memory(context, workspaceId, botId))[0]?.versions.at(-1)?.text)
			.toBe(UNDER_100);

		await sheet.getByRole("button", { name: "Undo" }).click();
		await sheet.getByText(UNDER_150).waitFor();
		await expect
			.poll(async () => (await memory(context, workspaceId, botId))[0]?.versions.at(-1)?.text)
			.toBe(UNDER_150);

		// The field takes no more than a fact holds, so a long edit is never refused on Save.
		await sheet.getByRole("button", { name: "Memory actions" }).click();
		await page.getByRole("menuitem", { name: "Edit" }).click();
		const field = sheet.getByRole("textbox", { name: "What it remembers" });
		await field.fill("");
		await field.pressSequentially("x".repeat(450), { delay: 0 });
		await expect(field.inputValue()).resolves.toHaveLength(400);
		await sheet.getByRole("button", { name: "Save" }).click();
		await sheet.getByText("Saved · Ditto uses this from your next message").waitFor();
		await expect
			.poll(async () => (await memory(context, workspaceId, botId))[0]?.versions.at(-1)?.text)
			.toBe("x".repeat(400));
	});
});
