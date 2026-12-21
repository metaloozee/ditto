import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { open } from "../auth/visitor.ts";
import { at, computer, start, stop } from "./computer.ts";
import { clearOpenCodeFault, openCodeAsked, replyToNextOpenCodeTurn } from "./opencode.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	connectKey,
	failProbeAlarms,
	messages,
	owner,
	post,
	PROBE,
	send,
} from "./owner.ts";
import {
	failNextWorkersAiRequest,
	replyToNextTurnOf,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
} from "./workers-ai.ts";

/** The turns the bot stored, without its queue or its unfinished pointer. */
const turnsIn = (stored: Record<string, unknown>) =>
	Object.entries(stored).flatMap(([name, value]) => (name.startsWith("turn:") ? [value] : []));

/** What a turn's requests asked, leaving out probes and the key check. */
const turnsAsked = async (key: string) =>
	(await openCodeAsked(key)).filter((asked) => asked !== PROBE);

describe("an interrupted turn and its queue", () => {
	it("survive the Bot object's eviction, then resume when the limit lifts", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		const key = await connectKey(context);
		await replyToNextOpenCodeTurn({ deltas: ["Half done."], limited: true });

		const interrupted = await post(context, workspaceId, botId, "Write the brief.");
		expect(interrupted.status).toBe(200);
		expect(interrupted.body).toContain('"status":"interrupted"');
		const queued = await post(context, workspaceId, botId, "Then the summary.");
		expect(queued.status).toBe(202);

		const evicted = await context.request.post(`${botPath(workspaceId, botId)}/__test/evict`);
		expect(evicted.status()).toBe(204);
		const stored = await botStored(context, workspaceId, botId);
		const [turn] = turnsIn(stored) as { id: string }[];
		expect(turn).toMatchObject({
			pair: { connectionId: "opencode", model: "deepseek-v4.1-flash" },
			message: "Write the brief.",
			reply: "Half done.",
			status: "interrupted",
			interruption: "Throttled",
		});
		expect(stored.unfinished).toBe(turn?.id);
		expect(stored.queue).toEqual([expect.objectContaining({ message: "Then the summary." })]);

		// A fresh visit shows the waiting work.
		await open(page, "/");
		await messages(page).getByText("Half done.").waitFor();
		await messages(page).getByText("Limit reached", { exact: true }).waitFor();
		await messages(page).getByText("Queued", { exact: true }).waitFor();

		await replyToNextOpenCodeTurn({ deltas: [" All done."] });
		await replyToNextOpenCodeTurn({ deltas: ["Summary ready."] });
		await clearOpenCodeFault(key);
		await expect
			.poll(
				async () => {
					const after = await botStored(context, workspaceId, botId);
					return turnsIn(after)
						.map((each) => (each as { reply: string }).reply)
						.sort();
				},
				{ timeout: 20_000 },
			)
			.toEqual(["Half done. All done.", "Summary ready."]);
		const after = await botStored(context, workspaceId, botId);
		expect(after.unfinished).toBeUndefined();
		expect(after.queue).toEqual([]);
		await expect(turnsAsked(key)).resolves.toEqual([
			"Write the brief.",
			"Write the brief.",
			"Then the summary.",
		]);
		await messages(page).getByText("Summary ready.").waitFor();
	}, 60_000);
});

describe("a turn whose connection fault can't be recorded in full", () => {
	// One failed write is tried again at once. With two the bot has to ask again itself, and with
	// four its first time asking fails too.
	it.each([1, 2, 4])(
		"shows as interrupted, then carries on, when %i alarm writes fail",
		async (failing) => {
			const { context } = await owner();
			const key = await connectKey(context);
			const page = await context.newPage();
			await open(page, "/");
			const watching = await context.newPage();
			await open(watching, "/");
			await replyToNextOpenCodeTurn({ deltas: ["Half done."], limited: true });
			await failProbeAlarms(context, failing);
			await send(page, "Write the brief.");

			// Neither page is reloaded: the sender's follows its stream, the other the bot's socket.
			for (const each of [page, watching]) {
				await messages(each).getByText("Half done.").waitFor();
				await messages(each)
					.getByText("Limit reached", { exact: true })
					.waitFor({ timeout: 4_000 });
			}

			await replyToNextOpenCodeTurn({ deltas: [" All done."] });
			await clearOpenCodeFault(key);
			for (const each of [page, watching]) {
				await messages(each).getByText("Half done. All done.").waitFor({ timeout: 20_000 });
			}
			await expect(turnsAsked(key)).resolves.toEqual(["Write the brief.", "Write the brief."]);
		},
		60_000,
	);
});

describe("a paused turn whose answer comes while its connection is limited", () => {
	it("still carries on once the connection answers, though alarm writes fail", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		onTestFinished(async () => {
			await stop(context, workspaceId);
			await retireWorkersAiAccount(accountId);
		});
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		const host = "news.ycombinator.com";
		await computer(context, workspaceId, [{ host, kind: "navigation" }]);
		await start(context, workspaceId);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const turnOf = async (bot: string) =>
			(turnsIn(await botStored(context, workspaceId, bot)) as Turn[])[0];

		await replyToNextTurnOf(
			"Ditto",
			{
				deltas: ["On it."],
				calls: [{ name: "open_page", arguments: { url: `https://${host}/` }, id: "call_open" }],
			},
			accountId,
		);
		await post(context, workspaceId, botId, "Read the front page.");
		const paused = await turnOf(botId);
		expect(paused?.status).toBe("paused");

		// Another bot meets the limit, which then lasts through the first few probes.
		for (let limited = 0; limited < 5; limited += 1) {
			await failNextWorkersAiRequest({ status: 429, account: accountId });
		}
		await replyToNextTurnOf("Writer", { deltas: ["Drafted."] }, accountId);
		await post(context, workspaceId, writer, "Draft the summary.");
		expect((await turnOf(writer))?.status).toBe("interrupted");

		// A job that throws is dropped after three tries, each of which writes the alarm twice.
		await failProbeAlarms(context, 8);
		await replyToNextTurnOf("Ditto", { deltas: ["Front page read."] }, accountId);
		const answered = await context.request.post(
			at(workspaceId, `/site-requests/${paused?.id}/${host}`),
			{ data: { kind: "site" } },
		);
		expect(answered.status(), await answered.text()).toBe(200);
		await expect
			.poll(async () => turnOf(botId), { timeout: 45_000 })
			.toMatchObject({ status: "completed", reply: "On it.Front page read." });
	}, 90_000);
});
