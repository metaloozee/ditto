import path from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

import type { BotRpc } from "./apps/web/src/bot-rpc.ts";
import type { CredentialsRpc } from "./apps/web/src/credentials-rpc.ts";
import type { WorkspaceRpc } from "./apps/web/src/workspace-rpc.ts";

const AuthDatabase = Cloudflare.D1.Database("auth-db", {
	migrations: path.join(import.meta.dirname, "apps/web/drizzle"),
});

// Private: no r2.dev URL, custom domain or CORS. Only the app Worker reads it, after checking ownership.
const Files = Cloudflare.R2.Bucket("files", { publicAccess: false });

export class Website extends Cloudflare.Website.Vite<Website>()(
	"website",
	Effect.gen(function* () {
		const stage = yield* Alchemy.Stage;
		// The stage's canonical origin also fixes its local port, so callbacks match.
		const origin = new URL(yield* Effect.orDie(Config.String("BETTER_AUTH_URL")));
		// The shared computer's size and how many may run at once across the stage. There is no
		// spending cap, so an operator sets the limit; the disposable test stage keeps 2.
		const instanceType = yield* Effect.orDie(
			Config.String("COMPUTER_INSTANCE_TYPE").pipe(Config.withDefault("standard-1")),
		);
		const maxInstances =
			stage === "test"
				? 2
				: yield* Effect.orDie(Config.Int("COMPUTER_MAX_INSTANCES").pipe(Config.withDefault(2)));
		// The included model (ADR-0011), off unless the operator turns it on. It is Workers AI,
		// billed to the operator, through an AI Gateway that logs each request's account. The test
		// stage binds a stand-in that passes each request to the fake Workers AI instead.
		const includedModel = yield* Effect.orDie(
			Config.String("INCLUDED_MODEL").pipe(Config.withDefault("off")),
		);
		const workersAi: Cloudflare.WorkerBindingProps =
			stage === "test"
				? {
						AI: Cloudflare.Worker("workers-ai-stand-in", {
							name: `ditto-app-${stage}-workers-ai`,
							main: path.join(import.meta.dirname, "apps/web/tests/models/workers-ai-stand-in.ts"),
							// Off the dev port it would take otherwise. Reached only through the binding.
							dev: {
								port: yield* Effect.orDie(
									Config.Int("TEST_AI_PORT").pipe(Config.withDefault(1352)),
								),
							},
							env: { UPSTREAM: Config.String("OAUTH_UPSTREAM") },
						}),
						AI_GATEWAY_ID: "test-gateway",
					}
				: includedModel === "on"
					? {
							AI: Cloudflare.Workers.AI(),
							AI_GATEWAY_ID: (yield* Cloudflare.AI.Gateway("gateway", { collectLogs: true }))
								.gatewayId,
						}
					: {};
		return {
			name: `ditto-app-${stage}`,
			rootDir: path.join(import.meta.dirname, "apps/web"),
			main: "src/worker.ts",
			// Matches the pinned workerd. The date alone turns on `nodejs_compat`.
			compatibility: { date: "2026-10-26" },
			dev: { port: Number(origin.port) || 1337, strictPort: true },
			env: {
				DB: AuthDatabase,
				FILES: Files,
				WORKSPACE: Cloudflare.Container<WorkspaceRpc>("workspace", {
					className: "Workspace",
					// The feasibility image: the egress filter and the shared computer (ADR-0013).
					context: path.join(import.meta.dirname, "feasibility"),
					dockerfile: path.join(import.meta.dirname, "feasibility/containers/Dockerfile"),
					instanceType: instanceType as "standard-1",
					maxInstances,
				}),
				// Seconds after a start when the instance is destroyed regardless.
				COMPUTER_LIFETIME_SECONDS: Config.String("COMPUTER_LIFETIME_SECONDS").pipe(
					Config.withDefault("3600"),
				),
				// How many bots can each hold a screen of the computer at once: 1 to 8.
				SCREEN_LIMIT: Config.String("SCREEN_LIMIT").pipe(Config.withDefault("2")),
				// Encrypts each account's stored model connections (#18). Losing it loses them.
				CREDENTIALS_ENCRYPTION_KEY: Config.Redacted("CREDENTIALS_ENCRYPTION_KEY"),
				...workersAi,
				INCLUDED_MODEL: includedModel,
				// Whether owners are offered the ChatGPT plan (#66): gates the operator records, never
				// inferred from a working call. The test stage records the license; its tests vary all
				// three per account.
				...(stage === "test"
					? {
							DEPLOYMENT_MODE: "self-deployed",
							OPEN_SOURCE_LICENSE: "test-license",
							OPENAI_HOSTED_APPROVAL: "",
						}
					: {
							DEPLOYMENT_MODE: Config.Literals(["self-deployed", "hosted"], "DEPLOYMENT_MODE").pipe(
								Config.withDefault("self-deployed"),
							),
							OPEN_SOURCE_LICENSE: Config.String("OPEN_SOURCE_LICENSE").pipe(
								Config.withDefault(""),
							),
							OPENAI_HOSTED_APPROVAL: Config.String("OPENAI_HOSTED_APPROVAL").pipe(
								Config.withDefault(""),
							),
						}),
				BOT: Cloudflare.DurableObject<BotRpc>("bot", { className: "Bot" }),
				CREDENTIALS: Cloudflare.DurableObject<CredentialsRpc>("credentials", {
					className: "Credentials",
				}),
				BETTER_AUTH_URL: origin.origin,
				BETTER_AUTH_SECRET: Config.Redacted("BETTER_AUTH_SECRET"),
				GITHUB_CLIENT_ID: Config.String("GITHUB_CLIENT_ID"),
				GITHUB_CLIENT_SECRET: Config.Redacted("GITHUB_CLIENT_SECRET"),
				GOOGLE_CLIENT_ID: Config.String("GOOGLE_CLIENT_ID"),
				GOOGLE_CLIENT_SECRET: Config.Redacted("GOOGLE_CLIENT_SECRET"),
				RESEND_API_KEY: Config.Redacted("RESEND_API_KEY"),
				// A sender on a Ditto-owned domain verified in Resend.
				RESEND_FROM: Config.String("RESEND_FROM"),
				// Test-only knobs: never bound outside the test stage.
				...(stage === "test"
					? {
							OAUTH_UPSTREAM: Config.String("OAUTH_UPSTREAM"),
							SESSION_EXPIRES_IN: Config.String("SESSION_EXPIRES_IN"),
							RESEND_BASE_URL: Config.String("RESEND_BASE_URL"),
							CODE_EXPIRES_IN: Config.String("CODE_EXPIRES_IN"),
							CODE_RESEND_IN: Config.String("CODE_RESEND_IN"),
							// Shortens the five idle minutes before the shared computer stops.
							COMPUTER_IDLE_SECONDS: Config.String("COMPUTER_IDLE_SECONDS"),
							// Shortens the minute between backups of the shared computer's working files.
							COMPUTER_CHECKPOINT_SECONDS: Config.String("COMPUTER_CHECKPOINT_SECONDS"),
							// Shortens the five minutes a bot waits for a screen other bots hold.
							SCREEN_WAIT_SECONDS: Config.String("SCREEN_WAIT_SECONDS"),
							// Where OpenCode's OpenAI API is reached instead of opencode.ai.
							OPENCODE_BASE_URL: Config.String("OPENCODE_BASE_URL"),
							// Opens the gateway's test hooks and the interrupted-open, failed-open and failed bot-list faults.
							TEST_HOOKS: "on",
						}
					: {}),
			},
		};
	}),
) {}

