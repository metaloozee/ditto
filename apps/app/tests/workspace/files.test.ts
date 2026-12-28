import { setTimeout as sleep } from "node:timers/promises";

import type { BrowserContext } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import { signInWithGitHub, gitHubUser, keepSignedIn, newVisitor, open } from "../auth/visitor.ts";
import { computer as standInComputer, computerStatus, reachDeadline } from "../models/computer.ts";
import { addSpecialist, botConversation, owner as botOwner, post } from "../models/owner.ts";
import {
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
} from "../models/workers-ai.ts";
import { fenced } from "./fence.ts";

async function owner() {
	const visitor = await newVisitor();
	await signInWithGitHub(visitor.context, gitHubUser());
	const opened = await visitor.context.request.post("/api/workspaces/open");
	expect(opened.status()).toBe(200);
	const { workspaceId } = (await opened.json()) as { workspaceId: string };
	return { ...visitor, workspaceId };
}

async function seed(
	context: BrowserContext,
	workspaceId: string,
	path: string,
	body: string,
	contentType = "text/plain",
	published: Record<string, string> = {},
) {
	const response = await context.request.put(
		`/api/workspaces/${workspaceId}/__test/files/${path}`,
		{
			data: body,
			headers: {
				"content-type": contentType,
				"x-test-metadata": encodeURIComponent(JSON.stringify(published)),
			},
		},
	);
	expect(response.status()).toBe(204);
}

interface Listed {
	link: string;
	name: string;
	bytes: number;
	publishedAt: string;
	bot: { name: string | null; deleted: boolean };
}

async function listed(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(at(workspaceId, "/files"));
	expect(response.status(), await response.text()).toBe(200);
	return ((await response.json()) as { files: Listed[] }).files;
}

async function read(context: BrowserContext, workspaceId: string, path: string) {
	const response = await context.request.get(`/api/workspaces/${workspaceId}/files/${path}`);
	return {
		status: response.status(),
		contentType: response.headers()["content-type"],
		body: await response.text(),
	};
}

const at = (workspaceId: string, path: string) => `/api/workspaces/${workspaceId}${path}`;

async function start(context: BrowserContext, workspaceId: string) {
	const response = await context.request.post(at(workspaceId, "/computer/start"), {
		timeout: 180_000,
	});
	expect(response.status(), await response.text()).toBe(200);
}

async function stop(context: BrowserContext, workspaceId: string) {
	const response = await context.request.post(at(workspaceId, "/computer/stop"));
	expect(response.status()).toBe(200);
	return (await response.json()) as { computer: string };
}

async function failUploads(context: BrowserContext, workspaceId: string, count: number) {
	const response = await context.request.put(at(workspaceId, "/__test/computer/fail-uploads"), {
		data: { count },
	});
	expect(response.status(), await response.text()).toBe(204);
}

async function lastToldModel(accountId: string) {
	const said = (await workersAiConversations(accountId)).at(-1) ?? [];
	return said.map((each) => `${each.role}: ${each.text}`).join("\n");
}

