import { execFileSync } from "node:child_process";
import { relative, resolve, sep } from "node:path";

import { defineConfig } from "vite-plus";
import type { OxlintOverride } from "vite-plus/lint";

const ignorePatterns = [
	"**/routeTree.gen.ts",
	"apps/web/drizzle/**",
	".agents/**",
	".claude/**",
	".cursor/**",
];

// One Worker and database serve every file of these projects: the setup starts the
// stage once, and the group order keeps the projects from running side by side.
const stageTests = (name: string, groupOrder: number) => ({
	test: {
		name,
		include: [`apps/web/tests/${name}/*.test.ts`],
		globalSetup: ["apps/web/tests/auth/setup.ts"],
		fileParallelism: false,
		sequence: { groupOrder },
		testTimeout: 30_000,
		hookTimeout: 30_000,
	},
});

const feasibilityTests = {
	// The Containers trial's Durable Object extends @cloudflare/containers, which imports
	// workerd's built-ins and ships extensionless ESM imports, so Vite transforms it.
	resolve: {
		alias: {
			"cloudflare:workers": `${import.meta.dirname}/feasibility/cloudflare-workers.fake.ts`,
		},
	},
	test: {
		name: "feasibility",
		include: ["feasibility/*.test.ts"],
		server: { deps: { inline: ["@cloudflare/containers"] } },
	},
};

function compilerFiles(): string[] {
	const root = import.meta.dirname;
	const tsc = resolve(root, "apps/web/node_modules/typescript/bin/tsc");
	const files = new Set<string>();
	for (const project of [
		"tsconfig.json",
		"apps/web/tsconfig.app.json",
		"apps/web/tsconfig.worker.json",
		"feasibility/tsconfig.json",
	]) {
		const output = execFileSync(process.execPath, [tsc, "-p", project, "--listFilesOnly"], {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "inherit"],
			maxBuffer: 16 * 1024 * 1024,
		});
		for (const absolute of output.trimEnd().split(/\r?\n/)) {
			const file = relative(root, absolute).split(sep).join("/");
			if (!file.startsWith("../") && !file.split("/").includes("node_modules")) files.add(file);
		}
	}
	return [...files];
}

export default defineConfig({
	fmt: {
		ignorePatterns: [...ignorePatterns, "skills-lock.json", "pnpm-lock.yaml"],
		sortImports: {},
		overrides: [{ files: ["**/*.{ts,tsx,js,jsx}"], options: { useTabs: true } }],
	},
	lint: {
		ignorePatterns,
		jsPlugins: [
			{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
			{ name: "ditto", specifier: "./scripts/ditto-lint.mjs" },
		],
		rules: { "vite-plus/prefer-vite-plus-imports": "error" },
		get overrides(): OxlintOverride[] {
			return [
				{
					files: ["**/*.{ts,tsx,mts,cts}"],
					rules: { "ditto/require-project": ["error", compilerFiles()] },
				},
				{
					files: ["apps/web/src/**/*.ts", "apps/web/src/**/*.tsx"],
					rules: {
						"ditto/guard-test-rpc": "error",
						"ditto/own-tool-lookup": "error",
						"ditto/validate-server-input": "error",
					},
				},
			];
		},
		options: { typeAware: true, typeCheck: true },
	},
	test: {
		projects: [
			{ test: { name: "web", include: ["apps/web/tests/*.test.ts"] } },
			// Browser tests stay local: CI minutes are scarce.
			...(process.env.CI
				? []
				: [
						stageTests("auth", 0),
						stageTests("workspace", 1),
						stageTests("models", 2),
						feasibilityTests,
					]),
		],
	},
	staged: { "*.{js,ts,jsx,tsx}": "vp check --fix" },
});
