import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify, stripVTControlCharacters } from "node:util";

import { describe, expect, it, type TestContext } from "vite-plus/test";

import { ownedBy, projects } from "./typecheck.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const run = promisify(execFile);
const maxBuffer = 16 * 1024 * 1024;

/** A disposable copy of the checkout, uncommitted work included, on the installed dependencies. */
async function checkout({ onTestFinished }: TestContext) {
	const copy = await mkdtemp(join(tmpdir(), "ditto-check-"));
	onTestFinished(() => rm(copy, { recursive: true, force: true }));
	const listed = await run("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
		cwd: root,
		maxBuffer,
	});
	for (const file of listed.stdout.split("\0").filter(Boolean)) {
		await mkdir(dirname(join(copy, file)), { recursive: true });
		// A file deleted but not yet committed is still listed.
		await cp(join(root, file), join(copy, file), { verbatimSymlinks: true }).catch(() => {});
	}
	// Each package is linked, not the folder, so the tools' caches stay with the copy.
	for (const modules of ["node_modules", "apps/web/node_modules"]) {
		await mkdir(join(copy, modules));
		for (const entry of await readdir(join(root, modules))) {
			if (!entry.startsWith(".vite"))
				await symlink(join(root, modules, entry), join(copy, modules, entry));
		}
	}

	return {
		write: (file: string, source: string) => writeFile(join(copy, file), source),
		async edit(file: string, find: string, replacement: string) {
			const source = await readFile(join(copy, file), "utf8");
			expect(source, `${file} no longer contains the text this test changes`).toContain(find);
			await writeFile(join(copy, file), source.replace(find, replacement));
		},
		/** Runs `pnpm exec vp run <task>`, and answers its exit code and everything it printed. */
		async run(task: string) {
			try {
				const { stdout, stderr } = await run("pnpm", ["exec", "vp", "run", task], {
					cwd: copy,
					maxBuffer,
				});
				return { code: 0, output: stripVTControlCharacters(stdout + stderr) };
			} catch (error) {
				const failed = error as { code: number; stdout: string; stderr: string };
				// CI turns the tools' colors on, and a color code would split a diagnostic from its file.
				return {
					code: failed.code,
					output: stripVTControlCharacters(failed.stdout + failed.stderr),
				};
			}
		},
	};
}

// `check` is the ticket command of `AGENTS.md`.
describe("the check commands", { concurrent: true, timeout: 240_000 }, () => {
	it("fails on a new violation of each lint rule", async (context) => {
		const copy = await checkout(context);
		await copy.edit(
			"apps/web/src/bot.ts",
			"implements BotRpc {",
			"implements BotRpc {\n\tasync dump() {\n\t\treturn this.ctx.storage.list();\n\t}\n",
		);
		await copy.edit(
			"apps/web/src/bot.ts",
			"const HISTORY_PAGE = 20;",
			`const HISTORY_PAGE = 20;
const HANDLERS: Record<string, () => string> = {};
const registry = { handlers: HANDLERS };
export const dispatch = (name: string) => registry.handlers[name]?.();
export const page = HISTORY_PAGE as unknown as string;
export const saved = JSON.parse("{}") as { tools: string[] };`,
		);
		await copy.write("apps/web/src/lib/chip.ts", `export const chip = "border transition-all";\n`);
		await copy.edit(
			"apps/web/src/lib/bot-model.ts",
			".validator(z.object({ workspaceId: z.string().min(1), botId: z.string().min(1) }))",
			`.validator((data: { workspaceId: string; botId: string }) => {
		const input = data;
		return input;
	})`,
		);
		await copy.write("orphan.ts", "export const orphan = 1;\n");

		const { code, output } = await copy.run("check");
		expect(code, output).not.toBe(0);
		expect(output).toMatch(/ditto\(guard-test-rpc\)[^[]*\[apps\/web\/src\/bot\.ts:/);
		expect(output).toMatch(/ditto\(own-tool-lookup\)[^[]*\[apps\/web\/src\/bot\.ts:/);
		expect(output).toMatch(
			/ditto\(validate-server-input\)[^[]*\[apps\/web\/src\/lib\/bot-model\.ts:/,
		);
		expect(output).toMatch(/ditto\(require-project\)[^[]*\[orphan\.ts:/);
		expect(output).toMatch(/ditto\(no-double-cast\)[^[]*\[apps\/web\/src\/bot\.ts:/);
		expect(output).toMatch(/ditto\(decode-json\)[^[]*\[apps\/web\/src\/bot\.ts:/);
		// This message has a bracket of its own, so the file is the next one any rule names.
		expect(output).toMatch(
			/ditto\(name-transitions\)(?:(?!ditto\()[^])*?\[apps\/web\/src\/lib\/chip\.ts:/,
		);
	});

	it("passes a new TypeScript file once a compiler project includes it", async (context) => {
		const copy = await checkout(context);
		await copy.write("orphan.ts", "export const orphan = 1;\n");
		await copy.edit("tsconfig.json", `"include": [`, `"include": ["orphan.ts", `);

		const { code, output } = await copy.run("check");
		expect(code, output).toBe(0);
		expect(output).toContain("node scripts/typecheck.ts");
	});

	it("reports a Worker binding the environment does not declare", async (context) => {
		const copy = await checkout(context);
		await copy.edit(
			"apps/web/src/bot.ts",
			"this.env.CREDENTIALS.getByName(accountId)",
			"this.env.UNDECLARED.getByName(accountId)",
		);

		const { code, output } = await copy.run("check");
		expect(code, output).not.toBe(0);
		expect(output).toMatch(
			/TS2339\): Property 'UNDECLARED' does not exist on type 'AuthEnv'[^[]*\[apps\/web\/src\/bot\.ts:/,
		);
	});

	it("compiles every project whose files lint accepts", async (context) => {
		const owners = new Map<string, string[]>();
		for (const { tsconfig } of projects) {
			for (const file of ownedBy(tsconfig))
				owners.set(file, [...(owners.get(file) ?? []), tsconfig]);
		}
		const copy = await checkout(context);
		// A mistake in a file only one project owns shows whether that project compiled.
		const mistaken = projects.map(({ tsconfig }) => {
			const file = [...owners.keys()].find(
				(file) => /(?<!\.d)\.tsx?$/.test(file) && owners.get(file)?.join() === tsconfig,
			);
			if (!file) throw new Error(`${tsconfig} owns no file of its own`);
			return file;
		});
		for (const file of mistaken) {
			const source = await readFile(join(root, file), "utf8");
			await copy.write(file, `${source}\nexport const mistyped: number = "";\n`);
		}

		const { code, output } = await copy.run("typecheck");
		expect(code, output).not.toBe(0);
		for (const file of mistaken) expect(output).toMatch(`${file}(`);
		expect(output.match(/error TS2322/g)).toHaveLength(projects.length);
		expect(output).toContain("Worker type-check failed");
	});
});
