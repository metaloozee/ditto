import type { BrowserContext, Page } from "playwright";
import { expect, it } from "vite-plus/test";

import {
	enterCode,
	inbox,
	latestCode,
	newAddress,
	requestSignIn,
	requestSignUpCode,
	signUpByEmail,
} from "./email.ts";
import { appUrl, gitHubUser, newVisitor, signInWithGitHub } from "./visitor.ts";

const HOME_COMPONENT = "/src/routes/_account/index.tsx?tsr-split=component";
const names = { firstName: "Ada", lastName: "Lovelace" };
const send = (context: BrowserContext, email: string) =>
	context.request.post("/api/auth/email-otp/send-verification-otp", {
		headers: { origin: appUrl },
		data: { email, type: "sign-in" },
	});
const verify = (context: BrowserContext, email: string, otp: string) =>
	context.request.post("/api/auth/sign-in/email-otp", {
		headers: { origin: appUrl },
		data: { email, otp },
	});
const session = async (context: BrowserContext) =>
	(await context.request.get("/api/auth/get-session")).json() as Promise<{
		user: { id: string; email: string };
	} | null>;

it("signs an email-enabled user into the original account in a fresh browser", async () => {
	const email = newAddress();
	const owner = await newVisitor();
	await signUpByEmail(owner.page, { ...names, email });
	const registered = await session(owner.context);
	expect(registered).toBeTruthy();

	const visitor = await newVisitor();
	await requestSignIn(visitor.page, email);
	await expect.poll(() => inbox(email)).toHaveLength(2);
	const code = await latestCode(email);
	await enterCode(visitor.page, code);
	await visitor.page.getByRole("heading", { name: "Welcome back, Ada Lovelace" }).waitFor();
	await expect(session(visitor.context)).resolves.toMatchObject({
		user: { id: registered?.user.id, email },
	});

	const replay = await newVisitor();
	expect((await verify(replay.context, email, code)).ok()).toBe(false);
	await expect(session(replay.context)).resolves.toBeNull();
});

it("keeps email sign-in private and disabled after GitHub registration", async () => {
	const email = newAddress();
	const owner = await newVisitor();
	await signInWithGitHub(
		owner.context,
		gitHubUser({ email, emails: [{ email, primary: true, verified: true }] }),
	);
	const visitor = await newVisitor();
	await requestSignIn(visitor.page, email);
	await expect(inbox(email)).resolves.toEqual([]);
	const unknown = newAddress();
	const unknownVisitor = await newVisitor();
	await requestSignIn(unknownVisitor.page, unknown);
	const instructions = await visitor.page
		.getByText(email, { exact: true })
		.locator("..")
		.innerText();
	const otherInstructions = await unknownVisitor.page
		.getByText(unknown, { exact: true })
		.locator("..")
		.innerText();
	expect(instructions.replace(email, "<email>")).toBe(
		otherInstructions.replace(unknown, "<email>"),
	);
	const attempt = await verify(visitor.context, email, "123456");
	const unknownAttempt = await verify(unknownVisitor.context, unknown, "123456");
	expect(attempt.ok()).toBe(false);
	expect(attempt.status()).toBe(unknownAttempt.status());
	expect(await attempt.json()).toEqual(await unknownAttempt.json());
	await expect(session(visitor.context)).resolves.toBeNull();
	await expect(inbox(unknown)).resolves.toEqual([]);
});

it("locks the challenge after three incorrect codes across independent browsers", async () => {
	const email = newAddress();
	const owner = await newVisitor();
	await signUpByEmail(owner.page, { ...names, email });
	const visitor = await newVisitor();
	expect((await send(visitor.context, email)).ok()).toBe(true);
	await expect.poll(() => inbox(email)).toHaveLength(2);
	const code = await latestCode(email);
	const incorrect = code === "000000" ? "111111" : "000000";
	for (let attempt = 0; attempt < 3; attempt++) {
		expect((await verify(visitor.context, email, incorrect)).ok()).toBe(false);
	}
	const another = await newVisitor();
	const locked = await verify(another.context, email, code);
	const unknown = await verify((await newVisitor()).context, newAddress(), code);
	expect(locked.status()).toBe(400);
	expect(locked.status()).toBe(unknown.status());
	expect(await locked.json()).toEqual(await unknown.json());
	await expect(session(another.context)).resolves.toBeNull();
});

const codeForms = [
	{
		form: "/sign-in",
		sent: "/email-otp/send-verification-otp",
		requestCode: (page: Page) => requestSignIn(page, newAddress()),
	},
	{
		form: "/sign-up",
		sent: "/email-code/sign-up/send",
		requestCode: (page: Page) => requestSignUpCode(page, { ...names, email: newAddress() }),
	},
];

it.each(codeForms)(
	"asks for the code on $form when the session can't be read",
	async ({ requestCode }) => {
		const { page } = await newVisitor();
		let failedReads = 0;
		await page.route("**/api/auth/get-session", (route) => {
			failedReads++;
			return route.abort();
		});

		await requestCode(page);

		expect(failedReads).toBeGreaterThan(0);
	},
);

it.each(codeForms)(
	"downloads home from $form only once a code is sent, without reading an account",
	async ({ sent, requestCode }) => {
		const { page } = await newVisitor();
		const requested: string[] = [];
		page.on("request", (request) => requested.push(request.url()));
		const at = (part: string) => requested.findIndex((url) => url.includes(part));

		await requestCode(page);

		await expect.poll(() => at(HOME_COMPONENT)).toBeGreaterThan(-1);
		await page.waitForLoadState("networkidle");
		expect(at(sent)).toBeGreaterThan(-1);
		expect(at(HOME_COMPONENT)).toBeGreaterThan(at(sent));
		expect(requested.filter((url) => url.includes("/_serverFn/"))).toEqual([]);
	},
);
