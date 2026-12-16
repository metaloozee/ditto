import type { Page } from "playwright";
import { expect, it } from "vite-plus/test";

import { continueWithGitHub, gitHubUser, newVisitor, open } from "./visitor.ts";

const heading = (page: Page) => page.getByRole("heading", { level: 1 }).innerText();

/** The Settings profile and sign-in methods, as a signed-in visitor sees them. */
async function settings(page: Page) {
	await open(page, "/settings");
	const value = (term: string) =>
		page.locator("dt", { hasText: term }).locator("xpath=following-sibling::dd").innerText();
	return {
		displayName: await value("Display name"),
		email: await value("Email"),
		gitHubEnabled: await page
			.getByText("GitHub", { exact: true })
			.locator("xpath=../..")
			.getByText("Enabled")
			.isVisible(),
	};
}

it("registers a new GitHub user and greets them by display name", async () => {
	const { page } = await newVisitor();

	await continueWithGitHub(page, gitHubUser({ name: "Grace Hopper" }), "/sign-up");

	expect(new URL(page.url()).pathname).toBe("/");
	await expect(heading(page)).resolves.toBe("Welcome back, Grace Hopper");
});

it("returns to the same account by GitHub ID after the upstream email changes", async () => {
	const user = gitHubUser({ name: "Linus" });
	const first = await newVisitor();
	await continueWithGitHub(first.page, user);

	const moved = `moved${user.id}@example.com`;
	const again = await newVisitor();
	await continueWithGitHub(again.page, {
		...user,
		name: "Linus Renamed",
		email: moved,
		emails: [{ email: moved, primary: true, verified: true }],
	});

	await expect(settings(again.page)).resolves.toEqual({
		displayName: "Linus",
		email: user.email,
		gitHubEnabled: true,
	});
});

it("refuses to register an unverified GitHub address", async () => {
	const base = gitHubUser();
	const user = { ...base, emails: [{ email: base.email ?? "", primary: true, verified: false }] };
	const { page } = await newVisitor();

	await continueWithGitHub(page, user, "/sign-up");
	await page.getByText("GitHub sign-in failed").waitFor({ timeout: 3000 });
	await open(page, "/");

	expect(new URL(page.url()).pathname).toBe("/sign-in");
});
