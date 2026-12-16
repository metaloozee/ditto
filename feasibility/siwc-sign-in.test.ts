import { mkdtemp, readFile, stat } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { siwcCredentials } from "./chatgpt-sign-in.ts";
import { SIWC_CLIENT_ID, signingKey, simulatedProvider } from "./simulated-provider.ts";

/** What the owner's browser does after consent: OpenAI redirects it to the loopback callback. */
function browserReturns(authorizeUrl: string, code = "code-SIMULATED") {
	const state = new URL(authorizeUrl).searchParams.get("state") ?? "";
	const callback = `http://127.0.0.1:1455/auth/callback?code=${code}&state=${state}&client_id=${SIWC_CLIENT_ID}&scope=${encodeURIComponent("openid chatgpt.tokens.use.direct")}`;
	return new Promise<number>((resolve, reject) => {
		get(callback, (response) => {
			response.resume();
			resolve(response.statusCode ?? 0);
		}).on("error", reject);
	});
}

async function signIn(options: { nonce?: (sent: string) => string } = {}) {
	const dir = await mkdtemp(path.join(tmpdir(), "ditto-siwc-"));
	const authFile = path.join(dir, "siwc.json");
	const hostIdFile = path.join(dir, "siwc-host-id");
	const key = await signingKey();
	let authorizeUrl = "";
	const provider = simulatedProvider({
		signIn: {
			sign: key.sign,
			jwks: key.jwks,
			nonce: () => {
				const sent = new URL(authorizeUrl).searchParams.get("nonce") ?? "";
				return options.nonce ? options.nonce(sent) : sent;
			},
		},
	});
	let opened: () => void = () => {};
	const waitForUrl = new Promise<void>((resolve) => (opened = resolve));
	const pending = siwcCredentials({
		authFile,
		hostIdFile,
		log: () => {},
		fetch: provider.fetch,
		openUrl: (url) => {
			authorizeUrl = url;
			opened();
		},
		// The owner never pastes the callback URL: the loopback listener receives it.
		ask: (_message, signal) =>
			new Promise((_resolve, reject) =>
				signal.addEventListener("abort", () => reject(signal.reason)),
			),
	});
	await waitForUrl;
	const status = await browserReturns(authorizeUrl);
	return { pending, status, authFile };
}

describe("local Sign in with ChatGPT (#34)", () => {
	it("validates the ID token, and saves the issued client where only the owner can read it", async () => {
		const { pending, authFile, status } = await signIn();
		const { signIn: result } = await pending;

		expect(status).toBe(200);
		expect(result).toMatchObject({ idToken: { ok: true, failures: [] } });
		const saved = JSON.parse(await readFile(authFile, "utf8"));
		expect(saved.openai).toMatchObject({ type: "oauth", clientId: SIWC_CLIENT_ID });
		expect((await stat(authFile)).mode & 0o777).toBe(0o600);
	}, 20_000);

	it("refuses an ID token issued for a different sign-in attempt, and saves nothing", async () => {
		const { pending, authFile } = await signIn({ nonce: () => "someone-elses-nonce" });

		await expect(pending).rejects.toThrow(/ID token failed: nonce/);
		await expect(readFile(authFile, "utf8")).rejects.toThrow(/ENOENT/);
	}, 20_000);
});
