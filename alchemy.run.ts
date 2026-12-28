import path from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

import type { BotRpc } from "./apps/app/src/bot-rpc.ts";
import type { CredentialsRpc } from "./apps/app/src/credentials-rpc.ts";
import { hasGitHubAppSettings } from "./apps/app/src/lib/github-app-settings.ts";
import { includedSource } from "./apps/app/src/lib/included-settings.ts";
import type { WorkspaceRpc } from "./apps/app/src/workspace-rpc.ts";

const AuthDatabase = Cloudflare.D1.Database("auth-db", {
	migrations: path.join(import.meta.dirname, "apps/app/drizzle"),
});

const PINNED_WORKERD_DATE = "2026-10-26";

const Files = Cloudflare.R2.Bucket("files", { publicAccess: false });

export class Website extends Cloudflare.Website.Vite<Website>()(
	"website",
	Effect.gen(function* () {
		const stage = yield* Alchemy.Stage;
		const origin = new URL(yield* Effect.orDie(Config.String("BETTER_AUTH_URL")));
		const instanceType = yield* Effect.orDie(
			Config.String("COMPUTER_INSTANCE_TYPE").pipe(Config.withDefault("standard-1")),
		);
		const maxInstances =
			stage === "test"
				? 2
				: yield* Effect.orDie(Config.Int("COMPUTER_MAX_INSTANCES").pipe(Config.withDefault(2)));
		const includedModel = yield* Effect.orDie(
			Config.String("INCLUDED_MODEL").pipe(Config.withDefault("off")),
		);
		const setting = (name: string) =>
			Effect.orDie(Config.String(name).pipe(Config.withDefault("")));
		const operatorsUrl = yield* setting("INCLUDED_BASE_URL");
		const operatorsModels = yield* setting("INCLUDED_MODELS");
		const accountLimit = yield* setting("INCLUDED_ACCOUNT_LIMIT");
		const deploymentLimit = yield* setting("INCLUDED_DEPLOYMENT_LIMIT");
		const included = includedSource(
			{
				INCLUDED_MODEL: includedModel,
				INCLUDED_BASE_URL: operatorsUrl,
				INCLUDED_API_KEY: yield* setting("INCLUDED_API_KEY"),
				INCLUDED_MODELS: operatorsModels,
				INCLUDED_ACCOUNT_LIMIT: accountLimit,
				INCLUDED_DEPLOYMENT_LIMIT: deploymentLimit,
			},
			origin.origin,
		);
		const operatorsProvider: Cloudflare.WorkerBindingProps =
			included?.through === "provider"
				? {
						INCLUDED_BASE_URL: operatorsUrl,
						INCLUDED_API_KEY: Config.Redacted("INCLUDED_API_KEY"),
						INCLUDED_MODELS: operatorsModels,
					}
				: {};
		const spendingLimits: Cloudflare.WorkerBindingProps = {
			...(included && accountLimit && { INCLUDED_ACCOUNT_LIMIT: accountLimit }),
			...(included && deploymentLimit && { INCLUDED_DEPLOYMENT_LIMIT: deploymentLimit }),
		};
		const composioKey = yield* Effect.orDie(
			Config.String("COMPOSIO_API_KEY").pipe(Config.withDefault("")),
		);
		const composio: Cloudflare.WorkerBindingProps = composioKey
			? { COMPOSIO_API_KEY: Config.Redacted("COMPOSIO_API_KEY") }
			: {};
		const hasGitHubApp = hasGitHubAppSettings({
			GITHUB_APP_ID: yield* setting("GITHUB_APP_ID"),
			GITHUB_APP_KEY_PKCS8: yield* setting("GITHUB_APP_KEY_PKCS8"),
			GITHUB_APP_CLIENT_SECRET: yield* setting("GITHUB_APP_CLIENT_SECRET"),
		});
		const gitHubApp: Cloudflare.WorkerBindingProps = hasGitHubApp
			? {
					GITHUB_APP_ID: Config.String("GITHUB_APP_ID"),
					GITHUB_APP_KEY_PKCS8: Config.Redacted("GITHUB_APP_KEY_PKCS8"),
					GITHUB_APP_CLIENT_SECRET: Config.Redacted("GITHUB_APP_CLIENT_SECRET"),
				}
			: {};
		const workersAi: Cloudflare.WorkerBindingProps =
			stage === "test"
				? {
						AI: Cloudflare.Worker("workers-ai-stand-in", {
							name: `ditto-app-${stage}-workers-ai`,
							main: path.join(import.meta.dirname, "apps/app/tests/models/workers-ai-stand-in.ts"),
							dev: {
								port: yield* Effect.orDie(
									Config.Int("TEST_AI_PORT").pipe(Config.withDefault(1352)),
								),
							},
							env: { UPSTREAM: Config.String("OAUTH_UPSTREAM") },
						}),
						AI_GATEWAY_ID: "test-gateway",
					}
				: included?.through === "workers-ai"
					? {
							AI: Cloudflare.Workers.AI(),
							AI_GATEWAY_ID: (yield* Cloudflare.AI.Gateway("gateway", { collectLogs: false }))
								.gatewayId,
						}
					: {};
		return {
			name: `ditto-app-${stage}`,
			rootDir: path.join(import.meta.dirname, "apps/app"),
			main: "src/worker.ts",
			compatibility: { date: PINNED_WORKERD_DATE },
			observability: {
				enabled: true,
				redactQueryString: true,
				logs: { enabled: true, invocationLogs: true },
			},
			dev: { port: Number(origin.port) || 1337, strictPort: true },
			env: {
				DB: AuthDatabase,
				FILES: Files,
				WORKSPACE: Cloudflare.Container<WorkspaceRpc>("workspace", {
					className: "Workspace",
					context: path.join(import.meta.dirname, "computer"),
					dockerfile: path.join(import.meta.dirname, "computer/Dockerfile"),
					instanceType: instanceType as "standard-1",
					maxInstances,
				}),
				COMPUTER_LIFETIME_SECONDS: Config.String("COMPUTER_LIFETIME_SECONDS").pipe(
					Config.withDefault("3600"),
				),
				COMPUTER_MAX_LIFETIME_SECONDS: Config.String("COMPUTER_MAX_LIFETIME_SECONDS").pipe(
					Config.withDefault("14400"),
				),
				SCREEN_LIMIT: Config.String("SCREEN_LIMIT").pipe(Config.withDefault("2")),
				CREDENTIALS_ENCRYPTION_KEY: Config.Redacted("CREDENTIALS_ENCRYPTION_KEY"),
				...workersAi,
				...operatorsProvider,
				...spendingLimits,
				...composio,
				...gitHubApp,
				INCLUDED_MODEL: includedModel,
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
				RESEND_FROM: Config.String("RESEND_FROM"),
				...(stage === "test"
					? {
							OAUTH_UPSTREAM: Config.String("OAUTH_UPSTREAM"),
							SESSION_EXPIRES_IN: Config.String("SESSION_EXPIRES_IN"),
							RESEND_BASE_URL: Config.String("RESEND_BASE_URL"),
							CODE_EXPIRES_IN: Config.String("CODE_EXPIRES_IN"),
							CODE_RESEND_IN: Config.String("CODE_RESEND_IN"),
							COMPUTER_IDLE_SECONDS: Config.String("COMPUTER_IDLE_SECONDS"),
							COMPUTER_CHECKPOINT_SECONDS: Config.String("COMPUTER_CHECKPOINT_SECONDS"),
							SCREEN_WAIT_SECONDS: Config.String("SCREEN_WAIT_SECONDS"),
							COMPOSIO_BASE_URL: Config.String("COMPOSIO_BASE_URL"),
							TEST_HOOKS: "on",
						}
					: {}),
			},
		};
	}),
) {}

const inputHashCoversGitignoredBreaths = false;

const MarketingSite = Effect.gen(function* () {
	const stage = yield* Alchemy.Stage;
	const app = new URL(yield* Effect.orDie(Config.String("BETTER_AUTH_URL")));
	return yield* Cloudflare.Website.StaticSite("marketing-site", {
		name: `ditto-site-${stage}`,
		cwd: path.join(import.meta.dirname, "apps/website"),
		command: `env PUBLIC_APP_URL=${app.origin} pnpm exec astro build`,
		outdir: "dist",
		memo: inputHashCoversGitignoredBreaths,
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
		if ((yield* Alchemy.Stage) === "test") return { url: website.url };
		const site = yield* MarketingSite;
		return { url: website.url, site: site.url };
	}),
);
