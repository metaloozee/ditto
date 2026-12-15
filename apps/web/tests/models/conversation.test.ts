import type { BrowserContext } from "playwright";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type { History, Pending, Turn } from "../../src/bot-rpc.ts";
import type { Pair } from "../../src/lib/model-access.ts";
import type { TaskView } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import { at as workspaceAt, computer, stop } from "./computer.ts";
import {
	clearOpenCodeFault,
	openCodeAsked,
	openCodeConversations,
	replyToNextOpenCodeTurn,
} from "./opencode.ts";
import {
	addSpecialist,
	botConversation as kept,
	botPath,
	connectKey,
	evictBot,
	messages,
	owner,
	post,
	PROBE,
	send,
	streamedReply,
	writeBotStored as writeStored,
} from "./owner.ts";
import {
	forgetModelWork,
	releaseWorkersAiTurn,
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	useIncluded,
	whenWorkersAiHolds,
} from "./workers-ai.ts";

const OPENCODE: Pair = { connectionId: "opencode", model: "deepseek-v4.1-flash" };

/** A page of the bot's conversation, as the page reads it. */
async function history(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	before?: number,
) {
	const query = before === undefined ? "" : `?before=${before}`;
	const response = await context.request.get(`${botPath(workspaceId, botId)}/history${query}`);
	expect(response.status()).toBe(200);
	return (await response.json()) as History;
}

