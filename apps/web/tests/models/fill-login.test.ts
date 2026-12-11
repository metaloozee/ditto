// A bot filling the owner's saved login into its tab (#88, ADR-0015): asked first by the built-in
// rule, and never seen by the model.
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { ActionApproval } from "../../src/workspace-rpc.ts";
import { fenced } from "../workspace/fence.ts";
import { at, stop } from "./computer.ts";
import { botStored, owner, post } from "./owner.ts";
import { replyToNextWorkersAiTurn, useIncluded, workersAiConversations } from "./workers-ai.ts";

type Owner = Awaited<ReturnType<typeof owner>>;

const ACCOUNTS = "https://accounts.example.com";
const LOGIN = { origin: ACCOUNTS, username: "owner@example.com", password: "correct-horse-7781" };

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 15_000 });

/** An owner on the included model with a saved login, whose computer shows its sign-in page. */
async function setUp() {
	const signedIn = await owner();
	const { context, workspaceId } = signedIn;
	await useIncluded(context);
	const saved = await context.request.put(at(workspaceId, "/logins"), { data: LOGIN });
	expect(saved.status(), await saved.text()).toBe(200);
	const listed = await context.request.put(at(workspaceId, "/hosts"), {
		data: { hosts: ["accounts.example.com"] },
	});
	expect(listed.status(), await listed.text()).toBe(200);
	const synthetic = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
		data: { isolation: fenced(workspaceId, ["accounts.example.com"]), page: `${ACCOUNTS}/signin` },
	});
	expect(synthetic.status(), await synthetic.text()).toBe(204);
	const started = await context.request.post(at(workspaceId, "/computer/start"));
	expect(started.status(), await started.text()).toBe(200);
	return signedIn;
}

const fillsLogin = (origin: string) =>
	replyToNextWorkersAiTurn({
		deltas: ["Signing in."],
		calls: [{ name: "fill_login", arguments: { origin }, id: "call_fill" }],
	});

const says = (text: string) => replyToNextWorkersAiTurn({ deltas: [text] });

async function turnFor({ context, workspaceId, botId }: Owner, message: string) {
	const stored = await botStored(context, workspaceId, botId);
	return Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.find((turn) => turn.message === message);
}

async function fills({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/__test/computer/control/fills"));
	expect(response.status()).toBe(200);
	return (await response.json()) as unknown[];
}

async function approvals({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/approvals"));
	return ((await response.json()) as { approvals: ActionApproval[] }).approvals;
}

async function requests(accountId: string) {
	return (await workersAiConversations(accountId)).map((said) =>
		said.map((each) => `${each.role}: ${each.text}`).join("\n"),
	);
}

describe("a bot filling a saved login", () => {
	it("asks the owner first, fills it once they approve, and never shows it to the model", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Sign in to my accounts page";
		try {
			await fillsLogin(ACCOUNTS);
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("paused");
			const [asked] = await approvals(signedIn);
			expect(asked).toMatchObject({
				status: "pending",
				action: { kind: "fill-login", origin: ACCOUNTS },
			});
			// The built-in Ask first rule decided: no reviewer was asked.
			expect(await requests(accountId)).toHaveLength(1);

			await fillsLogin(ACCOUNTS);
			await says("Signed in.");
			const decided = await context.request.post(at(workspaceId, `/approvals/${asked?.id}`), {
				data: { decision: "approve", digest: asked?.digest },
			});
			expect(decided.status(), await decided.text()).toBe(200);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");

			expect(await fills(signedIn)).toEqual([LOGIN]);
			const all = await requests(accountId);
			expect(all.at(-1)).toContain("Filled");
			for (const request of all) {
				expect(request).not.toContain(LOGIN.password);
				expect(request).not.toContain(LOGIN.username);
			}
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("tells the model when the owner saved no login for the origin, asking no one", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Sign in to the other site";
		try {
			await fillsLogin("https://other.example.com");
			await says("You haven't saved that login.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect((await requests(accountId)).at(-1)).toContain("saved no login");
			expect(await approvals(signedIn)).toEqual([]);
			expect(await fills(signedIn)).toEqual([]);
		} finally {
			await stop(context, workspaceId);
		}
	});
});
