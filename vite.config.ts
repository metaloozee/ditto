import { defineConfig } from "vite-plus";
import type { OxlintOverride } from "vite-plus/lint";

import effectBudget from "./scripts/effect-budget.json" with { type: "json" };
import { ownedBy, projects } from "./scripts/typecheck.ts";

const ignorePatterns = ["**/routeTree.gen.ts", "apps/app/drizzle/**", ".agents/**", ".claude/**"];

const stageTests = (name: string, groupOrder: number) => ({
	test: {
		name,
		include: [`apps/app/tests/${name}/*.test.ts`],
		globalSetup: ["apps/app/tests/auth/setup.ts"],
		fileParallelism: false,
		sequence: { groupOrder },
		testTimeout: 30_000,
		hookTimeout: 30_000,
	},
});

const computerTests = { test: { name: "computer", include: ["computer/*.test.ts"] } };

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
				{ files: ["**/*.{ts,tsx,mts,cts,js,mjs,astro}"], rules: { "ditto/no-comments": "error" } },
				{
					files: ["**/*.{ts,tsx,mts,cts}"],
					rules: {
						"ditto/require-project": [
							"error",
							[...new Set(projects.flatMap(({ tsconfig }) => ownedBy(tsconfig)))],
						],
						"ditto/no-double-cast": "error",
					},
				},
				{
					files: ["apps/app/src/**/*.ts", "apps/app/src/**/*.tsx"],
					rules: {
						"ditto/guard-test-rpc": "error",
						"ditto/own-tool-lookup": "error",
						"ditto/validate-server-input": "error",
						"ditto/decode-json": "error",
						"ditto/name-transitions": "error",
					},
				},
				{
					files: ["apps/app/src/{components,hooks,routes,lib}/**/*.{ts,tsx}"],
					excludeFiles: ["apps/app/src/routes/api/**", "apps/app/src/lib/**/*.server.ts"],
					rules: { "ditto/ui-boundary": "error" },
				},
				{
					files: ["apps/app/src/{components,routes,lib}/**/*.{ts,tsx}"],
					excludeFiles: ["apps/app/src/components/ui/**"],
					rules: { "ditto/effect-budget": ["error", effectBudget] },
				},
			];
		},
		options: { typeAware: true, typeCheck: true },
	},
	test: {
		projects: [
			{ test: { name: "app", include: ["apps/app/tests/*.test.ts"] } },
			{ test: { name: "checks", include: ["scripts/**/*.test.ts"] } },
			...(process.env.CI
				? []
				: [
						stageTests("auth", 0),
						stageTests("workspace", 1),
						stageTests("models", 2),
						computerTests,
					]),
		],
	},
	run: {
		tasks: {
			check: {
				command: "echo Checked formatting, lint, types and the marketing site.",
				dependsOn: ["check:code", "check:types", "@ditto/website#check"],
				cache: false,
			},
		},
	},
	staged: { "*.{js,ts,jsx,tsx}": "vp check --fix" },
});
