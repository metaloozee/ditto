import { expect, it } from "vite-plus/test";

import { gitHubUser, newVisitor, open, signInWithGitHub } from "../auth/visitor.ts";

it("opens the computer panel without the server and without rebuilding the conversation", async () => {
	const { context, page } = await newVisitor();
	await signInWithGitHub(context, gitHubUser());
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
