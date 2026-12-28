import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { TestProject } from "vite-plus/test/node";

import { COMPOSIO_API_KEY } from "./fake-composio.ts";
import { GITHUB_APP } from "./fake-github-app.ts";
import { startFakeUpstream } from "./fake-upstream.ts";

declare module "vite-plus/test" {
	export interface ProvidedContext {
		appUrl: string;
		upstreamUrl: string;
		stageLog: string;
	}
}

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const APP_URL = "http://localhost:1338";
export const SESSION_EXPIRES_IN = 6;
export const CODE_EXPIRES_IN = 10;
export const CODE_RESEND_IN = 3;
export const COMPUTER_IDLE_SECONDS = 30;
export const COMPUTER_CHECKPOINT_SECONDS = 10;
export const COMPUTER_LIFETIME_SECONDS = 75;
export const COMPUTER_MAX_LIFETIME_SECONDS = 180;
export const SCREEN_WAIT_SECONDS = 10;
export const CREDENTIALS_ENCRYPTION_KEY = "test-only-credentials-key-not-for-any-real-stage";

export const OPERATOR_KEY = "sk-oc-MARKER-operators-own-key";
const OPERATOR_MODELS = [
	{ id: "studio-large", name: "Studio Large" },
	{ id: "studio-small", name: "Studio Small" },
].map((model) => ({
	...model,
	contextWindow: 128_000,
	maxTokens: 8_000,
	prices: { input: 0.5, cachedInput: 0.05, output: 2 },
}));

async function waitForApp(exited: Promise<number | null>) {
	const deadline = Date.now() + 180_000;
	while (Date.now() < deadline) {
		const ready = await fetch(`${APP_URL}/sign-in`).then(
			(r) => r.ok,
			() => false,
		);
		if (ready) return;
		const code = await Promise.race([exited, new Promise((r) => setTimeout(r, 500, "running"))]);
		if (code !== "running") throw new Error(`alchemy dev exited with ${String(code)}`);
	}
	throw new Error(`The test stage didn't answer at ${APP_URL}`);
}

async function startStage() {
	const upstream = await startFakeUpstream();
	await fetch(`${upstream.url}/__opencode/keys`, {
		method: "POST",
		body: JSON.stringify({ key: OPERATOR_KEY }),
	});
	await rm(`${repoRoot}.alchemy/state/ditto/test`, { recursive: true, force: true });
	const stageLog = path.join(await mkdtemp(path.join(tmpdir(), "ditto-stage-")), "stage.log");
	const log = createWriteStream(stageLog);

	const child = spawn("pnpm", ["exec", "alchemy", "dev", "--stage", "test", "--no-input"], {
		cwd: repoRoot,
		detached: true,
		stdio: ["ignore", "pipe", "pipe"],
		env: {
			...process.env,
			CI: "true",
			DITTO_TEST_STAGE: "true",
			BETTER_AUTH_URL: APP_URL,
			BETTER_AUTH_SECRET: "test-only-secret-not-for-any-real-stage",
			GITHUB_CLIENT_ID: "test-github-client",
			GITHUB_CLIENT_SECRET: "test-github-secret",
			GOOGLE_CLIENT_ID: "test-google-client",
			GOOGLE_CLIENT_SECRET: "test-google-secret",
			OAUTH_UPSTREAM: upstream.url,
			SESSION_EXPIRES_IN: String(SESSION_EXPIRES_IN),
			RESEND_API_KEY: "re_test",
			RESEND_FROM: "Ditto <sign-in@test.example>",
			RESEND_BASE_URL: `${upstream.url}/resend`,
			CODE_EXPIRES_IN: String(CODE_EXPIRES_IN),
			CODE_RESEND_IN: String(CODE_RESEND_IN),
			COMPUTER_IDLE_SECONDS: String(COMPUTER_IDLE_SECONDS),
			COMPUTER_LIFETIME_SECONDS: String(COMPUTER_LIFETIME_SECONDS),
			COMPUTER_MAX_LIFETIME_SECONDS: String(COMPUTER_MAX_LIFETIME_SECONDS),
			COMPUTER_CHECKPOINT_SECONDS: String(COMPUTER_CHECKPOINT_SECONDS),
			SCREEN_WAIT_SECONDS: String(SCREEN_WAIT_SECONDS),
			CREDENTIALS_ENCRYPTION_KEY,
			INCLUDED_MODEL: "off",
			INCLUDED_BASE_URL: "https://operator.provider.example/v1",
			INCLUDED_API_KEY: OPERATOR_KEY,
			INCLUDED_MODELS: JSON.stringify(OPERATOR_MODELS),
			INCLUDED_ACCOUNT_LIMIT: "",
			INCLUDED_DEPLOYMENT_LIMIT: "",
			GITHUB_APP_ID: GITHUB_APP.id,
			GITHUB_APP_KEY_PKCS8: GITHUB_APP.key,
			GITHUB_APP_CLIENT_SECRET: GITHUB_APP.clientSecret,
			COMPOSIO_API_KEY,
			COMPOSIO_BASE_URL: `${upstream.url}/composio`,
		},
	});
	child.stdout.on("data", (chunk: Buffer) => {
		process.stdout.write(chunk);
		log.write(chunk);
	});
	child.stderr.on("data", (chunk: Buffer) => {
		process.stderr.write(chunk);
		log.write(chunk);
	});
	const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));

	const stop = async () => {
		if (child.exitCode === null && child.pid) process.kill(-child.pid, "SIGTERM");
		await upstream.close();
		log.end();
	};

	try {
		await waitForApp(exited);
	} catch (error) {
		await stop();
		throw error;
	}

	return { upstreamUrl: upstream.url, stageLog, stop };
}

const shared = globalThis as {
	dittoTestStage?: { started: ReturnType<typeof startStage>; users: number };
};

export default async function setup(project: TestProject) {
	const stage = (shared.dittoTestStage ??= { started: startStage(), users: 0 });
	stage.users += 1;
	const release = async () => {
		stage.users -= 1;
		if (stage.users > 0) return;
		shared.dittoTestStage = undefined;
		const started = await stage.started.catch(() => undefined);
		await started?.stop();
	};

	try {
		const { upstreamUrl, stageLog } = await stage.started;
		project.provide("appUrl", APP_URL);
		project.provide("upstreamUrl", upstreamUrl);
		project.provide("stageLog", stageLog);
	} catch (error) {
		await release();
		throw error;
	}
	return release;
}
