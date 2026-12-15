import { randomInt } from "node:crypto";

import type { Page } from "playwright";
import { expect, it } from "vite-plus/test";

import {
	enterCode,
	inbox,
	latestCode,
	newAddress,
	requestSignUpCode,
	signUpByEmail,
} from "./email.ts";
import { appUrl, continueWithGitHub, gitHubUser, newVisitor, open } from "./visitor.ts";

const heading = (page: Page) => page.getByRole("heading", { level: 1 }).innerText();
const path = (page: Page) => new URL(page.url()).pathname;

/** Whether Settings lists `method` as enabled for the signed-in visitor. */
async function methodEnabled(page: Page, method: string) {
	await open(page, "/settings");
	return page
		.getByText(method, { exact: true })
		.locator("xpath=../..")
		.getByText("Enabled")
		.isVisible();
}

/** Calls the sign-up API directly, from one client address per `ip`. */
const api = (ip: string) => (route: "send" | "verify", body: Record<string, string>) =>
	fetch(`${appUrl}/api/auth/email-code/sign-up/${route}`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: appUrl, "cf-connecting-ip": ip },
		body: JSON.stringify(body),
	});
const newIp = () => `10.7.${randomInt(256)}.${randomInt(256)}`;
const names = { firstName: "Ada", lastName: "Lovelace" };
const hasSession = (response: Response) =>
	response.headers
		.getSetCookie()
		.some((c) => c.includes("session_token=") && !/Max-Age=0/i.test(c));

it("registers with names and an emailed code it never returns over HTTP", async () => {
	const { page } = await newVisitor();
	const email = newAddress();
	const bodies: Promise<string>[] = [];
	page.on("response", (r) => {
		if (r.url().includes("/api/auth/")) bodies.push(r.text().catch(() => ""));
	});

	await signUpByEmail(page, { ...names, email });

	await expect(heading(page)).resolves.toBe("Welcome back, Ada Lovelace");
	const code = await latestCode(email);
	for (const body of await Promise.all(bodies)) expect(body).not.toContain(code);
	await expect(methodEnabled(page, "Email")).resolves.toBe(true);
});

it("keeps email disabled when a GitHub user repeats registration", async () => {
	const email = newAddress();
	const owner = await newVisitor();
	await continueWithGitHub(
		owner.page,
		gitHubUser({ email, emails: [{ email, primary: true, verified: true }] }),
	);
	await owner.page.getByRole("heading", { name: /^Welcome back/ }).waitFor();

	const { context, page } = await newVisitor();
	await requestSignUpCode(page, { ...names, email });
	const code = await latestCode(email);
	const signIn = await context.request.post("/api/auth/sign-in/email-otp", {
		headers: { origin: appUrl },
		data: { email, otp: code },
	});
	expect(signIn.status()).toBe(400);
	await expect((await context.request.get("/api/auth/get-session")).json()).resolves.toBeNull();

	await enterCode(page, code);
	await page.getByText("This account uses another sign-in method").first().waitFor();
	await open(page, "/");
	expect(path(page)).toBe("/sign-in");
	await expect(methodEnabled(owner.page, "Email")).resolves.toBe(false);
	const request = await context.request.post("/api/auth/email-otp/send-verification-otp", {
		headers: { origin: appUrl },
		data: { email, type: "sign-in" },
	});
	expect(request.ok()).toBe(true);
	expect(await inbox(email)).toHaveLength(1);
});

it("needs a new code after three wrong ones", async () => {
	const email = newAddress();
	const call = api(newIp());
	await call("send", { email });
	const code = await latestCode(email);
	const wrong = code === "000000" ? "111111" : "000000";
	for (let i = 0; i < 3; i++) await call("verify", { ...names, email, code: wrong });

	const response = await call("verify", { ...names, email, code });
	expect(response.status).toBe(400);
	expect(hasSession(response)).toBe(false);
});

it("rejects verification from an untrusted origin", async () => {
	const email = newAddress();
	const ip = newIp();
	const call = api(ip);
	await call("send", { email });
	const code = await latestCode(email);

	const rejected = await fetch(`${appUrl}/api/auth/email-code/sign-up/verify`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: "https://other.example",
			"cf-connecting-ip": ip,
		},
		body: JSON.stringify({ ...names, email, code }),
	});

	expect(rejected.status).toBe(403);
	expect(hasSession(rejected)).toBe(false);
	expect((await call("verify", { ...names, email, code })).status).toBe(200);
});

it("opens one session for a code, however often it is submitted", async () => {
	const email = newAddress();
	const call = api(newIp());
	await call("send", { email });
	const code = await latestCode(email);

	const [a, b] = await Promise.all([
		call("verify", { ...names, email, code }),
		call("verify", { ...names, email, code }),
	]);
	const replay = await call("verify", { ...names, email, code });

	expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 400]);
	expect([a, b].filter(hasSession)).toHaveLength(1);
	expect(replay.status).toBe(400);
	expect(hasSession(replay)).toBe(false);
});

it("throttles one client guessing codes", async () => {
	const call = api(newIp());
	const statuses: number[] = [];
	for (let i = 0; i < 11; i++)
		statuses.push((await call("verify", { ...names, email: newAddress(), code: "000000" })).status);

	expect(statuses.at(-1)).toBe(429);
});
