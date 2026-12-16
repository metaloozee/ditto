import type { BrowserContextOptions, Locator, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { newVisitor, open } from "../auth/visitor.ts";

const PHONE: BrowserContextOptions = {
	viewport: { width: 390, height: 844 },
	isMobile: true,
	hasTouch: true,
};

const STEER = "Use pnpm, not npm. The lockfile is pnpm’s.";
const LATER = "Also add a link to the changelog at the end.";

/** One request on the Desk, named by its bot and the task it's for. */
const entry = (page: Page, bot: string, task: string) =>
	page.getByRole("listitem", { name: `${bot}, for “${task}”` });

/** Presses Tab (or Shift+Tab) until the target has focus, as someone on a keyboard would. */
async function tabTo(page: Page, target: Locator, key: "Tab" | "Shift+Tab" = "Tab") {
	for (let presses = 0; presses < 20; presses++) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press(key);
	}
	throw new Error(`${key} never reached the target`);
}

/** The sidebar's Desk row, through the phone's trigger where the sidebar is a sheet. */
async function openDesk(page: Page) {
	const trigger = page.getByRole("button", { name: /Toggle Sidebar/ });
	if (await trigger.isVisible()) await trigger.click();
	await page.getByRole("button", { name: /^Desk, / }).click();
	await page.getByRole("heading", { name: "Desk", level: 2 }).waitFor();
}

// Steering and the Desk on sample data at /design/desk (#110).
describe.each([
	{ on: "a desktop", device: undefined },
	{ on: "a phone", device: PHONE },
])("the steering and Desk preview on $on", ({ device }) => {
	const preview = async (state: string) => {
		const { page } = await newVisitor(device);
		await open(page, `/design/desk?state=${state}`);
		return page;
	};

	it("queues a message behind a running turn, steers it from the keyboard, and gives back what Stop left unsent", async () => {
		const page = await preview("steer");
		const field = page.getByRole("textbox", { name: "Message Ditto" });
		await expect.poll(() => page.getByRole("button", { name: "Stop" }).isVisible()).toBe(true);

		await field.fill(STEER);
		await field.press("Enter");
		await field.fill(LATER);
		await field.press("Enter");
		const steerNow = page.getByRole("button", { name: "Steer now" });
		await expect.poll(() => steerNow.count()).toBe(2);
		// Only the turn's own button stops it: with the field empty again it's Stop, not Send.
		await page.getByRole("button", { name: "Stop" }).waitFor();

		await tabTo(page, steerNow.first(), "Shift+Tab");
		await page.keyboard.press("Enter");
		await page.getByText("Steered · Ditto read it mid-reply").waitFor();
		await expect.poll(() => steerNow.count()).toBe(1);

		await page.getByRole("button", { name: "Stop" }).click();
		await expect.poll(() => field.inputValue()).toBe(LATER);
		await page
			.getByText("Ditto stopped before reading this, so it’s back in your message.")
			.waitFor();
		expect(await page.getByText("Queued").count()).toBe(0);
	});

	it("steers straight into the turn with ⌘ or Ctrl and Enter", async () => {
		const page = await preview("steer");
		const field = page.getByRole("textbox", { name: "Message Ditto" });
		await field.fill(STEER);
		await field.press("ControlOrMeta+Enter");
		await page.getByText("Steered · Ditto read it mid-reply").waitFor();
		expect(await page.getByText("Queued").count()).toBe(0);
	});

	it("tells two of Writer's requests apart and answers only the one chosen, from the keyboard", async () => {
		const page = await preview("steer");
		await openDesk(page);
		const launch = entry(page, "Writer", "Ship the launch post");
		const changelog = entry(page, "Writer", "Fix the broken changelog link");
		// The same command, for two tasks.
		for (const one of [launch, changelog]) {
			await one.getByText("rm -rf dist && pnpm build").waitFor();
		}

		await page.getByRole("button", { name: "Open Writer’s conversation" }).first().focus();
		await tabTo(page, launch.getByRole("button", { name: "Allow once" }));
		await page.keyboard.press("Enter");
		await launch.getByText("Answered on the Desk · 2:31 PM").waitFor();
		await launch.getByText("Allowed once").waitFor();
		await changelog.getByText("Waiting 2 min").waitFor();
		await changelog.getByRole("button", { name: "Allow once" }).waitFor();
		await page
			.getByText("4 requests from your bots are waiting for you.", { exact: false })
			.waitFor();
		// The count follows: on the Desk's row, or on a phone the sidebar trigger that hides it.
		await page
			.getByRole("button", { name: /4 requests waiting/ })
			.first()
			.waitFor();
	});

	it("shows where a request was answered when it was answered in its conversation", async () => {
		const page = await preview("answered");
		const launch = entry(page, "Writer", "Ship the launch post");
		await launch.getByText("Answered in Writer’s conversation · 2:31 PM").waitFor();
		await launch.getByText("Always allowed").waitFor();
		// It stays in Writer's section rather than moving to the Answered list under the pointer.
		expect(
			await page
				.getByRole("region", { name: /Writer/ })
				.getByRole("listitem")
				.count(),
		).toBe(2);
	});

	it("shows the answer that won when the owner's came second", async () => {
		const page = await preview("race");
		const push = entry(page, "Ditto", "Publish the pricing page");
		await push.getByRole("button", { name: "Allow once" }).click();
		await push.getByText("Answered in Ditto’s conversation · 2:31 PM").waitFor();
		await push.getByText("Denied", { exact: true }).waitFor();
		await page
			.getByText("Denied in Ditto’s conversation came first, so your “Allowed once” didn’t count.")
			.waitFor();
	});

	it("opens a request's conversation from the Desk and comes back to it", async () => {
		const page = await preview("desk");
		await page.getByRole("button", { name: "Open Researcher’s conversation" }).first().click();
		await page.getByRole("region", { name: "Conversation with Researcher" }).waitFor();
		await openDesk(page);
		await entry(page, "Researcher", "Compare vendor pricing").waitFor();
	});

	it("keeps the Desk inside the screen", async () => {
		const page = await preview("desk");
		await page.getByRole("heading", { name: "Desk", level: 2 }).waitFor();
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
			true,
		);
	});
});

describe("the pending count on a phone", () => {
	it("rides on the sidebar trigger, and the Desk row closes the sheet", async () => {
		const { page } = await newVisitor(PHONE);
		await open(page, "/design/desk?state=steer");
		await page
			.getByRole("button", { name: "Toggle Sidebar · 5 requests waiting on the Desk" })
			.click();
		await page.getByRole("button", { name: "Desk, 5 requests waiting" }).click();
		await page.getByRole("heading", { name: "Desk", level: 2 }).waitFor();
		await page.getByRole("dialog", { name: "Sidebar" }).waitFor({ state: "hidden" });
	});
});
