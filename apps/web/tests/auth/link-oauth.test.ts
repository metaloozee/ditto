import { expect, it } from "vite-plus/test";

import { continueWithGoogle, googleUser, nextGoogleAuthorization } from "./google.ts";
import { continueWithGitHub, gitHubUser, newVisitor, open, signInWithGitHub } from "./visitor.ts";

it("links Google in Settings and opens the same profile through either provider", async () => {
	const github = gitHubUser();
	const google = googleUser({ email: github.email ?? undefined });
	const { page, context } = await newVisitor();
	await signInWithGitHub(context, github);
	await open(page, "/settings");

	await nextGoogleAuthorization(google);
	await page.getByRole("button", { name: "Link Google" }).click();
	await page.getByText("Google is linked", { exact: true }).waitFor({ timeout: 10_000 });
	await open(page, "/settings");
	await expect.poll(() => page.getByText("Enabled", { exact: true }).count()).toBe(2);
	await expect.poll(() => page.getByRole("button", { name: "Link Google" }).count()).toBe(0);

	const googleVisitor = await newVisitor();
	await continueWithGoogle(googleVisitor.page, google);
	await expect
		.poll(() => googleVisitor.page.locator("h1").textContent())
		.toBe(`Welcome back, ${github.name}`);

	const githubVisitor = await newVisitor();
	await continueWithGitHub(githubVisitor.page, github);
	await expect
		.poll(() => githubVisitor.page.locator("h1").textContent())
		.toBe(`Welcome back, ${github.name}`);
});

it("keeps a Google identity already linked elsewhere with its original Ditto account", async () => {
	const google = googleUser();
	const owner = await newVisitor();
	await continueWithGoogle(owner.page, google);

	const github = gitHubUser();
	const { page, context } = await newVisitor();
	await signInWithGitHub(context, github);
	await open(page, "/settings");
	const changedGoogleEmail = { ...google, email: github.email ?? "" };
	await nextGoogleAuthorization(changedGoogleEmail);
	await page.getByRole("button", { name: "Link Google" }).click();
	await expect
		.poll(() =>
			page
				.getByText("That Google account belongs to another Ditto account", { exact: true })
				.isVisible(),
		)
		.toBe(true);
	await open(page, "/settings");
	await page.getByText(github.name ?? "", { exact: true }).waitFor({ timeout: 10_000 });
	await expect.poll(() => page.getByText("Enabled", { exact: true }).count()).toBe(1);
	await expect.poll(() => page.getByRole("button", { name: "Link Google" }).isVisible()).toBe(true);

	const returned = await newVisitor();
	await continueWithGoogle(returned.page, changedGoogleEmail);
	await expect
		.poll(() => returned.page.locator("h1").textContent())
		.toBe(`Welcome back, ${google.name}`);
});
