import { fileURLToPath } from "node:url";

import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import plugin from "./ditto-lint.mjs";

RuleTester.describe = describe;
RuleTester.it = it;

const root = fileURLToPath(new URL("../", import.meta.url));
const tester = new RuleTester({ cwd: root });
const product = (code: string) => ({ code, filename: "apps/app/src/fixture.ts" });

const bot = (members: string) =>
	product(`
		import { DurableObject } from "cloudflare:workers";
		import type { BotRpc } from "./bot-rpc.ts";
		import { testStageOnly } from "./lib/test-stage.ts";
		export class Fixture extends DurableObject<Cloudflare.Env> implements BotRpc {
			${members}
		}
	`);

const workspace = (members: string) =>
	product(`
		import { Container } from "@cloudflare/containers";
		import type { WorkspaceRpc } from "#/workspace-rpc.ts";
		export class Fixture extends Container<Cloudflare.Env> implements WorkspaceRpc {
			${members}
		}
	`);

const unclassified = /belongs to no RPC contract/;
const unguarded = /Call testStageOnly\(this\.env\) first/;

tester.run("guard-test-rpc", plugin.rules["guard-test-rpc"], {
	valid: [
		{ name: "a product RPC method", ...bot("stop(): boolean { return false; }") },
		{
			name: "a guarded test RPC method",
			...bot("async stored() { testStageOnly(this.env); return {}; }"),
		},
		{
			name: "a lifecycle callback of the platform base class",
			...bot(
				"override async alarm(): Promise<void> {} override fetch() { return new Response(); }",
			),
		},
		{
			name: "a callback the class schedules by name",
			...workspace(`
				async #arm() { await this.schedule(60, "lifetimeEnded"); }
				async lifetimeEnded(): Promise<void> {}
			`),
		},
		{ name: "a private helper", ...bot("#helper() {}") },
		{
			name: "a class that is no RPC surface",
			...product("export class Plain { helper() {} }"),
		},
	],
	invalid: [
		{
			name: "a callable method omitted from the contract",
			...bot("async dump() { return this.ctx.storage.list(); }"),
			errors: [{ message: unclassified }],
		},
		{
			name: "a TypeScript-private method, which RPC still reaches",
			...bot("private dump() {}"),
			errors: [{ message: unclassified }],
		},
		{
			name: "a callback the class never schedules",
			...workspace("async lifetimeEnded(): Promise<void> {}"),
			errors: [{ message: unclassified }],
		},
		{
			name: "a method named like another base class's lifecycle callback",
			...bot("async onStop(): Promise<void> {}"),
			errors: [{ message: unclassified }],
		},
		{
			name: "a test RPC method without the guard",
			...bot("async stored() { return {}; }"),
			errors: [{ message: unguarded }],
		},
		{
			name: "a test RPC method whose guard is not first",
			...bot("evict() { this.ctx.abort(); testStageOnly(this.env); }"),
			errors: [{ message: unguarded }],
		},
	],
});

const table = `const RUN: Record<string, () => string> = { now: () => "now" };`;
const unchecked = /Only registered handlers may run/;

tester.run("own-tool-lookup", plugin.rules["own-tool-lookup"], {
	valid: [
		product(`${table}
			export const run = (name: string) => (Object.hasOwn(RUN, name) ? RUN[name]() : undefined);
		`),
		product(`${table}
			export function run(name: string) {
				if (!Object.hasOwn(RUN, name)) return undefined;
				return RUN[name]();
			}
		`),
		{
			name: "an own-key check on a table held by an object",
			...product(`${table}
				const tools = { run: RUN };
				export const run = (name: string) =>
					Object.hasOwn(tools.run, name) && tools.run[name]();
			`),
		},
		{
			name: "a table keyed by a finite union",
			...product(`
				type Name = "now" | "today";
				const RUN: Record<Name, () => string> = { now: () => "now", today: () => "today" };
				const tools = { run: RUN };
				export const run = (name: Name) => RUN[name]() + tools.run[name]();
			`),
		},
		product(`${table}
			export function register(name: string, handler: () => string) { RUN[name] = handler; }
		`),
	],
	invalid: [
		{
			name: "an unchecked lookup on a local table",
			...product(`${table}
				export const run = (name: string) => RUN[name]?.();
			`),
			errors: [{ message: unchecked }],
		},
		{
			name: "the same table reached through an object property",
			...product(`${table}
				const tools = { run: RUN };
				export const run = (name: string) => tools.run[name]?.();
			`),
			errors: [{ message: unchecked }],
		},
		{
			name: "a table declared as a property of an annotated object",
			...product(`
				interface Registry { handlers: Record<string, () => string> }
				export const run = (registry: Registry, name: string) => registry.handlers[name]?.();
			`),
			errors: [{ message: unchecked }],
		},
		{
			name: "a table held in a class field",
			...product(`
				export class Tools {
					#run: { [name: string]: () => string } = {};
					run(name: string) { return this.#run[name]?.(); }
				}
			`),
			errors: [{ message: unchecked }],
		},
		{
			name: "an own-key check on a different table",
			...product(`${table}
				const OTHER: Record<string, () => string> = {};
				export const run = (name: string) => (Object.hasOwn(OTHER, name) ? RUN[name]() : "");
			`),
			errors: [{ message: unchecked }],
		},
	],
});

