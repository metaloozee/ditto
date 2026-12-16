import type { BrowserContext, Page } from "playwright";
import { expect, it } from "vite-plus/test";

import { enterCode, inbox, latestCode, newAddress, requestSignIn } from "./email.ts";
import { continueWithGitHub, gitHubUser, newVisitor, open, signInWithGitHub } from "./visitor.ts";

async function accountId(context: BrowserContext) {
	const response = await context.request.get("/api/auth/get-session");
	const { user } = (await response.json()) as { user: { id: string } };
	return user.id;
}

const emailMethod = (page: Page) =>
	page.getByText("Email", { exact: true }).locator("xpath=../..").getByText("Enabled");

it("enables email on the existing account after mailbox verification", async () => {
	const email = newAddress();
	const identity = gitHubUser({ email, emails: [{ email, primary: true, verified: true }] });
	const original = await newVisitor();
	await signInWithGitHub(original.context, identity);
	const originalId = await accountId(original.context);

	const visitor = await newVisitor();
	await requestSignIn(visitor.page, email);
	await expect(inbox(email)).resolves.toEqual([]);
	await open(original.page, "/settings");
	await original.page.getByRole("button", { name: "Link Email" }).click();
	await original.page.getByRole("heading", { name: "Add email sign-in" }).waitFor();
	await original.page.getByText(email, { exact: true }).waitFor();
	const linkingCode = await latestCode(email);
	await enterCode(visitor.page, linkingCode);
	await visitor.page.getByText("That code didn’t work. Check it or request a new one.").waitFor();
	const session = await visitor.context.request.get("/api/auth/get-session");
	expect(await session.json()).toBeNull();

	await enterCode(original.page, linkingCode);
	await original.page.getByText("Email is linked").waitFor();
	await open(original.page, "/settings");
	await emailMethod(original.page).waitFor();

	await requestSignIn(visitor.page, email);
	await expect.poll(() => inbox(email)).toHaveLength(2);
	const signInCode = await latestCode(email);
	await enterCode(visitor.page, signInCode);
	await visitor.page.getByRole("heading", { name: /^Welcome back/ }).waitFor();
	expect(await accountId(visitor.context)).toBe(originalId);

	const returning = await newVisitor();
	await continueWithGitHub(returning.page, identity);
	expect(await accountId(returning.context)).toBe(originalId);
	await open(returning.page, "/settings");
	await emailMethod(returning.page).waitFor();
});
