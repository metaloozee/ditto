import type { Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { appUrl, continueWithGitHub, gitHubUser, newVisitor, open } from "../auth/visitor.ts";
import {
	openCodeConversations,
	openCodeRequests,
	replyToNextOpenCodeTurn,
} from "../models/opencode.ts";
import { connectKey, evictBot, messages, owner, send, writeBotStored } from "../models/owner.ts";

const GREETING = "Hi, I’m Ditto, your Chief of Staff.";

/** What the owner sees of their workspace: Ditto's name, its greeting and the computer's state. */
async function seenWorkspace(page: Page) {
	await page.getByText(GREETING).waitFor();
	const name = page.getByRole("button", { name: "Ditto", exact: true });
	await name.click();
	const panel = page.getByRole("complementary", { name: "Computer" });
	await panel.waitFor();
	return {
		path: new URL(page.url()).pathname,
		chiefOfStaff: await name.textContent(),
		panelExpanded: await name.getAttribute("aria-expanded"),
		computer: (await panel.getByText(/^(Stopped|Running)$/).textContent())?.trim(),
	};
}

describe("the signed-in home", () => {
	it("shows a first-time owner their workspace with Ditto and a stopped computer", async () => {
		const { page } = await newVisitor();
		await continueWithGitHub(page, gitHubUser());

		await expect(seenWorkspace(page)).resolves.toEqual({
			path: "/",
			chiefOfStaff: "Ditto",
			panelExpanded: "true",
			computer: "Stopped",
		});
		const probed = await page.context().request.post("/api/workspaces/open");
		const { workspaceId } = (await probed.json()) as { workspaceId: string };
		const state = await page.context().request.get(`/api/workspaces/${workspaceId}`);
		await expect(state.json()).resolves.toMatchObject({ running: false });
	});

	it("shows a returning owner the same workspace after a reload and on a second device", async () => {
		const user = gitHubUser();
		const first = await newVisitor();
		await continueWithGitHub(first.page, user);
		await seenWorkspace(first.page);
		const firstOpen = await (await first.context.request.post("/api/workspaces/open")).json();
		const returned = {
			path: "/",
			chiefOfStaff: "Ditto",
			panelExpanded: "true",
			computer: "Stopped",
		};

		await open(first.page, "/");
		await expect(seenWorkspace(first.page)).resolves.toEqual(returned);

		const second = await newVisitor();
		await continueWithGitHub(second.page, user);

		await expect(seenWorkspace(second.page)).resolves.toEqual(returned);
		await expect(
			(await second.context.request.post("/api/workspaces/open")).json(),
		).resolves.toEqual(firstOpen);
	});

	it("keeps the computer panel open across a reload", async () => {
		const { page } = await newVisitor();
		await continueWithGitHub(page, gitHubUser());
		await seenWorkspace(page);

		await open(page, "/?panel=computer");

		await expect(
			page.getByRole("button", { name: "Ditto", exact: true }).getAttribute("aria-expanded"),
		).resolves.toBe("true");
	});

	it("shows a returning owner their conversation in order, and continues it, with the computer stopped", async () => {
		const { page, context, workspaceId } = await owner();
		const key = await connectKey(context);
		await open(page, "/");
		const said = [
			["The billing ticket is PLAT-482.", "Noted: PLAT-482."],
			["When does it ship?", "Monday, as planned."],
		] as const;
		for (const [message, reply] of said) {
			await replyToNextOpenCodeTurn({ deltas: [reply] });
			await send(page, message);
			await messages(page).getByText(reply).waitFor();
			await page.getByRole("button", { name: "Send" }).waitFor();
		}
		const asked = (await openCodeRequests(key)).length;

		// A fresh visit shows the greeting, then each message and reply in order.
		await open(page, "/");
		await messages(page).getByText("Monday, as planned.").waitFor();
		const text = await messages(page).innerText();
		const order = ["Hi, I’m Ditto, your Chief of Staff.", ...said.flat()].map((each) =>
			text.indexOf(each),
		);
		expect(order.every((index) => index >= 0)).toBe(true);
		expect(order).toEqual([...order].sort((a, b) => a - b));
		// Opening it started neither a model call nor the computer.
		await expect(openCodeRequests(key)).resolves.toHaveLength(asked);
		const state = await context.request.get(`/api/workspaces/${workspaceId}`);
		await expect(state.json()).resolves.toMatchObject({ running: false });

		// The next turn carries the earlier exchanges to the model.
		await replyToNextOpenCodeTurn({ deltas: ["PLAT-482 ships Monday."] });
		await send(page, "Write its status line.");
		await messages(page).getByText("PLAT-482 ships Monday.").waitFor();
		const sent = (await openCodeConversations(key)).at(-1) ?? [];
		expect(sent.filter((each) => each.role === "user" || each.role === "assistant")).toEqual([
			{ role: "user", text: "The billing ticket is PLAT-482." },
			{ role: "assistant", text: "Noted: PLAT-482." },
			{ role: "user", text: "When does it ship?" },
			{ role: "assistant", text: "Monday, as planned." },
			{ role: "user", text: "Write its status line." },
		]);
	});

	it("opens a long conversation on its newest exchanges, without the greeting or a later read", async () => {
		const { page, context, workspaceId, botId } = await owner();
		const at = (minute: number) => `2026-11-20T10:${String(minute).padStart(2, "0")}:00.000Z`;
		await writeBotStored(
			context,
			workspaceId,
			botId,
			Object.fromEntries(
				Array.from({ length: 25 }, (_, index) => {
					const id = `t-${index + 1}`;
					return [
						`turn:${id}`,
						{
							id,
							pair: { connectionId: "opencode", model: "deepseek-v4.1-flash" },
							message: `Message ${id}`,
							reply: `Reply ${id}`,
							status: "completed",
							startedAt: at(index),
							endedAt: at(index + 1),
						},
					];
				}),
			),
		);
		// A new instance carries the stored turns forward when it opens.
		await evictBot(context, workspaceId, botId);
		// Only the page's own reads of the conversation fail.
		await page.route("**/history*", (route) => route.abort());

		await open(page, "/");
		await messages(page).getByText("Reply t-25").waitFor();
		await expect(messages(page).getByText(GREETING).count()).resolves.toBe(0);
	});

	it("shows a conversation that fails to load as a failed open, with a retry that recovers it", async () => {
		const { page, context } = await owner();
		await connectKey(context);
		await open(page, "/");
		await replyToNextOpenCodeTurn({ deltas: ["Noted: PLAT-482."] });
		await send(page, "The billing ticket is PLAT-482.");
		await messages(page).getByText("Noted: PLAT-482.").waitFor();
		await context.addCookies([{ name: "test-fail-history", value: "1", url: appUrl }]);

		await open(page, "/");
		const failure = page.getByRole("alert").filter({ hasText: "We couldn’t open your workspace" });
		await failure.waitFor();
		await expect(page.getByText(GREETING).count()).resolves.toBe(0);

		await context.clearCookies({ name: "test-fail-history" });
		await page.getByRole("button", { name: "Try again" }).click();
		await messages(page).getByText("Noted: PLAT-482.").waitFor();
	});

	it("sends a visitor without a session to sign in", async () => {
		const { page } = await newVisitor();

		await open(page, "/");

		expect(new URL(page.url()).pathname).toBe("/sign-in");
	});

	it("shows a failed open with a retry that recovers it", async () => {
		const { context, page } = await newVisitor();
		await continueWithGitHub(page, gitHubUser());
		await context.addCookies([{ name: "test-fail-open", value: "1", url: appUrl }]);

		await open(page, "/");
		const failure = page.getByRole("alert").filter({ hasText: "We couldn’t open your workspace" });
		await failure.waitFor();

		await context.clearCookies({ name: "test-fail-open" });
		await page.getByRole("button", { name: "Try again" }).click();

		await expect(seenWorkspace(page)).resolves.toMatchObject({ computer: "Stopped" });
	});
});
