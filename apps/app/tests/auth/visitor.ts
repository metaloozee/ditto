import { randomInt } from "node:crypto";

import {
	chromium,
	type Browser,
	type BrowserContext,
	type BrowserContextOptions,
	type Page,
} from "playwright";
import { afterAll, beforeAll, inject, onTestFinished, vi } from "vite-plus/test";

import type { GitHubAuthorization, GitHubIdentity } from "./fake-upstream.ts";

export const appUrl = inject("appUrl");

let browser: Browser;
beforeAll(async () => {
	browser = await chromium.launch();
});
afterAll(async () => {
	await browser?.close();
});

export async function newVisitorContext(options: BrowserContextOptions = {}) {
	const context = await browser.newContext({
		baseURL: appUrl,
		...options,
		extraHTTPHeaders: {
			"cf-connecting-ip": `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`,
		},
	});
	onTestFinished(() => context.close());
	return context;
}

export async function newVisitor(options: BrowserContextOptions = {}) {
	const context = await newVisitorContext(options);
	const page = await context.newPage();
	return { context, page };
}

export function keepSignedIn(context: BrowserContext) {
	const refresh = setInterval(() => {
		context.request.get("/api/auth/get-session").catch(() => {});
	}, 2000);
	refresh.unref();
	context.on("close", () => clearInterval(refresh));
}

export async function clickSignOut(page: Page) {
	const account = page.getByRole("button", { name: "Account" });
	if (await account.isVisible()) {
		await account.click();
		await page.getByRole("menuitem", { name: "Sign out" }).click();
	} else {
		await page.getByRole("button", { name: "Sign out" }).click();
	}
}

async function loadApp(page: Page, navigate: () => Promise<unknown>) {
	let failedEntry: Error | undefined;
	const onError = (error: Error) => {
		if (
			error.message.includes("Failed to fetch dynamically imported module:") &&
			error.message.includes("/@tanstack/react-start/dist/plugin/default-entry/client.tsx")
		) {
			failedEntry = error;
		}
	};
	page.on("pageerror", onError);
	try {
		await navigate();
		const mounted = () =>
			page.evaluate(
				() =>
					window.__TSR_ROUTER__?.history.subscribers.size &&
					!document.querySelector("link[data-tanstack-router-dev-styles]"),
			);
		await vi.waitUntil(() => failedEntry || mounted(), { timeout: 20_000 });
		return failedEntry;
	} finally {
		page.off("pageerror", onError);
	}
}

export async function open(page: Page, path: string) {
	const failed = await loadApp(page, () => page.goto(path));
	if (failed) {
		const error = await loadApp(page, () => page.reload());
		if (error) throw error;
	}
}

let nextId = 1000 + randomInt(1_000_000);

export function gitHubUser(overrides: Partial<GitHubIdentity> = {}): GitHubIdentity {
	const id = nextId++;
	const email = `octo${id}@example.com`;
	return {
		id,
		login: `octo${id}`,
		name: `Octo Cat ${id}`,
		email,
		emails: [{ email, primary: true, verified: true }],
		...overrides,
	};
}

export async function continueWithGitHub(
	page: Page,
	authorization: GitHubAuthorization,
	from: "/sign-in" | "/sign-up" = "/sign-in",
) {
	await nextGitHubAuthorization(authorization);
	await open(page, from);
	const landed = page.waitForEvent("load");
	await page.getByRole("button", { name: "Continue with GitHub" }).click();
	await landed;
	await page.waitForLoadState("networkidle");
}

export async function signInWithGitHub(context: BrowserContext, user: GitHubAuthorization) {
	await nextGitHubAuthorization(user);
	const started = await context.request.post("/api/auth/sign-in/social", {
		data: { provider: "github", callbackURL: "/" },
		headers: { origin: appUrl },
	});
	if (!started.ok()) throw new Error(`Starting GitHub sign-in failed: ${started.status()}`);
	const { url } = (await started.json()) as { url: string };
	const consent = await context.request.get(url, { maxRedirects: 0 });
	const callback = await context.request.get(consent.headers().location ?? "", {
		maxRedirects: 0,
	});
	const landed = new URL(callback.headers().location ?? "", appUrl);
	if (callback.status() !== 302 || landed.searchParams.has("error")) {
		throw new Error(`GitHub sign-in failed: ${callback.status()} ${landed}`);
	}
}

export async function nextGitHubAuthorization(authorization: GitHubAuthorization) {
	const response = await fetch(`${inject("upstreamUrl")}/__github/next`, {
		method: "POST",
		body: JSON.stringify(authorization),
	});
	if (!response.ok) throw new Error(`Queuing a GitHub authorization failed: ${response.status}`);
}
