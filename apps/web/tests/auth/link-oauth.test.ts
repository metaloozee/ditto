import type { BrowserContext } from "playwright";
import { expect, it } from "vite-plus/test";

import {
	continueWithGoogle,
	googleUser,
	nextGoogleAuthorization,
	signInWithGoogle,
} from "./google.ts";
import {
	appUrl,
	continueWithGitHub,
	gitHubUser,
	keepSignedIn,
	newVisitor,
	open,
	signInWithGitHub,
} from "./visitor.ts";

async function readAccount(context: BrowserContext) {
	const session = await context.request.get("/api/auth/get-session");
	expect(session.ok()).toBe(true);
	const { user } = (await session.json()) as { user: { id: string; email: string; name: string } };
	const accounts = await context.request.get("/api/auth/list-accounts");
	expect(accounts.ok()).toBe(true);
	return { user, accounts: (await accounts.json()) as unknown };
}

async function startGoogleLink(context: BrowserContext, google: ReturnType<typeof googleUser>) {
	await nextGoogleAuthorization(google);
	const started = await context.request.post("/api/auth/link-social", {
		data: {
			provider: "google",
			callbackURL: "/settings?outcome=linked&method=google",
			errorCallbackURL: "/settings?method=google",
		},
		headers: { origin: appUrl },
	});
	expect(started.ok()).toBe(true);
	const { url } = (await started.json()) as { url: string };
	const consent = await context.request.get(url, { maxRedirects: 0 });
	expect(consent.status()).toBe(302);
	return consent.headers().location ?? "";
}

async function expectLinkError(context: BrowserContext, callbackURL: string, error: string) {
	const callback = await context.request.get(callbackURL, { maxRedirects: 0 });
	expect(callback.status()).toBe(302);
	const destination = new URL(callback.headers().location ?? "", appUrl);
	expect(destination.pathname).toBe("/settings");
	expect(destination.searchParams.get("method")).toBe("google");
	expect(destination.searchParams.get("error")).toBe(error);
}

it.each([
	{
		name: "a different verified email",
		google: () => googleUser(),
		error: "email_does_not_match",
	},
	{
		name: "the same unverified email",
		google: (email: string) => googleUser({ email, email_verified: false }),
		error: "email_not_verified",
	},
])(
	"rejects Google linking with $name and leaves the account unchanged",
	async ({ google, error }) => {
		const { context } = await newVisitor();
		await signInWithGitHub(context, gitHubUser());
		const original = await readAccount(context);
		expect(original.accounts).toEqual([expect.objectContaining({ providerId: "github" })]);

		const callback = await startGoogleLink(context, google(original.user.email));
		await expectLinkError(context, callback, error);
		expect(await readAccount(context)).toEqual(original);
	},
);

it("rejects Google linking when the same account returns in a different session", async () => {
	const github = gitHubUser();
	const first = await newVisitor();
	const second = await newVisitor();
	await signInWithGitHub(first.context, github);
	await signInWithGitHub(second.context, github);
	const original = await readAccount(first.context);
	const callback = await startGoogleLink(first.context, googleUser({ email: original.user.email }));

	const isSessionToken = (cookie: { name: string }) => cookie.name.endsWith(".session_token");
	const replacement = (await second.context.cookies(appUrl)).filter(isSessionToken);
	expect(replacement).toHaveLength(1);
	expect(replacement).not.toEqual((await first.context.cookies(appUrl)).filter(isSessionToken));
	await first.context.addCookies(replacement);
	await expectLinkError(first.context, callback, "link_session_changed");
	expect(await readAccount(first.context)).toEqual(original);
});

it("links Google in Settings and opens the same profile through either provider", async () => {
	const github = gitHubUser();
	const google = googleUser({ email: github.email ?? undefined });
	const { page, context } = await newVisitor();
	await signInWithGitHub(context, github);
	keepSignedIn(context);
	await open(page, "/settings");

	await page.route(
		"**/accounts.google.com/o/oauth2/v2/auth?**",
		async (route) => {
			await nextGoogleAuthorization(google);
			await route.continue();
		},
		{ times: 1 },
	);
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
	await signInWithGoogle(owner.context, google);
	const originalOwner = await readAccount(owner.context);

	const { context } = await newVisitor();
	await signInWithGitHub(context, gitHubUser());
	const originalRequester = await readAccount(context);
	const changedGoogleEmail = { ...google, email: originalRequester.user.email };
	const callback = await startGoogleLink(context, changedGoogleEmail);
	await expectLinkError(context, callback, "account_already_linked_to_different_user");
	expect(await readAccount(context)).toEqual(originalRequester);

	const returned = await newVisitor();
	await signInWithGoogle(returned.context, changedGoogleEmail);
	expect((await readAccount(returned.context)).user).toEqual(originalOwner.user);
});
