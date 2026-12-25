import { randomUUID } from "node:crypto";

import { expect, it } from "vite-plus/test";

import type { ConversationEvent } from "../../src/bot-rpc.ts";
import { gitHubUser, keepSignedIn, newVisitor, open, signInWithGitHub } from "../auth/visitor.ts";

it("opens the computer panel without the server and without rebuilding the conversation", async () => {
	const { context, page } = await newVisitor();
	await signInWithGitHub(context, gitHubUser());
	keepSignedIn(context);
	await open(page, "/");
	const greeting = page.getByText("Hi, I’m Ditto, your Chief of Staff.");
	await greeting.evaluate((element) => element.setAttribute("data-kept", ""));
	await page.route("**/_serverFn/**", () => {});

	const panel = page.getByRole("button", { name: "Computer panel" });
	await panel.click();
	await page.getByRole("complementary", { name: "Computer" }).waitFor();
	expect(await page.locator("[data-kept]").count()).toBe(1);
	await panel.click();
	await expect.poll(() => page.getByRole("complementary", { name: "Computer" }).count()).toBe(0);
	expect(await page.locator("[data-kept]").count()).toBe(1);
});

const QUESTIONS = 60;

async function longChat() {
	const { context, page } = await newVisitor();
	await signInWithGitHub(context, gitHubUser());
	keepSignedIn(context);
	const opened = await context.request.post("/api/workspaces/open");
	const { workspaceId } = (await opened.json()) as { workspaceId: string };
	await context.request.post(`/api/workspaces/${workspaceId}/__test/members`, {
		data: { id: `bot-${randomUUID()}`, name: "Writer" },
	});
	await page.routeWebSocket(/\/socket/, (socket) => {
		const bot = /bots\/([^/]+)/.exec(socket.url())?.[1];
		socket.connectToServer().onMessage((message) => {
			const event = JSON.parse(String(message)) as ConversationEvent;
			if (event.type !== "sync") return socket.send(message);
			const turns = Array.from({ length: QUESTIONS }, (_, at) => ({
				id: `${bot}-${at}`,
				pair: { connectionId: "c", model: "m" },
				message: `Question ${at}`,
				reply: `Answer ${at}. ${"The numbers still hold. ".repeat(20)}`,
				status: "completed" as const,
				startedAt: new Date(Date.UTC(2026, 0, 1, at)).toISOString(),
			}));
			socket.send(JSON.stringify({ ...event, turns }));
		});
	});
	await open(page, "/");
	const said = (at: number) => page.getByText(`Question ${at}`, { exact: true });
	await said(QUESTIONS - 1).waitFor();
	const inView = (text: string) =>
		page.getByText(text, { exact: true }).evaluateAll(([shown]) => {
			const top = shown?.getBoundingClientRect().top ?? -1;
			return top > 100 && top < innerHeight - 100;
		});
	const mounted = () => page.getByText(/^Question \d+$/).count();
	const wheel = async (by: number, until: () => Promise<boolean>) => {
		await page.mouse.move(700, 450);
		for (let turns = 0; turns < 200; turns++) {
			if (await until()) return;
			await page.mouse.wheel(0, by);
			await page.waitForTimeout(40);
		}
		throw new Error("Scrolling never got there");
	};
	return { page, said, inView, mounted, wheel };
}

it("mounts the latest messages, more on the way up, and lets them go at the latest", async () => {
	const { said, mounted, wheel } = await longChat();
	expect(await mounted()).toBeLessThanOrEqual(20);
	await wheel(-900, () => said(0).isVisible());
	expect(await mounted()).toBe(QUESTIONS);
	await wheel(3000, async () => (await mounted()) <= 20);
	expect(await said(QUESTIONS - 1).count()).toBe(1);
});

it("comes back to the greeting it was left at, past everything it unmounted", async () => {
	const { page, inView, wheel } = await longChat();
	const greeting = () => inView("Hi, I’m Ditto, your Chief of Staff.");
	await wheel(-900, greeting);
	await page.waitForTimeout(300);
	await page
		.getByRole("button", { name: /^Writer/ })
		.first()
		.click();
	await page.getByRole("textbox", { name: "Message Writer" }).waitFor();
	await page
		.getByRole("link", { name: /^Ditto/ })
		.first()
		.click();
	await page.getByRole("textbox", { name: "Message Ditto" }).waitFor();
	await expect.poll(greeting).toBe(true);
});

it("goes back to where Find was opened, even from the latest message", async () => {
	const { page, inView, mounted, wheel } = await longChat();
	await wheel(-600, () => inView("Question 5"));
	await page.waitForTimeout(300);
	const before = await mounted();
	await page.getByRole("button", { name: /^Find in/ }).click();
	await page.locator("[data-slot=message-scroller-viewport]").evaluate((viewport) => {
		viewport.scrollTop = viewport.scrollHeight;
	});
	await expect.poll(() => inView(`Question ${QUESTIONS - 1}`)).toBe(true);
	await page.waitForTimeout(500);
	expect(await mounted()).toBe(before);
	await page.keyboard.press("Escape");
	await expect.poll(() => inView("Question 5"), { timeout: 10_000 }).toBe(true);
});

it("lets messages go at the latest again after leaving a chat with Find open", async () => {
	const { page, inView, mounted, wheel } = await longChat();
	await page.getByRole("button", { name: /^Find in/ }).click();
	await page
		.getByRole("button", { name: /^Writer/ })
		.first()
		.click();
	await page.getByRole("textbox", { name: "Message Writer" }).waitFor();
	await page
		.getByRole("link", { name: /^Ditto/ })
		.first()
		.click();
	await page.getByRole("textbox", { name: "Message Ditto" }).waitFor();
	await wheel(-900, () => inView("Question 0"));
	expect(await mounted()).toBe(QUESTIONS);
	await wheel(3000, async () => (await mounted()) <= 20);
});
