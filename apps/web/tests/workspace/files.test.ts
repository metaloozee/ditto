import { setTimeout as sleep } from "node:timers/promises";

import type { BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { TaskView } from "../../src/workspace-rpc.ts";
import { SESSION_EXPIRES_IN } from "../auth/setup.ts";
import { continueWithGitHub, gitHubUser, keepSignedIn, newVisitor } from "../auth/visitor.ts";
import {
	addSpecialist,
	botConversation,
	botStored,
	evictBot,
	messages,
	owner as botOwner,
	post,
} from "../models/owner.ts";
import {
	forgetModelWork,
	forgetScriptedReplies,
	releaseWorkersAiTurn,
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
} from "../models/workers-ai.ts";

/** A visitor signed in with GitHub who has opened their personal workspace. */
async function owner() {
	const visitor = await newVisitor();
	await continueWithGitHub(visitor.page, gitHubUser());
	const opened = await visitor.context.request.post("/api/workspaces/open");
	expect(opened.status()).toBe(200);
	const { workspaceId } = (await opened.json()) as { workspaceId: string };
	return { ...visitor, workspaceId };
}

/** Test stage only: writes an object into the owner's own workspace, as #20 and #21 will. */
async function seed(
	context: BrowserContext,
	workspaceId: string,
	path: string,
	body: string,
	contentType = "text/plain",
) {
	const response = await context.request.put(
		`/api/workspaces/${workspaceId}/__test/files/${path}`,
		{
			data: body,
			headers: { "content-type": contentType },
		},
	);
	expect(response.status()).toBe(204);
}

/** Requests a file with only the visitor's cookies. `path` is sent exactly as written. */
async function read(context: BrowserContext, workspaceId: string, path: string) {
	const response = await context.request.get(`/api/workspaces/${workspaceId}/files/${path}`);
	return {
		status: response.status(),
		contentType: response.headers()["content-type"],
		body: await response.text(),
	};
}

const at = (workspaceId: string, path: string) => `/api/workspaces/${workspaceId}${path}`;

/** Starts the owner's real computer, whose files are on an actual disk. */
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

/** Test stage only: makes the next `count` uploads of a published file to R2 fail. */
async function failUploads(context: BrowserContext, workspaceId: string, count: number) {
	const response = await context.request.put(at(workspaceId, "/__test/computer/fail-uploads"), {
		data: { count },
	});
	expect(response.status(), await response.text()).toBe(204);
}

/** What the model was told last: the newest request billed to `accountId`, as one text. */
async function lastToldModel(accountId: string) {
	const said = (await workersAiConversations(accountId)).at(-1) ?? [];
	return said.map((each) => `${each.role}: ${each.text}`).join("\n");
}

/** What Researcher's model was told last, the pages it read included. */
async function lastToldResearcher(accountId: string) {
	const said = (await workersAiConversations(accountId))
		.filter((each) => each.some(({ text }) => text.includes("You are Researcher,")))
		.at(-1);
	return (said ?? []).map(({ text }) => text).join("\n");
}

/** The chips of the files the bot published, as the conversation shows them. */
const publishedFiles = (page: Page) =>
	messages(page).getByRole("list", { name: "Published files" });

const PUBLISHED_LINK = /\/api\/workspaces\/[a-z0-9-]+\/files\/published\/[^\s"'),]+/;

describe("a workspace's private files", () => {
	it("serves a seeded published file to its owner", async () => {
		const { context, workspaceId } = await owner();
		await seed(
			context,
			workspaceId,
			"published/report/summary.md",
			"# Q3 summary",
			"text/markdown",
		);

		await expect(read(context, workspaceId, "published/report/summary.md")).resolves.toEqual({
			status: 200,
			contentType: "text/markdown",
			body: "# Q3 summary",
		});
	});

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

	it("refuses a file without a session or with an expired one", async () => {
		const alice = await owner();
		await seed(alice.context, alice.workspaceId, "home/backup-1.tar", "home");
		const { context: signedOut } = await newVisitor();

		await expect(read(signedOut, alice.workspaceId, "home/backup-1.tar")).resolves.toMatchObject({
			status: 401,
		});
		await sleep((SESSION_EXPIRES_IN + 1) * 1000);
		await expect(
			read(alice.context, alice.workspaceId, "home/backup-1.tar"),
		).resolves.toMatchObject({
			status: 401,
		});
	}, 60_000);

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
		const alice = await botOwner();
		const { context, workspaceId, botId, accountId } = alice;
		await useIncluded(context);
		const report = "region,total\nnorth,6620\nsouth,4127\n";
		try {
			await start(context, workspaceId);
			await failUploads(context, workspaceId, 1);
			// The task's output, written by the bot's own command on the computer.
			const command = `printf 'region,total\\nnorth,6620\\nsouth,4127\\n' > report.csv`;
			await replyToNextWorkersAiTurn({ calls: [{ name: "shell", arguments: { command } }] });
			await replyToNextWorkersAiTurn({
				deltas: ['{"verdict": "allow", "reason": "It writes a file in its own folder."}'],
			});
			await replyToNextWorkersAiTurn({
				calls: [{ name: "publish_file", arguments: { path: "report.csv" } }],
			});
			await replyToNextWorkersAiTurn({ deltas: ["The upload failed, so there is no link yet."] });
			await post(context, workspaceId, botId, "Total the regions into report.csv and publish it.");

			// The failed upload acknowledged nothing: the model has no link, so neither has the owner.
			const failed = await lastToldModel(accountId);
			expect(failed).toMatch(/not published/i);
			expect(failed).not.toMatch(PUBLISHED_LINK);
			const { log } = await botConversation(context, workspaceId, botId);
			expect(log.map(({ text }) => text).join("\n")).not.toMatch(PUBLISHED_LINK);
			// Nor a chip: the reloaded conversation shows the failed turn's reply and no file under it.
			const { page } = alice;
			await page.reload();
			await expect
				.poll(() => messages(page).textContent(), { timeout: 15_000 })
				.toContain("there is no link yet");
			expect(await publishedFiles(page).count()).toBe(0);

			// Publishing reads only what the bot's own commands could: root's files stay out.
			for (const path of ["/etc/shadow", "report.csv"]) {
				await replyToNextWorkersAiTurn({ calls: [{ name: "publish_file", arguments: { path } }] });
			}
			await replyToNextWorkersAiTurn({ deltas: ["Published."] });
			await post(context, workspaceId, botId, "Try publishing it again.");
			const retried = await lastToldModel(accountId);
			expect(retried).toContain("There is no file you can read at /etc/shadow.");
			expect(retried).not.toMatch(/root:/);
			const link = PUBLISHED_LINK.exec(retried)?.[0] ?? "";
			expect(link).toContain(`/api/workspaces/${workspaceId}/files/published/`);

			// Its turn keeps the file: after a reload one chip opens the link, and its icon downloads it.
			await page.reload();
			await expect.poll(() => publishedFiles(page).count(), { timeout: 15_000 }).toBe(1);
			const chip = publishedFiles(page).getByRole("link", { name: /^report\.csv/ });
			await expect.poll(() => chip.getAttribute("href")).toBe(link);
			expect(await chip.textContent()).toContain("report.csv · 35 B");
			const download = publishedFiles(page).getByRole("link", { name: "Download report.csv" });
			expect(await download.getAttribute("href")).toBe(link);

			// The link outlives the computer: its bytes are in R2, not on the disk.
			await expect(stop(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
			const opened = await context.request.get(link);
			expect(opened.status()).toBe(200);
			expect(opened.headers()["content-type"]).toBe("text/csv");
			expect(await opened.text()).toBe(report);

			const bob = await owner();
			const foreign = await bob.context.request.get(link);
			const missing = await read(bob.context, workspaceId, "published/nothing/report.csv");
			expect(foreign.status()).toBe(404);
			expect(await foreign.text()).toBe(missing.body);
		} finally {
			await stop(context, workspaceId);
		}
	}, 300_000);

	it("gives a task the file its bot published, for its owner to open once the computer stops", async () => {
		const alice = await botOwner();
		const { context, workspaceId, botId, accountId, page } = alice;
		await useIncluded(context);
		await addSpecialist(context, workspaceId, "Writer");
		const tasks = async () => {
			const response = await context.request.get(at(workspaceId, "/tasks"));
			return ((await response.json()) as { tasks: TaskView[] }).tasks;
		};
		const updates = messages(page).getByRole("article", { name: "Update from Writer" });
		const writerPublishes = () =>
			replyToNextTurnOf("Writer", {
				calls: [{ name: "publish_file", arguments: { path: "report.csv" } }],
			});
		const assigns = async (title: string, required: Record<string, unknown> = {}) => {
			const brief = "Write report.csv and publish it.";
			const order = { bot: "Writer", title, brief, ...required };
			await replyToNextTurnOf("Ditto", { calls: [{ name: "assign_task", arguments: order }] });
			await replyToNextTurnOf("Ditto", { deltas: ["Writer is on it."] });
		};
		try {
			await start(context, workspaceId);
			await failUploads(context, workspaceId, 1);
			await assigns("First report");
			const command = `printf 'region,total\\nnorth,6620\\n' > report.csv`;
			await replyToNextTurnOf("Writer", { calls: [{ name: "shell", arguments: { command } }] });
			await replyToNextWorkersAiTurn({
				deltas: ['{"verdict": "allow", "reason": "It writes a file in its own folder."}'],
				match: "You review one action",
			});
			await writerPublishes();
			await replyToNextTurnOf("Writer", { deltas: ["I wrote it, but the upload failed."] });
			await replyToNextTurnOf("Ditto", { deltas: ["There is no file yet."] });
			await page.reload();
			await post(context, workspaceId, botId, "Report the totals");

			// A failed upload leaves the result with no file, for Ditto and the owner alike.
			await messages(page).getByText("There is no file yet.").waitFor({ timeout: 60_000 });
			expect(await tasks()).toMatchObject([{ waitsFor: { kind: "check" }, files: [] }]);
			expect(await lastToldModel(accountId)).toContain("No file was published for the task.");
			expect(await lastToldModel(accountId)).not.toMatch(PUBLISHED_LINK);
			expect(await publishedFiles(page).count()).toBe(0);

			const columns = ["region", "total"];
			await assigns("Second report", { files: [{ name: "report.csv", columns, rows: 1 }] });
			await writerPublishes();
			await replyToNextTurnOf("Writer", { deltas: ["Published it."] });
			await replyToNextTurnOf("Ditto", {
				calls: [{ name: "check_result", arguments: { accept: true } }],
			});
			await replyToNextTurnOf("Ditto", { deltas: ["The file is here, and checked."] });
			await post(context, workspaceId, botId, "Try again");
			await messages(page).getByText("The file is here").waitFor({ timeout: 60_000 });
			const [, second] = await tasks();
			expect(second).toMatchObject({
				state: "completed",
				files: [{ name: "report.csv", bytes: 24 }],
			});
			const link = second?.files[0]?.link ?? "";
			expect(link).toMatch(PUBLISHED_LINK);
			expect(await lastToldModel(accountId)).toContain(link);
			await expect.poll(() => updates.last().textContent()).toContain("Checked by Ditto.");
			const chip = updates.last().getByRole("link", { name: /^report\.csv/ });
			expect(await chip.getAttribute("href")).toBe(link);

			await expect(stop(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
			const opened = await context.request.get(link);
			expect(opened.status()).toBe(200);
			expect(await opened.text()).toBe("region,total\nnorth,6620\n");
			const bob = await owner();
			expect((await bob.context.request.get(link)).status()).toBe(404);
		} finally {
			// What a failure left queued or held would answer the next test's bots.
			try {
				await forgetModelWork();
			} finally {
				await stop(context, workspaceId);
			}
		}
	}, 300_000);

	it("delivers one verified file from a public site, through restarts and a stopped computer", async () => {
		const { context, workspaceId, botId, page, accountId } = await botOwner();
		await useIncluded(context);
		const researcher = await addSpecialist(context, workspaceId, "Researcher");
		const host = "example.com";
		// It adds to the file, so a second run would show in what the owner opens.
		const command = `printf 'title,source\\nExample Domain,https://${host}/\\n' >> sources.csv`;
		const tasks = async () => {
			const response = await context.request.get(at(workspaceId, "/tasks"));
			return ((await response.json()) as { tasks: TaskView[] }).tasks;
		};
		const turns = async (bot: string) =>
			Object.entries(await botStored(context, workspaceId, bot))
				.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
				.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
		const statuses = async (bot: string) => (await turns(bot)).map(({ status }) => status);
		const sent = async () => {
			const response = await context.request.get(
				at(workspaceId, "/__test/computer/stored?prefix=dispatch:"),
			);
			return Object.keys((await response.json()) as Record<string, unknown>);
		};
		const hook = async (path: string, data: unknown) => {
			const set = await context.request.put(at(workspaceId, `/__test/${path}`), { data });
			expect(set.status()).toBe(204);
		};
		const evictWorkspace = async () => {
			const evicted = await context.request.post(at(workspaceId, "/__test/evict"));
			expect(evicted.status()).toBe(204);
		};
		const calls = (name: string, args: Record<string, unknown>) =>
			replyToNextTurnOf("Researcher", { calls: [{ name, arguments: args }] });
		const slow = <T>(get: () => Promise<T>) => expect.poll(get, { timeout: 90_000 });
		try {
			// The Workspace restarts with the task written down and its bot not told yet.
			await hook("tell-fails", { count: 1_000 });
			const order = {
				bot: "Researcher",
				title: "List the source",
				brief: `Open https://${host}/ and list its title and address in sources.csv.`,
				files: [{ name: "sources.csv", columns: ["title", "source"], rows: 1 }],
				criteria: ["It gives the page's own title."],
			};
			await replyToNextTurnOf("Ditto", { calls: [{ name: "assign_task", arguments: order }] });
			await replyToNextTurnOf("Ditto", { deltas: ["Researcher is on it."] });
			await page.reload();
			await post(context, workspaceId, botId, `List the title of ${host} in a CSV file`);
			await messages(page).getByText("Researcher is on it.").waitFor();
			expect((await tasks()).map(({ state }) => state)).toEqual(["pending"]);
			expect(await turns(researcher)).toEqual([]);
			await calls("open_page", { url: `https://${host}/` });
			await evictWorkspace();

			// The site isn't approved yet, which the stopped computer finds out by starting.
			await slow(async () => (await tasks())[0]?.waitsFor).toEqual({ kind: "site", host });
			await expect.poll(() => statuses(researcher)).toEqual(["paused"]);
			const [given] = await turns(researcher);
			await calls("use_screen", { action: "navigate", url: `https://${host}/` });
			await calls("use_screen", { action: "read" });
			await calls("shell", { command });
			await replyToNextWorkersAiTurn({ deltas: ["Not sure."], match: "You review one action" });
			const allowed = await context.request.post(
				at(workspaceId, `/site-requests/${given?.id}/${host}`),
				{ data: { kind: "site" } },
			);
			expect(allowed.status(), await allowed.text()).toBe(200);
			await slow(async () => (await tasks())[0]?.waitsFor?.kind).toBe("approval");
			await expect.poll(() => statuses(researcher)).toEqual(["paused"]);
			expect(await lastToldResearcher(accountId)).toMatch(/This domain is for use in/);
			const [asked] = (await tasks())[0]?.approvals ?? [];

			// Both restart on the pending approval: it is the same one question, and nothing ran.
			await evictBot(context, workspaceId, researcher);
			await evictWorkspace();
			await hook("lose-acks", { of: ["proposal", "result"] });
			await sleep(3_000);
			expect(await tasks()).toMatchObject([
				{
					waitsFor: { kind: "approval", id: asked?.id },
					approvals: [{ id: asked?.id, status: "pending", action: { command } }],
					actions: [],
				},
			]);
			expect(await sent()).toEqual([]);

			// The owner answers in Ditto's conversation. The computer stops once the command ran.
			await calls("shell", { command });
			await replyToNextTurnOf("Researcher", {
				deltas: ["It is written."],
				hold: true,
				calls: [{ name: "publish_file", arguments: { path: "sources.csv" } }],
			});
			const card = page.getByRole("region", { name: "Approval request" });
			expect(await card.count()).toBe(1);
			await card.getByRole("button", { name: "Allow once" }).click();
			await slow(async () => (await turns(researcher))[0]?.reply).toContain("It is written.");
			await expect(stop(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
			await replyToNextTurnOf("Researcher", { deltas: ["The page's title is in the file."] });
			const findings = [{ criterion: 1, met: true, quote: "Example Domain" }];
			await replyToNextTurnOf("Ditto", {
				calls: [{ name: "check_result", arguments: { accept: true, findings } }],
			});
			await replyToNextTurnOf("Ditto", { deltas: ["Your list is ready."] });
			await releaseWorkersAiTurn(accountId);
			await slow(async () => (await tasks())[0]?.state).toBe("completed");
			await messages(page).getByText("Your list is ready.").waitFor();

			// Until what was lost has been told again: one task, one decision, one run, one wake-up.
			await sleep(6_000);
			const lost = await context.request.get(at(workspaceId, "/__test/lose-acks"));
			expect(await lost.json()).toEqual({ of: [] });
			const done = await tasks();
			expect(done).toMatchObject([
				{
					state: "completed",
					notices: [{ state: "assigned" }, { state: "waiting" }, { state: "completed" }],
					approvals: [{ id: asked?.id, status: "used" }],
					actions: [{ command, outcome: "confirmed", exit: 0 }],
				},
			]);
			expect(await sent()).toHaveLength(1);
			expect(await statuses(researcher)).toEqual(["completed"]);
			expect((await turns(botId)).map(({ reply }) => reply)).toEqual([
				"Researcher is on it.",
				"Your list is ready.",
			]);
			const updates = messages(page).getByRole("article", { name: "Update from Researcher" });
			expect(await updates.filter({ hasText: "Took on List the source" }).count()).toBe(1);
			expect(await updates.filter({ hasText: "Checked by Ditto" }).count()).toBe(1);

			// The file is the owner's to open once the computer is off.
			await expect(stop(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
			const chip = updates.last().getByRole("link", { name: /^sources\.csv/ });
			const opened = await context.request.get((await chip.getAttribute("href")) ?? "");
			expect(opened.status()).toBe(200);
			expect(await opened.text()).toBe(`title,source\nExample Domain,https://${host}/\n`);
			expect(await forgetScriptedReplies()).toBe(0);
		} finally {
			// A held reply too: a failure before it was released leaves it waiting.
			try {
				await forgetModelWork();
			} finally {
				await stop(context, workspaceId);
			}
		}
	}, 300_000);

	it("keeps a cancelled task's file once the computer stops, and stops its child's command", async () => {
		const { context, workspaceId, botId, page, accountId } = await botOwner();
		await useIncluded(context);
		await addSpecialist(context, workspaceId, "Writer");
		const checker = await addSpecialist(context, workspaceId, "Checker");
		const runs = async (bot: string, command: string) => {
			await replyToNextTurnOf(bot, { calls: [{ name: "shell", arguments: { command } }] });
			await replyToNextWorkersAiTurn({
				deltas: ['{"verdict": "allow", "reason": "It works in its own folder."}'],
				match: "You review one action",
			});
		};
		const assigns = async (bot: string, to: string, title: string) => {
			const order = { bot: to, title, brief: `Please: ${title}` };
			await replyToNextTurnOf(bot, { calls: [{ name: "assign_task", arguments: order }] });
		};
		const tasks = async () => {
			const response = await context.request.get(at(workspaceId, "/tasks"));
			return ((await response.json()) as { tasks: TaskView[] }).tasks;
		};
		try {
			await start(context, workspaceId);
			await assigns("Ditto", "Writer", "Report the totals");
			await replyToNextTurnOf("Ditto", { deltas: ["Writer is on it."] });
			await runs("Writer", `printf 'region,total\\nnorth,6620\\n' > report.csv`);
			await replyToNextTurnOf("Writer", {
				calls: [{ name: "publish_file", arguments: { path: "report.csv" } }],
			});
			await assigns("Writer", "Checker", "Check the totals");
			await replyToNextTurnOf("Writer", { deltas: ["Checker has it."] });
			// Longer than the test: only cancelling ends it.
			const late = "sleep 540 && touch late.txt";
			await runs("Checker", late);
			await page.reload();
			await post(context, workspaceId, botId, "Report the totals");

			const started = async () => {
				const response = await context.request.get(
					at(workspaceId, "/__test/computer/stored?prefix=dispatch:"),
				);
				const sent = Object.values(
					(await response.json()) as Record<string, { action: { command: string }; job?: string }>,
				);
				return sent.find(({ action, job }) => action.command === late && job)?.job;
			};
			await expect.poll(started, { timeout: 60_000 }).toBeTruthy();
			// The runner's own record: still running when the owner cancels.
			const job = await started();
			const running = await context.request.get(
				at(
					workspaceId,
					`/__test/computer/job?${new URLSearchParams({ bot: checker, job: job ?? "" })}`,
				),
			);
			expect(await running.json()).toMatchObject({ state: "running" });
			await expect
				.poll(async () => (await tasks())[0], { timeout: 15_000 })
				.toMatchObject({ waitsFor: { kind: "subtasks" }, files: [{ name: "report.csv" }] });
			const [open] = await tasks();

			await page.getByRole("button", { name: /^Writer is/ }).click();
			await page.getByRole("button", { name: "Cancel task" }).click();
			const asked = page.getByRole("region", { name: "Cancel Report the totals" });
			await asked.getByText("Published files stay.").waitFor();
			await asked.getByRole("button", { name: "Cancel task" }).click();

			await expect
				.poll(async () => (await tasks())[0], { timeout: 15_000 })
				.toMatchObject({
					state: "cancelled",
					subtasks: [{ state: "cancelled" }],
					actions: [{ command: late, outcome: "stopped" }],
				});
			const notice = messages(page)
				.getByRole("article", { name: "Update from Writer" })
				.filter({ hasText: "Stopped, because you cancelled" });
			const chip = notice.getByRole("link", { name: /^report\.csv/ });
			const link = open?.files[0]?.link ?? "";
			expect(await chip.getAttribute("href")).toBe(link);

			await expect(stop(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
			const opened = await context.request.get(link);
			expect(opened.status()).toBe(200);
			expect(await opened.text()).toBe("region,total\nnorth,6620\n");
			const asking = (await workersAiConversations(accountId)).length;
			await sleep(6_000);
			expect((await workersAiConversations(accountId)).length).toBe(asking);
			expect(await forgetScriptedReplies()).toBe(0);
		} finally {
			// A held reply too: a failure before it was released leaves it waiting.
			try {
				await forgetModelWork();
			} finally {
				await stop(context, workspaceId);
			}
		}
	}, 300_000);

	it("rejects an invalid publication path without starting the computer", async () => {
		const { context, workspaceId, botId, accountId } = await botOwner();
		await useIncluded(context);
		await replyToNextWorkersAiTurn({
			calls: [{ name: "publish_file", arguments: { path: "../other-bot/report.txt" } }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["No file."] });
		await post(context, workspaceId, botId, "Publish the requested output.");
		const state = await context.request.get(`/api/workspaces/${workspaceId}/computer`);
		expect(await state.json()).toMatchObject({ computer: "stopped" });
		expect(await lastToldModel(accountId)).toContain(
			"There is no file you can read at ../other-bot/report.txt.",
		);
	});

	it("publishes nothing from outside the bot's own folder, by traversal, absolute path or symlink", async () => {
		const { context, workspaceId, botId, accountId } = await botOwner();
		await useIncluded(context);
		try {
			await start(context, workspaceId);
			// Files the shell user can read, outside the bot's folder: another bot's, and /tmp's.
			const command = [
				"mkdir -p ../other-bot",
				"printf 'other bot' > ../other-bot/secret.txt",
				"printf 'tmp file' > /tmp/secret.txt",
				"ln -s ../other-bot/secret.txt link.txt",
			].join(" && ");
			await replyToNextWorkersAiTurn({ calls: [{ name: "shell", arguments: { command } }] });
			await replyToNextWorkersAiTurn({
				deltas: ['{"verdict": "allow", "reason": "It writes files for the task."}'],
			});
			const outside = ["../other-bot/secret.txt", "/tmp/secret.txt", "link.txt"];
			for (const path of outside) {
				await replyToNextWorkersAiTurn({ calls: [{ name: "publish_file", arguments: { path } }] });
			}
			await replyToNextWorkersAiTurn({ deltas: ["None of them could be published."] });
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
});
