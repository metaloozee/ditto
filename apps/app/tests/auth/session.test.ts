import type { BrowserContext, Page } from "playwright";
import { expect, it } from "vite-plus/test";

import {
	appUrl,
	clickSignOut,
	continueWithGitHub,
	gitHubUser,
	newVisitor,
	newVisitorContext,
	open,
	signInWithGitHub,
} from "./visitor.ts";

const path = (page: Page) => new URL(page.url()).pathname;

async function sessionFor(context: BrowserContext) {
	const cookies = await context.cookies(appUrl);
	const response = await fetch(`${appUrl}/api/auth/get-session`, {
		headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
	});
	return (await response.json()) as unknown;
}

it("sends a signed-out visitor from an account page to sign-in", async () => {
	const response = await fetch(`${appUrl}/settings`, { redirect: "manual" });
	expect(response.status).toBeGreaterThanOrEqual(300);
	expect(response.status).toBeLessThan(400);
	expect(new URL(response.headers.get("location") ?? "", appUrl).pathname).toBe("/sign-in");
});

it.each(["/sign-in", "/sign-up"])(
	"redirects a signed-in visitor from %s to their workspace",
	async (route) => {
		const context = await newVisitorContext();
		await signInWithGitHub(context, gitHubUser());
		const response = await context.request.get(route, { maxRedirects: 0 });
		expect(response.status()).toBeGreaterThanOrEqual(300);
		expect(response.status()).toBeLessThan(400);
		expect(new URL(response.headers().location ?? route, appUrl).href).toBe(
			new URL("/", appUrl).href,
		);
	},
);

it("signing out revokes the session on the server immediately", async () => {
	const { context, page } = await newVisitor();
	await continueWithGitHub(page, gitHubUser());
	const stolen = await context.cookies(appUrl);
	await expect(sessionFor(context)).resolves.not.toBeNull();

	await clickSignOut(page);
	await page.waitForURL((url) => url.pathname === "/sign-in");

	const replay = await newVisitor();
	await replay.context.addCookies(stolen);
	await expect(sessionFor(replay.context)).resolves.toBeNull();
	await open(replay.page, "/");
	expect(path(replay.page)).toBe("/sign-in");
});
