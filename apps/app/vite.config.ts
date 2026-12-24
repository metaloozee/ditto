import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins, minify, type Plugin } from "vite-plus";

const testDependencies: Plugin = {
	name: "compact-browser-test-dependencies",
	apply: "serve",
	applyToEnvironment: (environment) => environment.name === "client",
	transform: {
		filter: { id: /\/node_modules\/\.vite\/deps\/.*\.js(\?|$)/ },
		async handler(code, id) {
			const result = await minify(id, code, { compress: false, mangle: false });
			if (result.errors.length) throw result.errors[0];
			return { code: result.code, map: { mappings: "" } };
		},
	},
};

export default defineConfig({
	envDir: "../..",
	build: { rolldownOptions: { external: ["cloudflare:workers"] } },
	plugins: lazyPlugins(() => [
		tailwindcss(),
		tanstackStart(),
		viteReact(),
		babel({ presets: [reactCompilerPreset()] }),
		process.env.DITTO_TEST_STAGE === "true" && testDependencies,
	]),
});
