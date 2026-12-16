// The page follows its bot's conversation over one WebSocket per open page. This cuts that
// socket as a dropped network would, and checks what the owner sees when it comes back.
import type { Page, WebSocketRoute } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { open } from "../auth/visitor.ts";
import { openCodeAsked, releaseOpenCodeTurn, replyToNextOpenCodeTurn } from "./opencode.ts";
import { botStored, connectKey, messages, owner, PROBE, send } from "./owner.ts";

const RECONNECTING = "Reconnecting. Ditto is still writing.";

/**
 * Lets the test cut `page`'s conversation socket and keep it from coming back until restored,
 * as a network that drops would.
 */
async function cuttable(page: Page) {
	let down = false;
	const live = new Set<WebSocketRoute>();
	await page.routeWebSocket(/\/bots\/[a-z0-9-]+\/socket/, (socket) => {
		if (down) {
			void socket.close();
			return;
		}
		socket.connectToServer();
		live.add(socket);
		socket.onClose(() => live.delete(socket));
	});
	return {
		async cut() {
			down = true;
			await Promise.all([...live].map((socket) => socket.close()));
			live.clear();
		},
		restore() {
			down = false;
		},
	};
}

/** What each turn asked OpenCode, leaving out probes and the key check. */
const turnsAsked = async (key: string) =>
	(await openCodeAsked(key)).filter((asked) => asked !== PROBE);

/** The bot's turns, as it stored them. */
async function storedTurns(page: Page, workspaceId: string, botId: string) {
	const stored = await botStored(page.context(), workspaceId, botId);
	return Object.entries(stored).flatMap(([name, value]) =>
		name.startsWith("turn:") ? [value as Turn] : [],
	);
}

describe("a page that loses its connection mid-reply", () => {
	it("shows everything written meanwhile once it is back, once, with no second turn", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		const key = await connectKey(context);
		const link = await cuttable(page);
		await open(page, "/");
		await replyToNextOpenCodeTurn({
			deltas: ["The first two sections are done. "],
			hold: true,
			resume: ["The third is drafted."],
		});

		await send(page, "Draft the weekly update.");
		await messages(page).getByText("The first two sections are done.").waitFor();
		await link.cut();
		await messages(page).getByText(RECONNECTING).waitFor();
		// The reply freezes where it was, and Stop stays.
		await page.getByRole("button", { name: "Stop", exact: true }).waitFor();

		await releaseOpenCodeTurn(key);
		await expect
			.poll(async () => (await storedTurns(page, workspaceId, botId))[0]?.status, {
				timeout: 10_000,
			})
			.toBe("completed");
		await expect(messages(page).getByText("The third is drafted.").count()).resolves.toBe(0);

		link.restore();
		const whole = messages(page).getByText(
			"The first two sections are done. The third is drafted.",
		);
		await whole.waitFor({ timeout: 15_000 });
		await page.getByRole("button", { name: "Send" }).waitFor();
		await expect(whole.count()).resolves.toBe(1);
		await expect(
			messages(page).getByText("Draft the weekly update.", { exact: true }).count(),
		).resolves.toBe(1);
		await expect(messages(page).getByText(RECONNECTING).count()).resolves.toBe(0);
		await expect(turnsAsked(key)).resolves.toEqual(["Draft the weekly update."]);
	}, 60_000);
});
