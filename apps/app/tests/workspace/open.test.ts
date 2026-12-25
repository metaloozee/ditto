import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import {
	enterCode,
	inbox,
	latestCode,
	newAddress,
	requestSignIn,
	signUpByEmail,
} from "../auth/email.ts";
import { gitHubUser, newVisitor, signInWithGitHub } from "../auth/visitor.ts";

interface OpenedWorkspace {
	workspaceId: string;
	chiefOfStaff: { id: string; name: string };
	computer: "stopped" | "running";
}

async function openWorkspace(context: BrowserContext): Promise<OpenedWorkspace> {
	const response = await context.request.post("/api/workspaces/open");
	expect(response.status()).toBe(200);
	return (await response.json()) as OpenedWorkspace;
}

async function signedInWithGitHub(user = gitHubUser()) {
	const visitor = await newVisitor();
	await signInWithGitHub(visitor.context, user);
	return visitor;
}

describe("opening the personal workspace", () => {
	it("is refused without a live session", async () => {
		const { context } = await newVisitor();

		const response = await context.request.post("/api/workspaces/open");

		expect(response.status()).toBe(401);
	});

	it("provisions one workspace and its Chief of Staff on first open, with the computer stopped", async () => {
		const { context } = await signedInWithGitHub();
		const account = (await (await context.request.get("/api/auth/get-session")).json()) as {
			user: { id: string };
		};

		const opened = await openWorkspace(context);

		expect(opened.workspaceId).toMatch(/^[a-z0-9-]+$/);
		expect(opened.workspaceId).not.toBe(account.user.id);
		expect(opened.chiefOfStaff).toEqual({ id: expect.any(String), name: "Ditto" });
		expect(opened.computer).toBe("stopped");
		await expect(openWorkspace(context)).resolves.toEqual(opened);
		const probed = await context.request.get(`/api/workspaces/${opened.workspaceId}`);
		await expect(probed.json()).resolves.toMatchObject({ container: true, running: false });
	});

	it("resolves two racing first opens from two devices to one workspace and Chief of Staff", async () => {
		const user = gitHubUser();
		const [laptop, phone] = await Promise.all([signedInWithGitHub(user), signedInWithGitHub(user)]);

		const [fromLaptop, fromPhone] = await Promise.all([
			openWorkspace(laptop.context),
			openWorkspace(phone.context),
		]);

		expect(fromPhone).toEqual(fromLaptop);
	});

	it("completes an open interrupted between the D1 mapping and the Chief of Staff, without a duplicate", async () => {
		const user = gitHubUser();
		const { context } = await signedInWithGitHub(user);
		const interrupted = await context.request.post("/api/workspaces/open", {
			headers: { "x-test-interrupt": "after-mapping" },
		});
		expect(interrupted.status()).toBe(503);
		const { interrupted: mapped } = (await interrupted.json()) as { interrupted: string };

		const completed = await openWorkspace(context);
		const fromAnotherDevice = await openWorkspace((await signedInWithGitHub(user)).context);

		expect(completed.workspaceId).toBe(mapped);
		expect(fromAnotherDevice).toEqual(completed);
	});
});

describe("home after an email sign-in", () => {
	it("opens in three requests, reading its bot in the one that opens the workspace", async () => {
		const email = newAddress();
		await signUpByEmail((await newVisitor()).page, {
			firstName: "Ada",
			lastName: "Lovelace",
			email,
		});
		const { page } = await newVisitor();
		await requestSignIn(page, email);
		await expect.poll(() => inbox(email)).toHaveLength(2);
		const asked: string[] = [];
		page.on("request", (request) => {
			if (request.url().includes("/_serverFn/")) asked.push(request.url());
		});

		await enterCode(page, await latestCode(email));
		await page.getByRole("heading", { name: "Welcome back, Ada Lovelace" }).waitFor();

		expect(asked).toHaveLength(3);
	});
});