const serverFn = (validator: string) =>
	product(`
		import { createServerFn } from "@tanstack/react-start";
		import { z } from "zod";
		export const read = createServerFn({ method: "GET" })
			.validator(${validator})
			.handler(async ({ data }) => data);
	`);
const unvalidated = /Pass a schema/;

tester.run("validate-server-input", plugin.rules["validate-server-input"], {
	valid: [
		{ name: "a schema", ...serverFn("z.object({ botId: z.string().min(1) })") },
		{
			name: "a schema held in a constant",
			...product(`
				import { createServerFn } from "@tanstack/react-start";
				import { z } from "zod";
				const input = z.object({ botId: z.string().min(1) });
				export const read = createServerFn().validator(input).handler(async ({ data }) => data);
			`),
		},
		{
			name: "a validator of something other than a server function",
			...product("export const form = build().validator((data: { id: string }) => data);"),
		},
	],
	invalid: [
		{
			name: "a function that checks one field and returns the rest as annotated",
			...serverFn(`(data: { botId: string; limit: number }) => {
				if (typeof data.botId !== "string") throw new Error("Send a bot ID");
				return data;
			}`),
			errors: [{ message: unvalidated }],
		},
		{
			name: "a named identity function",
			...product(`
				import { createServerFn } from "@tanstack/react-start";
				function passthrough(data: { botId: string }) { return data as { botId: string }; }
				const base = createServerFn({ method: "POST" });
				export const write = base.inputValidator(passthrough).handler(async () => null);
			`),
			errors: [{ message: unvalidated }],
		},
	],
});

const doubleCast = /A cast through unknown silences the compiler/;

tester.run("no-double-cast", plugin.rules["no-double-cast"], {
	valid: [
		product("export const label = (value: string | number) => value as string;"),
		product("export const hidden = (value: string) => value as unknown;"),
	],
	invalid: [
		{
			...product("export const env = (value: string) => value as unknown as Cloudflare.Env;"),
			errors: [{ message: doubleCast }],
		},
		{
			name: "through any",
			...product("export const env = (value: string) => (value as any) as Cloudflare.Env;"),
			errors: [{ message: doubleCast }],
		},
		{
			name: "in angle brackets",
			...product("export const env = (value: string) => <Cloudflare.Env>(<unknown>value);"),
			errors: [{ message: doubleCast }],
		},
	],
});

const read = (use: string) =>
	product(`
		import { z } from "zod";
		interface View { name: string }
		const view = z.object({ name: z.string() });
		export async function load(response: Response, text: string) { ${use} }
	`);
const undecoded = /Keep the parsed value unknown/;

tester.run("decode-json", plugin.rules["decode-json"], {
	valid: [
		{
			name: "a body kept unknown, then narrowed",
			...read(`
				const body: unknown = await response.json().catch(() => null);
				return typeof body === "string" ? body : null;
			`),
		},
		{
			name: "a body handed straight to a schema",
			...read("return view.safeParse(await response.json()).data ?? null;"),
		},
		{
			name: "text assigned to a variable declared unknown",
			...read(`
				let parsed: unknown;
				try { parsed = JSON.parse(text); } catch { return null; }
				return view.parse(parsed);
			`),
		},
		{ name: "an answer the caller builds", ...read("return Response.json({ name: text });") },
	],
	invalid: [
		{
			name: "a body annotated with its type, which any allows",
			...read("const body: View = await response.json(); return body;"),
			errors: [{ message: undecoded }],
		},
		{
			name: "a body destructured behind a fallback",
			...read(`
				const { name } = ((await response.json().catch(() => null)) ?? {}) as { name?: unknown };
				return name;
			`),
			errors: [{ message: undecoded }],
		},
		{
			name: "an optional response",
			...product(`
				interface View { name: string }
				export const load = async (response?: Response) =>
					(await response?.json().catch(() => null)) as View | null;
			`),
			errors: [{ message: undecoded }],
		},
		{
			name: "an event parsed from a stream",
			...read("return JSON.parse(text) as View;"),
			errors: [{ message: undecoded }],
		},
		{
			name: "a body typed by a type argument",
			...read("return view.parse(await response.json<View>());"),
			errors: [{ message: undecoded }],
		},
	],
});

const component = (className: string) => ({
	code: `export const Chip = () => <span className=${className} />;`,
	filename: "apps/app/src/fixture.tsx",
});
const unnamed = /Name the properties that change/;

tester.run("name-transitions", plugin.rules["name-transitions"], {
	valid: [
		component(`"transition-[color,box-shadow] duration-150"`),
		component(`"transition-colors hover:transition-opacity"`),
	],
	invalid: [
		{ ...component(`"rounded-full transition-all"`), errors: [{ message: unnamed }] },
		{
			name: "behind a variant",
			...component(`"after:transition-all"`),
			errors: [{ message: unnamed }],
		},
		{
			name: "in a template",
			...component("{`transition-all ${String(1)}`}"),
			errors: [{ message: unnamed }],
		},
	],
});

