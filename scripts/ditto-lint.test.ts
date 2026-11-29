import { fileURLToPath } from "node:url";

import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import plugin from "./ditto-lint.mjs";

RuleTester.describe = describe;
RuleTester.it = it;

const root = fileURLToPath(new URL("../", import.meta.url));
// Each case is linted as a product file, so its imports reach the real RPC contracts.
const tester = new RuleTester({ cwd: root });
const product = (code: string) => ({ code, filename: "apps/web/src/fixture.ts" });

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
			name: "a Container lifecycle callback",
			...workspace("override async onStop(): Promise<void> {}"),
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
		product(`
			const RUN = new Map([["now", () => "now"]]);
			export const run = (name: string) => RUN.get(name)?.();
		`),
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
const unvalidated = /A parameter annotation disappears at runtime/;

tester.run("validate-server-input", plugin.rules["validate-server-input"], {
	valid: [
		{ name: "a schema", ...serverFn("z.object({ botId: z.string().min(1) })") },
		{
			name: "a function that checks at runtime",
			...serverFn(`(data: unknown) => {
				if (typeof data !== "string" || data === "") throw new Error("Send a bot ID");
				return data;
			}`),
		},
		{
			name: "a function that parses with a schema",
			...serverFn("(data: unknown) => z.string().parse(data)"),
		},
		{
			name: "a validator of something other than a server function",
			...product("export const form = build().validator((data: { id: string }) => data);"),
		},
	],
	invalid: [
		{
			name: "an identity function",
			...serverFn("(data: { botId: string }) => data"),
			errors: [{ message: unvalidated }],
		},
		{
			name: "an identity function behind a local copy",
			...serverFn(`(data: { botId: string }) => {
				const value = data;
				return value;
			}`),
			errors: [{ message: unvalidated }],
		},
		{
			name: "a copy of the fields",
			...serverFn("({ botId }: { botId: string }) => ({ botId })"),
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

tester.run("require-project", plugin.rules["require-project"], {
	valid: [{ ...product("export {};"), options: [["apps/web/src/fixture.ts"]] }],
	invalid: [
		{
			...product("export {};"),
			options: [["apps/web/src/other.ts"]],
			errors: [{ message: /belongs to no compiler project/ }],
		},
	],
});
