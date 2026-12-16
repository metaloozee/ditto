import { describe, expect, it } from "vite-plus/test";

import { open } from "../auth/visitor.ts";
import { clearOpenCodeFault, openCodeAsked, replyToNextOpenCodeTurn } from "./opencode.ts";
import { botPath, botStored, connectKey, messages, owner, post, PROBE } from "./owner.ts";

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
