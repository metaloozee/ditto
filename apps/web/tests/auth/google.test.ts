import type { Page } from "playwright";
import { expect, it } from "vite-plus/test";

import { continueWithGoogle, googleUser } from "./google.ts";
import { continueWithGitHub, gitHubUser, newVisitor, open } from "./visitor.ts";

const heading = (page: Page) => page.getByRole("heading", { level: 1 }).innerText();
const wrongMethod = "This account uses another sign-in method";

/** Which sign-in methods Settings lists as enabled for the signed-in visitor. */
async function methods(page: Page) {
	await open(page, "/settings");
	expect(new URL(page.url()).pathname).toBe("/settings");
	const enabled = (method: string) =>
		page.getByText(method, { exact: true }).locator("xpath=../..").getByText("Enabled").isVisible();
	return { gitHubEnabled: await enabled("GitHub"), googleEnabled: await enabled("Google") };
}

it("registers a new Google user and greets them by display name", async () => {
	const { page } = await newVisitor();

	await continueWithGoogle(page, googleUser({ name: "Grace Hopper" }), "/sign-up");

	expect(new URL(page.url()).pathname).toBe("/");
	await expect(heading(page)).resolves.toBe("Welcome back, Grace Hopper");
});

it("keeps an account private when Google has not verified its address", async () => {
	const owner = googleUser();
	const ownerVisit = await newVisitor();
	await continueWithGoogle(ownerVisit.page, owner, "/sign-up");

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

	await continueWithGitHub(ownerVisit.page, owner);
	await expect(methods(ownerVisit.page)).resolves.toEqual({
		gitHubEnabled: true,
		googleEnabled: false,
	});
});
