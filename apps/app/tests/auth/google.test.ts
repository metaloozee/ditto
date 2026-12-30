import type { Page } from "playwright";
import { expect, it } from "vite-plus/test";

import { continueWithGoogle, googleUser } from "./google.ts";
import { continueWithGitHub, gitHubUser, newVisitor, open } from "./visitor.ts";

const heading = (page: Page) => page.getByRole("heading", { level: 1 }).innerText();
const wrongMethod = "This account uses another sign-in method";

async function methods(page: Page) {
	await open(page, "/settings");
	expect(new URL(page.url()).pathname).toBe("/settings");
	const enabled = (method: string) =>
		page.getByText(method, { exact: true }).locator("xpath=../..").getByText("Enabled").isVisible();
	return { gitHubEnabled: await enabled("GitHub"), googleEnabled: await enabled("Google") };
}

it("keeps an account private when Google has not verified its address", async () => {
	const owner = googleUser({ name: "Grace Hopper" });
	const ownerVisit = await newVisitor();
	await continueWithGoogle(ownerVisit.page, owner, "/sign-up");
	expect(new URL(ownerVisit.page.url()).pathname).toBe("/");
	await expect(heading(ownerVisit.page)).resolves.toBe("Welcome back, Grace Hopper");

	const { page } = await newVisitor();
	await continueWithGoogle(page, googleUser({ email: owner.email, email_verified: false }));

	expect(new URL(page.url()).pathname).toBe("/sign-in");
	await expect(page.getByText(wrongMethod).isVisible()).resolves.toBe(false);
	await open(page, "/");
	expect(new URL(page.url()).pathname).toBe("/sign-in");
});

it("doesn't link Google to a GitHub account with the same address or sign the visitor in", async () => {
	const owner = gitHubUser({ name: "Octo Owner" });
	const ownerVisit = await newVisitor();
	await continueWithGitHub(ownerVisit.page, owner, "/sign-up");

	const { page } = await newVisitor();
	await continueWithGoogle(page, googleUser({ email: owner.email ?? "" }));

	expect(new URL(page.url()).pathname).toBe("/sign-in");
	await expect(page.getByText(wrongMethod).isVisible()).resolves.toBe(true);
	await open(page, "/");
	expect(new URL(page.url()).pathname).toBe("/sign-in");

	const returning = await newVisitor();
	await continueWithGitHub(returning.page, owner);
	await expect(methods(returning.page)).resolves.toEqual({
		gitHubEnabled: true,
		googleEnabled: false,
	});
});