/** The marketing site: static files with no Worker code, bindings or data. */
const MarketingSite = Effect.gen(function* () {
	const stage = yield* Alchemy.Stage;
	const app = new URL(yield* Effect.orDie(Config.String("BETTER_AUTH_URL")));
	return yield* Cloudflare.Website.StaticSite("marketing-site", {
		name: `ditto-site-${stage}`,
		cwd: path.join(import.meta.dirname, "apps/website"),
		// Sign Up leads to this stage's app. Alchemy runs this without a shell, hence `env`. The
		// `env` prop would also bind the value to the Worker.
		command: `env PUBLIC_APP_URL=${app.origin} pnpm exec astro build`,
		outdir: "dist",
		// The recorded breaths are gitignored, so the input hash would miss a change to them.
		memo: false,
		dev: { command: `env PUBLIC_APP_URL=${app.origin} pnpm exec astro dev --port 4399` },
	});
});

export type WebsiteEnv = Cloudflare.InferEnv<typeof Website>;

export default Alchemy.Stack(
	"ditto",
	{
		providers: Cloudflare.providers(),
		state: Alchemy.localState(),
	},
	Effect.gen(function* () {
		const website = yield* Website;
		// The test stage only serves the app's own tests.
		if ((yield* Alchemy.Stage) === "test") return { url: website.url };
		const site = yield* MarketingSite;
		return { url: website.url, site: site.url };
	}),
);