/** The unfinished turn and the queue, as the page reads them. */
async function pending(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/turns`);
	expect(response.status()).toBe(200);
	return (await response.json()) as Pending;
}

/** What a request said, leaving out the instructions. */
const exchanged = (said: { role: string; text: string }[] | undefined) =>
	(said ?? []).filter((each) => each.role === "user" || each.role === "assistant");

/** What each turn request on `key` asked, leaving out probes and the key check. */
const turnsAsked = async (key: string) =>
	(await openCodeAsked(key)).filter((asked) => asked !== PROBE);

const at = (minute: number) => `2026-11-20T10:${String(minute).padStart(2, "0")}:00.000Z`;

/** A turn as an earlier version of the Bot stored it. */
const stored = (id: string, minute: number, fields: Partial<Turn>): Turn => ({
	id,
	pair: OPENCODE,
	message: `Message ${id}`,
	reply: `Reply ${id}`,
	status: "completed",
	startedAt: at(minute),
	endedAt: at(minute + 1),
	...fields,
});

describe("a bot's lifetime conversation", () => {
	it("sends the earlier exchanges to the model with the next turn", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context);

		await replyToNextOpenCodeTurn({ deltas: ["Noted: ", "PLAT-482."] });
		const first = await post(context, workspaceId, botId, "The billing ticket is PLAT-482.");
		expect(streamedReply(first.body)).toBe("Noted: PLAT-482.");
		await replyToNextOpenCodeTurn({ deltas: ["PLAT-482 ships Monday."] });
		const second = await post(context, workspaceId, botId, "Write its status line.");
		expect(second.body).toContain('"status":"completed"');

		const sent = await openCodeConversations(key);
		expect(exchanged(sent.at(-1))).toEqual([
			{ role: "user", text: "The billing ticket is PLAT-482." },
			{ role: "assistant", text: "Noted: PLAT-482." },
			{ role: "user", text: "Write its status line." },
		]);
		const { log } = await kept(context, workspaceId, botId);
		expect(log.map(({ speaker, text }) => ({ speaker, text }))).toEqual([
			{ speaker: "owner", text: "The billing ticket is PLAT-482." },
			{ speaker: "bot", text: "Noted: PLAT-482." },
			{ speaker: "owner", text: "Write its status line." },
			{ speaker: "bot", text: "PLAT-482 ships Monday." },
		]);
	});

	it("keeps a second bot's conversation to itself", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		const researcher = await addSpecialist(context, workspaceId);

		await post(context, workspaceId, botId, "Only for Ditto: the door code is 4711.");
		await post(context, workspaceId, researcher, "Find flights to Lisbon.");
		await post(context, workspaceId, researcher, "Which one is cheapest?");

		const sent = exchanged((await openCodeConversations(key)).at(-1));
		expect(sent.map(({ text }) => text)).toEqual([
			"Find flights to Lisbon.",
			"pong",
			"Which one is cheapest?",
		]);
		const messagesOf = async (bot: string) =>
			(await history(context, workspaceId, bot)).turns.map((turn) => turn.message);
		await expect(messagesOf(botId)).resolves.toEqual(["Only for Ditto: the door code is 4711."]);
		await expect(messagesOf(researcher)).resolves.toEqual([
			"Find flights to Lisbon.",
			"Which one is cheapest?",
		]);
	});

	it("pages back through a long conversation, oldest first", async () => {
		const { context, workspaceId } = await owner();
		const botId = await addSpecialist(context, workspaceId);
		const ids = Array.from({ length: 45 }, (_, index) => `t-${index + 1}`);
		await writeStored(
			context,
			workspaceId,
			botId,
			Object.fromEntries(ids.map((id, index) => [`turn:${id}`, stored(id, index, {})])),
		);

		const newest = await history(context, workspaceId, botId);
		expect(newest.turns.map((turn) => turn.id)).toEqual(ids.slice(25));
		expect(newest.earlier).not.toBeNull();
		const middle = await history(context, workspaceId, botId, newest.earlier ?? undefined);
		expect(middle.turns.map((turn) => turn.id)).toEqual(ids.slice(5, 25));
		const oldest = await history(context, workspaceId, botId, middle.earlier ?? undefined);
		expect(oldest.turns.map((turn) => turn.id)).toEqual(ids.slice(0, 5));
		expect(oldest.earlier).toBeNull();
	});

	it("sends a stopped reply so far to the model with the next turn", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		await replyToNextOpenCodeTurn({ deltas: ["Starting the bud"], hold: true });

		const streaming = post(context, workspaceId, botId, "Now the budget.");
		await expect
			.poll(async () => (await history(context, workspaceId, botId)).turns[0]?.reply, {
				timeout: 10_000,
			})
			.toBe("Starting the bud");
		const stopped = await context.request.post(`${botPath(workspaceId, botId)}/stop`);
		expect(stopped.status()).toBe(204);
		expect((await streaming).body).toContain('"status":"stopped"');

		await replyToNextOpenCodeTurn({ deltas: ["Two weeks."] });
		const next = await post(context, workspaceId, botId, "And the timeline.");
		expect(next.body).toContain('"status":"completed"');
		expect(exchanged((await openCodeConversations(key)).at(-1))).toEqual([
			{ role: "user", text: "Now the budget." },
			{ role: "assistant", text: "Starting the bud" },
			{ role: "user", text: "And the timeline." },
		]);
	});
});

describe("a turn an eviction cuts off", () => {
	it("ends with its reply so far, which the model sees, and the owner can send again", async () => {
		const { page, context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		await replyToNextOpenCodeTurn({ deltas: ["Reading the notes now."], hold: true });

		// Its stream breaks with the eviction.
		void post(context, workspaceId, botId, "Read the notes.").catch(() => null);
		await expect
			.poll(async () => (await history(context, workspaceId, botId)).turns[0]?.reply, {
				timeout: 10_000,
			})
			.toBe("Reading the notes now.");
		await evictBot(context, workspaceId, botId);

		const [cut] = (await history(context, workspaceId, botId)).turns;
		expect(cut).toMatchObject({
			message: "Read the notes.",
			reply: "Reading the notes now.",
			status: "failed",
			endedAt: expect.any(String),
		});
		const { log } = await kept(context, workspaceId, botId);
		expect(log.map(({ id, speaker, text }) => ({ id, speaker, text }))).toEqual([
			{ id: cut?.id, speaker: "owner", text: "Read the notes." },
			{ id: `${cut?.id}:reply`, speaker: "bot", text: "Reading the notes now." },
		]);

		await open(page, "/");
		await messages(page).getByText("Reading the notes now.").waitFor();
		await replyToNextOpenCodeTurn({ deltas: ["Carrying on."] });
		await send(page, "Carry on from there.");
		await messages(page).getByText("Carrying on.").waitFor();
		expect(exchanged((await openCodeConversations(key)).at(-1))).toEqual([
			{ role: "user", text: "Read the notes." },
			{ role: "assistant", text: "Reading the notes now." },
			{ role: "user", text: "Carry on from there." },
		]);
	}, 60_000);

	it("leaves a turn it cut off while carrying on to carry on again", async () => {
		const { page, context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		await replyToNextOpenCodeTurn({ deltas: ["Half done."], limited: true });
		const interrupted = await post(context, workspaceId, botId, "Write the brief.");
		expect(interrupted.body).toContain('"status":"interrupted"');

		// The limit lifts and the turn carries on, until the eviction cuts it off.
		await replyToNextOpenCodeTurn({ deltas: [" Still going."], hold: true });
		await clearOpenCodeFault(key);
		await expect
			.poll(async () => (await history(context, workspaceId, botId)).turns[0]?.reply, {
				timeout: 20_000,
			})
			.toBe("Half done. Still going.");
		await evictBot(context, workspaceId, botId);

		const [cut] = (await history(context, workspaceId, botId)).turns;
		expect(cut).toMatchObject({ reply: "Half done. Still going.", status: "interrupted" });
		await expect(pending(context, workspaceId, botId)).resolves.toMatchObject({
			unfinished: cut?.id,
		});

		// What the owner sends next waits behind it, and it carries on first.
		await open(page, "/");
		await messages(page).getByText("Half done. Still going.").waitFor();
		await replyToNextOpenCodeTurn({ deltas: [" Done."] });
		await replyToNextOpenCodeTurn({ deltas: ["Nothing else."] });
		await send(page, "Anything else?");
		await messages(page).getByText("Nothing else.").waitFor({ timeout: 20_000 });
		const after = await history(context, workspaceId, botId);
		expect(after.turns.map(({ message, reply, status }) => ({ message, reply, status }))).toEqual([
			{ message: "Write the brief.", reply: "Half done. Still going. Done.", status: "completed" },
			{ message: "Anything else?", reply: "Nothing else.", status: "completed" },
		]);
		await expect(turnsAsked(key)).resolves.toEqual([
			"Write the brief.",
			"Write the brief.",
			"Write the brief.",
			"Anything else?",
		]);
	}, 90_000);
});

describe("a conversation stored before the bot kept one", () => {
	it("keeps every turn, reply, interruption and the queue, once, and carries on from them", async () => {
		const { context, workspaceId } = await owner();
		const key = await connectKey(context);
		const botId = await addSpecialist(context, workspaceId);
		const turns = [
			stored("t-1", 1, { message: "Draft the plan.", reply: "Here is the plan." }),
			stored("t-2", 3, {
				message: "Now the budget.",
				reply: "Starting the bud",
				status: "stopped",
			}),
			stored("t-3", 5, {
				message: "And the timeline.",
				reply: "Half done.",
				status: "interrupted",
				interruption: "Throttled",
			}),
		];
		const queue = [
			{ id: "q-1", message: "Add the risks.", queuedAt: at(7) },
			{ id: "q-2", message: "Send it to Sam.", queuedAt: at(8) },
		];
		await writeStored(context, workspaceId, botId, {
			...Object.fromEntries(turns.map((turn) => [`turn:${turn.id}`, turn])),
			unfinished: "t-3",
			queue,
		});

		// The page reads them as it always did, and the history in order.
		await expect(history(context, workspaceId, botId)).resolves.toEqual({
			turns,
			earlier: null,
		});
		await expect(pending(context, workspaceId, botId)).resolves.toEqual({
			turns: [turns[2]],
			unfinished: "t-3",
			queue,
		});
		const carried = await kept(context, workspaceId, botId);
		expect(carried.log.map(({ id, speaker, text }) => ({ id, speaker, text }))).toEqual([
			{ id: "t-1", speaker: "owner", text: "Draft the plan." },
			{ id: "t-1:reply", speaker: "bot", text: "Here is the plan." },
			{ id: "t-2", speaker: "owner", text: "Now the budget." },
			{ id: "t-2:reply", speaker: "bot", text: "Starting the bud" },
			{ id: "t-3", speaker: "owner", text: "And the timeline." },
			{ id: "q-1", speaker: "owner", text: "Add the risks." },
			{ id: "q-2", speaker: "owner", text: "Send it to Sam." },
		]);
		// The unfinished turn reaches the model when it resumes, with its reply so far.
		expect(carried.transcript).toEqual([
			{ role: "user", text: "Draft the plan." },
			{ role: "assistant", text: "Here is the plan." },
			{ role: "user", text: "Now the budget." },
			{ role: "assistant", text: "Starting the bud" },
		]);

		// Opening it again, or retrying the upgrade, writes nothing twice.
		const upgraded = await context.request.post(`${botPath(workspaceId, botId)}/__test/upgrade`);
		expect(upgraded.status()).toBe(204);
		await context.request.post(`${botPath(workspaceId, botId)}/__test/evict`);
		await expect(kept(context, workspaceId, botId)).resolves.toEqual(carried);
		await expect(history(context, workspaceId, botId)).resolves.toEqual({
			turns,
			earlier: null,
		});

		// A new message waits behind them; then the interrupted turn carries on and the queue
		// runs in order.
		for (const deltas of [[" Done."], ["Risks added."], ["Sent."], ["Nothing else."]]) {
			await replyToNextOpenCodeTurn({ deltas });
		}
		const sent = await post(context, workspaceId, botId, "Anything else?");
		expect(sent.status).toBe(202);
		await expect
			.poll(async () => (await history(context, workspaceId, botId)).turns.at(-1)?.status, {
				timeout: 20_000,
			})
			.toBe("completed");

		const after = await history(context, workspaceId, botId);
		expect(
			after.turns.map(({ id, message, reply, status }) => ({ id, message, reply, status })),
		).toEqual([
			{ id: "t-1", message: "Draft the plan.", reply: "Here is the plan.", status: "completed" },
			{ id: "t-2", message: "Now the budget.", reply: "Starting the bud", status: "stopped" },
			{ id: "t-3", message: "And the timeline.", reply: "Half done. Done.", status: "completed" },
			{ id: "q-1", message: "Add the risks.", reply: "Risks added.", status: "completed" },
			{ id: "q-2", message: "Send it to Sam.", reply: "Sent.", status: "completed" },
			{
				id: expect.any(String),
				message: "Anything else?",
				reply: "Nothing else.",
				status: "completed",
			},
		]);
		expect(after.turns[2]).toMatchObject({ pair: OPENCODE, interruption: "Throttled" });
		// From now on the model sees the carried-on reply whole.
		const { transcript } = await kept(context, workspaceId, botId);
		expect(transcript.slice(4, 6)).toEqual([
			{ role: "user", text: "And the timeline." },
			{ role: "assistant", text: "Half done. Done." },
		]);
		await expect(turnsAsked(key)).resolves.toEqual([
			"And the timeline.",
			"Add the risks.",
			"Send it to Sam.",
			"Anything else?",
		]);
		// The interrupted turn carried on from its reply so far, after the earlier exchanges.
		const [resumed] = await openCodeConversations(key).then((all) =>
			all.filter((said) => exchanged(said).at(-2)?.text === "And the timeline."),
		);
		expect(exchanged(resumed)).toEqual([
			{ role: "user", text: "Draft the plan." },
			{ role: "assistant", text: "Here is the plan." },
			{ role: "user", text: "Now the budget." },
			{ role: "assistant", text: "Starting the bud" },
			{ role: "user", text: "And the timeline." },
			{ role: "assistant", text: "Half done." },
		]);
	}, 60_000);
});

describe("a delegated task in the conversation (#99)", () => {
	// A failure leaves scripted and held replies, which the next test's bots would take: the fake
	// matches a script by its bot, not by the account.
	afterEach(forgetModelWork);

	it("shows who took it while the owner keeps talking, and what they were asked", async () => {
		const { page, context, accountId } = await owner();
		await useIncluded(context);
		const assignment = { bot: "Bubble", title: "Compare vendors", brief: "List three vendors." };
		await replyToNextTurnOf("Ditto", {
			calls: [{ name: "create_bot", arguments: { name: "Bubble" } }],
		});
		await replyToNextTurnOf("Ditto", { calls: [{ name: "assign_task", arguments: assignment }] });
		await replyToNextTurnOf("Ditto", { deltas: ["Bubble has it."] });
		await replyToNextTurnOf("Bubble", { deltas: ["Looking at vendors."], hold: true });
		await open(page, "/");

		await send(page, "Create a bot named Bubble and have it compare vendors");
		await messages(page).getByText("Bubble has it.").waitFor();
		const notice = messages(page).getByRole("article", { name: "Update from Bubble" });
		await expect.poll(() => notice.textContent()).toContain("Took on Compare vendors.");
		const pill = page.getByRole("button", { name: "Bubble is working" });
		await pill.waitFor();

		// The specialist works on; Ditto answers meanwhile, and the notice keeps its place.
		await replyToNextTurnOf("Ditto", { deltas: ["Yes, go ahead."] });
		await send(page, "Can I ask something else?");
		await messages(page).getByText("Yes, go ahead.").waitFor();
		await expect(notice.count()).resolves.toBe(1);
		const order = (await messages(page).textContent()) ?? "";
		expect(order.indexOf("Took on")).toBeLessThan(order.indexOf("Can I ask something else?"));

		// Cancelling asks first, and Keep going leaves the task as it was.
		await pill.click();
		await page.getByRole("button", { name: "Cancel task" }).click();
		await page.getByRole("button", { name: "Keep going" }).click();
		await page.getByRole("region", { name: "Task: Compare vendors" }).waitFor();
		await expect(pill.count()).resolves.toBe(1);
		await page.keyboard.press("Escape");

		// All of it is kept, and the new bot's own conversation opens on Ditto's brief.
		await page.reload();
		await notice.waitFor();
		await pill.waitFor();
		await page.getByRole("button", { name: "Bubble Specialist" }).click();
		await messages(page).getByText("Task from Ditto").waitFor();
		await messages(page).getByText("List three vendors.").waitFor();
		await messages(page).getByText("Looking at vendors.").waitFor();

		// What it found wakes Ditto: one notice that says nobody checked it, then Ditto's reply, with
		// the specialist's words left to its own conversation.
		await replyToNextTurnOf("Ditto", { deltas: ["Bubble sent a list. I haven't checked it."] });
		await releaseWorkersAiTurn(accountId);
		await page.getByRole("link", { name: "Ditto Chief of Staff" }).click();
		await messages(page).getByText("Bubble sent a list.").waitFor();
		await expect(notice.count()).resolves.toBe(2);
		await expect
			.poll(() => notice.last().textContent())
			.toContain("Sent Ditto a result for Compare vendors. Not checked yet.");
		await page.getByRole("button", { name: "Bubble sent a result, not checked yet" }).waitFor();
		const thread = (await messages(page).textContent()) ?? "";
		expect(thread.indexOf("Not checked yet.")).toBeLessThan(thread.indexOf("Bubble sent a list."));
		expect(thread).not.toContain("Looking at vendors.");
	}, 60_000);

	it("lets the owner answer a specialist's request from Ditto's conversation", async () => {
		const { page, context, workspaceId, botId, accountId } = await owner();
		await useIncluded(context);
		await addSpecialist(context, workspaceId, "Writer");
		const assignment = { bot: "Writer", title: "Tidy the notes", brief: "Remove the old build." };
		await replyToNextTurnOf("Ditto", { calls: [{ name: "assign_task", arguments: assignment }] });
		await replyToNextTurnOf("Ditto", { deltas: ["Writer has it."] });
		await replyToNextTurnOf("Writer", {
			calls: [{ name: "shell", arguments: { command: "rm -rf build" } }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["Not sure."], match: "You review one action" });
		await replyToNextTurnOf("Writer", { deltas: ["I left it alone."], hold: true });
		await open(page, "/");
		await post(context, workspaceId, botId, "Tidy up");

		const card = page.getByRole("region", { name: "Approval request" });
		await card.getByText("rm -rf build").waitFor();
		await page.getByRole("button", { name: "Writer needs your OK" }).waitFor();
		await card.getByRole("button", { name: "Deny" }).click();
		await expect.poll(() => card.textContent()).toContain("Denied");
		await page.getByRole("button", { name: "Writer is working" }).waitFor();

		// The same decision stands in Writer's own conversation, which carried on.
		await page.getByRole("button", { name: "Writer Specialist" }).click();
		await messages(page).getByText("I left it alone.").waitFor();
		await expect.poll(() => card.textContent()).toContain("Denied");

		await replyToNextTurnOf("Ditto", { deltas: ["The build is still there."] });
		await releaseWorkersAiTurn(accountId);
		await page.getByRole("link", { name: "Ditto Chief of Staff" }).click();
		await messages(page).getByText("The build is still there.").waitFor();
	}, 60_000);

	it("asks about an action nobody could confirm, and tries once more when told to", async () => {
		const { page, context, workspaceId, botId } = await owner();
		await useIncluded(context);
		await addSpecialist(context, workspaceId, "Writer");
		await computer(context, workspaceId, [], undefined, "unrecorded");
		const command = "curl -X POST https://forms.example/quote";
		const runs = () =>
			replyToNextTurnOf("Writer", { calls: [{ name: "shell", arguments: { command } }] });
		const assignment = { bot: "Writer", title: "Request a quote", brief: "Ask Acme." };
		await replyToNextTurnOf("Ditto", { calls: [{ name: "assign_task", arguments: assignment }] });
		await replyToNextTurnOf("Ditto", { deltas: ["Writer has it."] });
		await runs();
		await replyToNextWorkersAiTurn({
			deltas: ['{"verdict": "allow"}'],
			match: "You review one action",
		});
		await open(page, "/");
		await post(context, workspaceId, botId, "Get a quote");

		await page.getByRole("button", { name: "Writer needs your answer" }).waitFor();
		const notice = messages(page)
			.getByRole("article", { name: "Update from Writer" })
			.filter({ hasText: "Needs your answer on Request a quote." });
		// It survives a reload, and the notice opens the question.
		await page.reload();
		await notice.getByRole("button", { name: "Answer" }).click();
		const asked = page.getByRole("group", { name: "Uncertain action" });
		await asked.getByText(command, { exact: true }).waitFor();
		await runs();
		await replyToNextTurnOf("Writer", { deltas: ["Asked again."], hold: true });
		await asked.getByRole("button", { name: "Try once more" }).click();
		await asked.getByText("You allowed one more try.").waitFor();
		// The answer is kept before Writer hears it: the runner gets the command a second time.
		const shells = async () => {
			const sent = await context.request.get(
				workspaceAt(workspaceId, "/__test/computer/control/shells"),
			);
			return ((await sent.json()) as string[]).filter((each) => each === command).length;
		};
		await expect.poll(shells, { timeout: 15_000 }).toBe(2);
		await messages(page).getByText("Is trying once more on").waitFor();
		await expect.poll(() => notice.getByRole("button", { name: "Answer" }).count()).toBe(0);
		await stop(context, workspaceId);
	}, 60_000);

	it("cancels a task from its pill, and says what happened and what couldn't be confirmed", async () => {
		const { page, context, workspaceId, botId, accountId } = await owner();
		await useIncluded(context);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		await computer(context, workspaceId, []);
		for (const pattern of ["git push*", "curl*"]) {
			const added = await context.request.post(`/api/workspaces/${workspaceId}/rules`, {
				data: { effect: "allow", kind: "shell", pattern },
			});
			expect(added.status()).toBe(201);
		}
		const runs = (command: string) => ({ name: "shell", arguments: { command } });
		const assignment = { bot: "Writer", title: "Publish the site", brief: "Push it." };
		await replyToNextTurnOf("Ditto", { calls: [{ name: "assign_task", arguments: assignment }] });
		await replyToNextTurnOf("Ditto", { deltas: ["Writer has it."] });
		await replyToNextTurnOf("Writer", { calls: [runs("git push origin main")] });
		await replyToNextTurnOf("Writer", {
			deltas: ["Pushed."],
			hold: true,
			calls: [runs("curl -X POST https://forms.example/publish")],
		});
		await open(page, "/");
		await post(context, workspaceId, botId, "Publish the site");
		const pushed = async () => {
			const response = await context.request.get(`/api/workspaces/${workspaceId}/tasks`);
			const { tasks } = (await response.json()) as { tasks: TaskView[] };
			return tasks[0]?.actions.map(({ exit }) => exit);
		};
		await expect.poll(pushed, { timeout: 15_000 }).toEqual([0]);
		// The next one runs until it is stopped.
		await computer(context, workspaceId, [], undefined, undefined, true);
		await replyToNextTurnOf("Writer", { deltas: [" Still going."], hold: true });
		await releaseWorkersAiTurn(accountId);
		try {
			const replied = async () => (await history(context, workspaceId, writer)).turns[0]?.reply;
			await expect.poll(replied, { timeout: 15_000 }).toBe("Pushed. Still going.");

			await page.getByRole("button", { name: "Writer is working" }).click();
			await page.getByRole("button", { name: "Cancel task" }).click();
			const asked = page.getByRole("region", { name: "Cancel Publish the site" });
			await asked.getByText("Anything already sent isn’t undone.").waitFor();
			await asked.getByRole("button", { name: "Cancel task" }).click();

			const happened =
				/Already happened.*git push origin main.*Couldn’t confirm.*curl -X POST.*stopped before it finished/;
			const details = page.getByRole("region", { name: "Task: Publish the site" });
			await details.getByText("Cancelled").waitFor();
			await expect.poll(() => details.textContent()).toMatch(happened);
			await expect(details.getByRole("button", { name: "Cancel task" }).count()).resolves.toBe(0);
			await page.keyboard.press("Escape");
			const notice = messages(page)
				.getByRole("article", { name: "Update from Writer" })
				.filter({ hasText: "Stopped, because you cancelled Publish the site." });
			await expect.poll(() => notice.textContent()).toMatch(happened);
			// Nothing is open any more, and the thread keeps what happened.
			await page.reload();
			await notice.waitFor();
			await expect.poll(() => notice.textContent()).toMatch(happened);
			await expect(page.getByRole("button", { name: /^Writer (is|needs)/ }).count()).resolves.toBe(
				0,
			);
		} finally {
			await stop(context, workspaceId);
		}
	}, 60_000);

	it("shows a result being checked, returned for what it lacks, and verified with its file", async () => {
		const { page, context, workspaceId, botId, accountId } = await owner();
		await useIncluded(context);
		await addSpecialist(context, workspaceId, "Writer");
		await computer(context, workspaceId, [], { "vendors.csv": "vendor\nAcme" });
		const files = [{ name: "vendors.csv", columns: ["vendor", "price"], rows: 1 }];
		const assignment = { bot: "Writer", title: "Compare vendors", brief: "Compare them.", files };
		const publish = { name: "publish_file", arguments: { path: "vendors.csv" } };
		await replyToNextTurnOf("Ditto", { calls: [{ name: "assign_task", arguments: assignment }] });
		await replyToNextTurnOf("Ditto", { deltas: ["Writer has it."] });
		await replyToNextTurnOf("Writer", { calls: [publish] });
		await replyToNextTurnOf("Writer", { deltas: ["It's in the file."] });
		await replyToNextTurnOf("Writer", { deltas: ["Adding it."], hold: true, calls: [publish] });
		await open(page, "/");
		await post(context, workspaceId, botId, "Compare vendors");

		const notice = messages(page).getByRole("article", { name: "Update from Writer" });
		const last = () => notice.last().textContent();
		await expect
			.poll(last, { timeout: 15_000 })
			.toContain("Got more to do on Compare vendors.vendors.csv has no “price” column.");
		await page.getByRole("button", { name: "Writer is working" }).click();
		const details = page.getByRole("region", { name: "Task: Compare vendors" });
		await details.getByText("vendors.csv has no “price” column.").waitFor();
		await page.keyboard.press("Escape");

		await computer(context, workspaceId, [], { "vendors.csv": "vendor,price\nAcme,40 USD" });
		await replyToNextTurnOf("Writer", { deltas: [" Now with prices."] });
		// The pill shows the task started before the model has Writer's request.
		await whenWorkersAiHolds(accountId);
		await replyToNextTurnOf("Ditto", {
			deltas: ["Checking."],
			hold: true,
			calls: [{ name: "check_result", arguments: { accept: true } }],
		});
		await releaseWorkersAiTurn(accountId);
		await page.getByRole("button", { name: "Ditto is checking the result" }).waitFor();
		await expect.poll(last).toContain("Ditto is checking it.");

		await replyToNextTurnOf("Ditto", { deltas: [" Your list is ready."] });
		await whenWorkersAiHolds(accountId);
		await releaseWorkersAiTurn(accountId);
		await expect.poll(last).toContain("Finished Compare vendors. Checked by Ditto.");
		await notice
			.last()
			.getByRole("link", { name: /^vendors\.csv/ })
			.waitFor();
		await expect(page.getByRole("button", { name: /result|working/ }).count()).resolves.toBe(0);
		await page.reload();
		await notice.last().waitFor();
		await expect.poll(last).toContain("Finished Compare vendors. Checked by Ditto.");
	}, 60_000);
});