tester.run("require-project", plugin.rules["require-project"], {
	valid: [{ ...product("export {};"), options: [["apps/app/src/fixture.ts"]] }],
	invalid: [
		{
			...product("export {};"),
			options: [["apps/app/src/other.ts"]],
			errors: [{ message: /belongs to no compiler project/ }],
		},
	],
});

const comment = /Delete this comment/;

tester.run("no-comments", plugin.rules["no-comments"], {
	valid: [
		{
			name: "a lint directive that gives its reason",
			...product("// oxlint-disable-next-line no-console -- the CLI prints\nconsole.log(1);"),
		},
		{
			name: "an expected type error that gives its reason",
			...product("// @ts-expect-error the package ships no types\nimport 'untyped';"),
		},
		{ name: "a bundler annotation", ...product("export const a = /* @__PURE__ */ make();") },
		{ name: "a string that looks like one", ...product('export const a = "// not a comment";') },
	],
	invalid: [
		{
			name: "a line comment",
			...product("// Adds one.\nexport const a = 1;"),
			errors: [{ message: comment }],
		},
		{
			name: "a doc comment",
			...product("/** Adds one. */\nexport const a = 1;"),
			errors: [{ message: comment }],
		},
		{
			name: "a JSX comment",
			code: "export const A = () => <p>{/* Adds one. */}</p>;",
			filename: "apps/app/src/fixture.tsx",
			errors: [{ message: comment }],
		},
		{
			name: "a lint directive without a reason",
			...product("// oxlint-disable-next-line no-console\nconsole.log(1);"),
			errors: [{ message: comment }],
		},
		{
			name: "an expected type error without a reason",
			...product("// @ts-expect-error\nimport 'untyped';"),
			errors: [{ message: comment }],
		},
	],
});

const page = (code: string) => ({ code, filename: "apps/app/src/routes/fixture.tsx" });
const library = (code: string) => ({ code, filename: "apps/app/src/lib/fixture.ts" });

tester.run("ui-boundary", plugin.rules["ui-boundary"], {
	valid: [
		{
			name: "RPC types and the client library",
			...page(
				'import type { Member } from "#/workspace-rpc.ts"; import { readBots } from "../lib/bots.ts";',
			),
		},
		{
			name: "a server module loaded inside a server function",
			...library('export const load = () => import("./auth.server.ts");'),
		},
		{
			name: "a library that takes only a Worker module's types",
			...library('import type { TurnSteer } from "../bot.ts";'),
		},
	],
	invalid: [
		...[
			['import { Bot } from "../bot.ts";', /This is a Worker module, and pages import this file/],
			['import { type TurnSteer } from "../bot.ts";', /This is a Worker module/],
			['import { env } from "cloudflare:workers";', /This is a server package/],
			['export { user } from "#/db/auth-schema.ts";', /This is the database schema/],
			['import { createAuth } from "./auth.ts";', /This is a server module/],
		].map(([code, message]) => ({
			name: `a library a page would load that runs ${code}`,
			...library(String(code)),
			errors: [{ message }],
		})),
		{
			name: "a Worker module",
			...page('import { Workspace } from "#/workspace.ts";'),
			errors: [{ message: /This is a Worker module/ }],
		},
		{
			name: "a Worker module's types",
			...page('import type { Tasks } from "../tasks.ts";'),
			errors: [{ message: /This is a Worker module/ }],
		},
		{
			name: "a Worker module loaded later",
			...page('export const load = () => import("#/bot.ts");'),
			errors: [{ message: /This is a Worker module/ }],
		},
		{
			name: "the database schema",
			...page('export * from "#/db/workspace-schema.ts";'),
			errors: [{ message: /This is the database schema/ }],
		},
		{
			name: "a server package",
			...page('import { drizzle } from "drizzle-orm/d1";'),
			errors: [{ message: /This is a server package/ }],
		},
		{
			name: "a server module a page would load through the library",
			...library('import { auth } from "./auth.server.ts";'),
			errors: [{ message: /load it with a dynamic import/ }],
		},
	],
});

const twoEffects =
	'import * as React from "react"; React.useEffect(() => {}); window.setTimeout(() => {}, 1);';
const budget = (count: number) => [{ "apps/app/src/routes/fixture.tsx": count }];

tester.run("effect-budget", plugin.rules["effect-budget"], {
	valid: [
		{ name: "a file at its budget", ...page(twoEffects), options: budget(2) },
		{ name: "a file with neither", ...page("export const a = 1;"), options: [{}] },
	],
	invalid: [
		{
			name: "each effect or timer past the budget",
			...page(twoEffects),
			options: budget(1),
			errors: [{ message: /setTimeout is over this file's budget of 1/ }],
		},
		{
			name: "a file with no budget",
			...page(twoEffects),
			options: [{}],
			errors: [{ message: /useEffect is over/ }, { message: /setTimeout is over/ }],
		},
		{
			name: "a budget left higher than the file needs",
			...page(twoEffects),
			options: budget(3),
			errors: [{ message: /from 3 to 2/ }],
		},
	],
});