const PUBLISHED_LINK = /\/api\/workspaces\/[a-z0-9-]+\/files\/published\/[^\s"'),]+/;

describe("a workspace's private files", () => {
	it("refuses another account's file exactly as it refuses a missing one", async () => {
		const alice = await owner();
		keepSignedIn(alice.context);
		const bob = await owner();
		await seed(alice.context, alice.workspaceId, "screenshots/step-1.png", "pixels", "image/png");

		const foreign = await read(bob.context, alice.workspaceId, "screenshots/step-1.png");
		const missingThere = await read(bob.context, alice.workspaceId, "screenshots/step-2.png");
		const missingOwn = await read(bob.context, bob.workspaceId, "screenshots/step-1.png");

		expect(foreign.status).toBe(404);
		expect(foreign).toEqual(missingThere);
		expect(foreign).toEqual(missingOwn);
		await expect(
			read(alice.context, alice.workspaceId, "screenshots/step-1.png"),
		).resolves.toMatchObject({
			status: 200,
			body: "pixels",
		});
	});

	it("refuses a path that escapes the owner's workspace prefix, by traversal or by naming another workspace", async () => {
		const alice = await owner();
		keepSignedIn(alice.context);
		const bob = await owner();
		await seed(alice.context, alice.workspaceId, "published/secret.txt", "alice only");
		await seed(bob.context, bob.workspaceId, "published/secret.txt", "bob's own");
		const missing = await read(bob.context, bob.workspaceId, "published/nothing.txt");
		const escapes = [
			`published/..%2F..%2F${alice.workspaceId}%2Fpublished%2Fsecret.txt`,
			`published/%2e%2e/%2e%2e/${alice.workspaceId}/published/secret.txt`,
			`published/../../../${alice.workspaceId}/files/published/secret.txt`,
			`${alice.workspaceId}/published/secret.txt`,
			`published%2Fsecret.txt`,
			`published/.%2Fsecret.txt`,
			`published/sub%5C..%5C..%5Csecret.txt`,
		];

		for (const path of escapes) {
			const answer = await read(bob.context, bob.workspaceId, path);
			expect(answer.status, path).toBe(404);
			expect(answer.body, path).not.toMatch(/alice only|bob's own/);
		}
		await expect(read(bob.context, bob.workspaceId, escapes[0]!)).resolves.toEqual(missing);
		await expect(read(bob.context, bob.workspaceId, escapes[3]!)).resolves.toEqual(missing);
	});

	it("publishes a bot's task file only once its upload succeeds, and serves it to its owner alone after the computer stops", async () => {
		const { context, workspaceId, botId, accountId } = await botOwner();
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		const report = "region,total\nnorth,6620\nsouth,4127\n";
		try {
			await start(context, workspaceId);
			await failUploads(context, workspaceId, 1);
			const command = `printf 'region,total\\nnorth,6620\\nsouth,4127\\n' > report.csv`;
			await replyToNextWorkersAiTurn({
				account: accountId,
				calls: [{ name: "shell", arguments: { command } }],
			});
			await replyToNextWorkersAiTurn({
				account: accountId,
				deltas: ['{"verdict": "allow", "reason": "It writes a file in its own folder."}'],
			});
			await replyToNextWorkersAiTurn({
				account: accountId,
				calls: [{ name: "publish_file", arguments: { path: "report.csv" } }],
			});
			await replyToNextWorkersAiTurn({
				account: accountId,
				deltas: ["The upload failed, so there is no link yet."],
			});
			await post(context, workspaceId, botId, "Total the regions into report.csv and publish it.");

			const failed = await lastToldModel(accountId);
			expect(failed).toMatch(/not published/i);
			expect(failed).not.toMatch(PUBLISHED_LINK);
			const { log } = await botConversation(context, workspaceId, botId);
			expect(log.map(({ text }) => text).join("\n")).not.toMatch(PUBLISHED_LINK);

			for (const path of ["/etc/shadow", "report.csv"]) {
				await replyToNextWorkersAiTurn({
					account: accountId,
					calls: [{ name: "publish_file", arguments: { path } }],
				});
			}
			await replyToNextWorkersAiTurn({ account: accountId, deltas: ["Published."] });
			await post(context, workspaceId, botId, "Try publishing it again.");
			const retried = await lastToldModel(accountId);
			expect(retried).toContain("There is no file you can read at /etc/shadow.");
			expect(retried).not.toMatch(/root:/);
			const link = PUBLISHED_LINK.exec(retried)?.[0] ?? "";
			expect(link).toContain(`/api/workspaces/${workspaceId}/files/published/`);

			await expect(stop(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
			const opened = await context.request.get(link);
			expect(opened.status()).toBe(200);
			expect(opened.headers()["content-type"]).toBe("text/csv");
			expect(await opened.text()).toBe(report);
			expect(await listed(context, workspaceId)).toEqual([
				{
					link,
					name: "report.csv",
					bytes: report.length,
					publishedAt: expect.any(String),
					bot: { name: "Ditto", deleted: false },
				},
			]);

			const bob = await owner();
			const foreign = await bob.context.request.get(link);
			const missing = await read(bob.context, workspaceId, "published/nothing/report.csv");
			expect(foreign.status()).toBe(404);
			expect(await foreign.text()).toBe(missing.body);
		} finally {
			await stop(context, workspaceId);
		}
	}, 300_000);

	it("publishes nothing from outside the bot's own folder, by traversal, absolute path or symlink", async () => {
		const { context, workspaceId, botId, accountId } = await botOwner();
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		try {
			await start(context, workspaceId);
			const command = [
				"mkdir -p ../other-bot",
				"printf 'other bot' > ../other-bot/secret.txt",
				"printf 'tmp file' > /tmp/secret.txt",
				"ln -s ../other-bot/secret.txt link.txt",
			].join(" && ");
			await replyToNextWorkersAiTurn({
				account: accountId,
				calls: [{ name: "shell", arguments: { command } }],
			});
			await replyToNextWorkersAiTurn({
				account: accountId,
				deltas: ['{"verdict": "allow", "reason": "It writes files for the task."}'],
			});
			const outside = ["../other-bot/secret.txt", "/tmp/secret.txt", "link.txt"];
			for (const path of outside) {
				await replyToNextWorkersAiTurn({
					account: accountId,
					calls: [{ name: "publish_file", arguments: { path } }],
				});
			}
			await replyToNextWorkersAiTurn({
				account: accountId,
				deltas: ["None of them could be published."],
			});
			await post(context, workspaceId, botId, "Publish those three files.");

			const told = await lastToldModel(accountId);
			for (const path of outside) {
				expect(told).toContain(`There is no file you can read at ${path}.`);
			}
			expect(told).not.toMatch(PUBLISHED_LINK);
		} finally {
			await stop(context, workspaceId);
		}
	}, 300_000);

	it("lists every published file newest first, past one storage page, with the name of its bot", async () => {
		const { context, workspaceId } = await owner();
		keepSignedIn(context);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const older = Array.from({ length: 101 }, (_, index) => `a-${index}/old.txt`);
		for (let from = 0; from < older.length; from += 20) {
			await Promise.all(
				older.slice(from, from + 20).map((path) =>
					seed(context, workspaceId, `published/${path}`, "old", "text/plain", {
						bot: writer,
						publishedAt: "2026-12-01T09:00:00.000Z",
					}),
				),
			);
		}
		const publish = (path: string, published: Record<string, string>) =>
			seed(context, workspaceId, `published/${path}`, "new", "text/plain", published);
		await publish("z-1/Q3%20r%C3%A9sum%C3%A9.txt", {
			bot: "bot-gone",
			botName: "Zoé",
			publishedAt: "2026-12-03T09:00:00.000Z",
		});
		await publish("0-1/unnamed.txt", {
			bot: "bot-gone",
			publishedAt: "2026-12-02T09:00:00.000Z",
		});
		await seed(context, workspaceId, "screenshots/step-1.png", "pixels", "image/png");

		const files = await listed(context, workspaceId);

		expect(files).toHaveLength(103);
		expect(files.slice(0, 3)).toMatchObject([
			{ name: "Q3 résumé.txt", bytes: 3, bot: { name: "Zoé", deleted: true } },
			{ name: "unnamed.txt", bot: { name: null, deleted: true } },
			{ name: "old.txt", bot: { name: "Writer", deleted: false } },
		]);
		expect((await context.request.get(files[0]!.link)).status()).toBe(200);
	});

	it("deletes a file for its owner alone, at once, and quietly when it is already gone", async () => {
		const alice = await owner();
		keepSignedIn(alice.context);
		const bob = await owner();
		keepSignedIn(bob.context);
		await seed(alice.context, alice.workspaceId, "published/p-1/launch.md", "draft");
		await seed(alice.context, alice.workspaceId, "published/p-2/launch.md", "final");
		await seed(alice.context, alice.workspaceId, "home/bot-1.tar.gz", "backup");
		const remove = (context: BrowserContext, path: string) =>
			context.request.delete(at(alice.workspaceId, `/files/${path}`));

		expect((await bob.context.request.get(at(alice.workspaceId, "/files"))).status()).toBe(404);
		expect((await remove(bob.context, "published/p-1/launch.md")).status()).toBe(404);
		expect(await listed(bob.context, bob.workspaceId)).toEqual([]);
		expect(await listed(alice.context, alice.workspaceId)).toHaveLength(2);

		expect((await remove(alice.context, "published/p-1/launch.md")).status()).toBe(204);
		expect((await read(alice.context, alice.workspaceId, "published/p-1/launch.md")).status).toBe(
			404,
		);
		expect((await remove(alice.context, "published/p-1/launch.md")).status()).toBe(204);
		expect((await listed(alice.context, alice.workspaceId)).map(({ link }) => link)).toEqual([
			at(alice.workspaceId, "/files/published/p-2/launch.md"),
		]);

		expect((await remove(alice.context, "home/bot-1.tar.gz")).status()).toBe(404);
		expect((await read(alice.context, alice.workspaceId, "home/bot-1.tar.gz")).status).toBe(200);
	});

	it("keeps the last file list and offers a retry when a refresh fails", async () => {
		const { context, workspaceId } = await owner();
		keepSignedIn(context);
		await seed(context, workspaceId, "published/p-1/launch.md", "draft");
		const page = await context.newPage();
		await open(page, "/?panel=computer");
		const panel = page.getByRole("region", { name: "Published files" });
		const file = panel.getByRole("link", { name: "launch.md" });
		await file.waitFor();

		await page.route(at(workspaceId, "/files"), (route) => route.fulfill({ status: 503 }), {
			times: 1,
		});
		await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		const alert = panel.getByRole("alert");
		await alert.waitFor({ timeout: 5000 });
		expect(await file.isVisible()).toBe(true);
		await seed(context, workspaceId, "published/p-2/prices.md", "prices");
		await alert.getByRole("button", { name: "Try again" }).click();
		await panel.getByRole("link", { name: "prices.md" }).waitFor();
		expect(await alert.count()).toBe(0);
	});

	it("says a file was deleted wherever the conversation or the task named it", async () => {
		const signedIn = await botOwner();
		const { context, workspaceId, botId, accountId } = signedIn;
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		await addSpecialist(context, workspaceId, "Writer");
		await standInComputer(context, workspaceId, [], { "launch.md": "draft", "prices.md": "40" });
		const replies = (bot: string, reply: Parameters<typeof replyToNextTurnOf>[1]) =>
			replyToNextTurnOf(bot, reply, accountId);
		await replies("Ditto", {
			calls: [
				{
					name: "assign_task",
					arguments: { bot: "Writer", title: "Ship the post", brief: "Publish both files." },
				},
			],
		});
		await replies("Ditto", { deltas: ["Writer is on it."] });
		for (const path of ["launch.md", "prices.md"]) {
			await replies("Writer", { calls: [{ name: "publish_file", arguments: { path } }] });
		}
		await replies("Writer", { deltas: ["Both are published."] });
		await replies("Ditto", {
			calls: [{ name: "check_result", arguments: { accept: true } }],
		});
		await replies("Ditto", { deltas: ["The post is out."] });
		await post(context, workspaceId, botId, "Ship the post today");

		const page = await context.newPage();
		await open(page, "/?panel=computer");
		const named = page.getByRole("list", { name: "Published files" });
		await named.getByRole("link", { name: "Download launch.md" }).first().waitFor();

		const panel = page.getByRole("region", { name: "Published files" });
		await panel.getByText(/^Writer · 5 B · /).waitFor();
		await panel.getByRole("button", { name: "More for launch.md" }).click();
		await page.getByRole("menuitem", { name: "Delete…" }).click();
		await panel.getByRole("button", { name: "Delete file" }).click();
		await page.getByText("launch.md is deleted").waitFor();

		const saysDeleted = async () => {
			await named.getByText("launch.md · Deleted").first().waitFor();
			expect(await named.getByRole("link", { name: /launch\.md/ }).count()).toBe(0);
			await named.getByRole("link", { name: "Download prices.md" }).first().waitFor();
		};
		await saysDeleted();
		await page
			.getByRole("button", { name: /^Writer/ })
			.first()
			.click();
		await page.getByRole("region", { name: "Conversation with Writer" }).waitFor();
		await saysDeleted();
		await page.reload({ waitUntil: "networkidle" });
		await saysDeleted();

		const prices = (await listed(context, workspaceId)).find(({ name }) => name === "prices.md");
		expect((await context.request.delete(prices!.link)).status()).toBe(204);
		await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		await named.getByText("prices.md · Deleted").first().waitFor();
	}, 60_000);
});

describe("the bots' folders when the computer reaches its deadline (#208)", () => {
	async function team() {
		const signedIn = await botOwner();
		const { context, workspaceId } = signedIn;
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const instance = async (answers: Record<string, unknown> = {}) => {
			const scripted = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
				data: { isolation: fenced(workspaceId), ...answers },
			});
			expect(scripted.status(), await scripted.text()).toBe(204);
		};
		const saved = async (bot: string) =>
			(await read(context, workspaceId, `home/${bot}.tar.gz`)).body;
		await instance();
		await start(context, workspaceId);
		return { ...signedIn, writer, instance, saved };
	}

	it("are saved first, and nothing is said about them", async () => {
		const { context, workspaceId, botId, writer, instance, saved } = await team();
		await instance({ workingFiles: { [botId]: "plan", [writer]: "draft" } });
		await reachDeadline(context, workspaceId);
		const status = await computerStatus(context, workspaceId);
		expect(status).toMatchObject({ computer: "stopped" });
		expect(status).not.toHaveProperty("filesUnsaved");
		expect([await saved(botId), await saved(writer)]).toEqual(["plan", "draft"]);
	});

	it("don't hold up the stop when saving runs out of time, and the status names whose weren't saved until a deadline stop saves them", async () => {
		const { context, workspaceId, botId, writer, instance, saved } = await team();
		try {
			await instance({ workingFiles: { [botId]: "plan 1", [writer]: "draft 1" } });
			await stop(context, workspaceId);
			await start(context, workspaceId);
			await instance({
				workingFiles: { [botId]: "plan 2", [writer]: "draft 2" },
				holdsBackups: true,
			});
			const began = Date.now();
			await reachDeadline(context, workspaceId);
			expect(Date.now() - began).toBeLessThan(20_000);
			const lost = await computerStatus(context, workspaceId);
			expect(lost).toMatchObject({
				computer: "stopped",
				filesUnsaved: { stoppedAt: expect.any(String), bots: [botId, writer] },
			});
			expect([await saved(botId), await saved(writer)]).toEqual(["plan 1", "draft 1"]);

			expect((await context.request.post(at(workspaceId, "/__test/evict"))).status()).toBe(204);
			await instance();
			await start(context, workspaceId);
			expect(await computerStatus(context, workspaceId)).toMatchObject({
				computer: "running",
				filesUnsaved: lost.filesUnsaved,
			});

			await instance({ workingFiles: { [writer]: "draft 3" }, failsBackups: [botId] });
			await reachDeadline(context, workspaceId);
			expect((await computerStatus(context, workspaceId)).filesUnsaved?.bots).toEqual([botId]);
			expect(await saved(writer)).toBe("draft 3");

			await instance();
			await start(context, workspaceId);
			await reachDeadline(context, workspaceId);
			expect(await computerStatus(context, workspaceId)).not.toHaveProperty("filesUnsaved");
		} finally {
			await stop(context, workspaceId);
		}
	}, 90_000);

	it("don't hold up an owner who switches the computer off while they are being saved", async () => {
		const { context, workspaceId, botId, instance } = await team();
		await instance({ workingFiles: { [botId]: "plan" }, holdsBackups: true });
		const due = await context.request.post(
			at(workspaceId, "/__test/computer/expire-lifetime?in=1"),
		);
		expect(due.status()).toBe(204);
		await sleep(3_000);
		const began = Date.now();
		await expect(stop(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
		expect(Date.now() - began).toBeLessThan(4_000);

		await instance();
		await start(context, workspaceId);
		await sleep(9_000);
		expect(await computerStatus(context, workspaceId)).toMatchObject({ computer: "running" });
		await stop(context, workspaceId);
	}, 60_000);
});
