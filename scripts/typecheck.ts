import { spawnSync } from "node:child_process";
import { relative, resolve, sep } from "node:path";

const root = resolve(import.meta.dirname, "..");
const tsc = resolve(root, "apps/app/node_modules/typescript/bin/tsc");

export const projects: { tsconfig: string; hint?: string }[] = [
	{ tsconfig: "tsconfig.json" },
	{ tsconfig: "apps/app/tsconfig.app.json" },
	{
		tsconfig: "apps/app/tsconfig.worker.json",
		hint: "Worker type-check failed. For binding or asset errors, update the Worker environment or asset declaration.",
	},
	{ tsconfig: "apps/website/tsconfig.json" },
	{ tsconfig: "computer/tsconfig.json" },
];

function compile(tsconfig: string, ...flags: string[]) {
	return spawnSync(process.execPath, [tsc, "-p", tsconfig, ...flags], {
		cwd: root,
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
	});
}

export function ownedBy(tsconfig: string): string[] {
	const { status, stdout, stderr } = compile(tsconfig, "--listFilesOnly");
	if (status !== 0) throw new Error(`Listing the files of ${tsconfig} failed:\n${stdout}${stderr}`);
	return stdout
		.trimEnd()
		.split(/\r?\n/)
		.map((absolute) => relative(root, absolute).split(sep).join("/"))
		.filter((file) => !file.startsWith("../") && !file.split("/").includes("node_modules"));
}

if (import.meta.main) {
	for (const { tsconfig, hint } of projects) {
		const { status, stdout, stderr } = compile(tsconfig, "--noEmit");
		if (status === 0) continue;
		process.exitCode = 1;
		console.error(`${stdout}${stderr}${tsconfig} failed.${hint ? ` ${hint}` : ""}\n`);
	}
}
