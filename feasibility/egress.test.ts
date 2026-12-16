// The workspace egress filter (#27) on its own, under Compose. Allowing approved hosts and denying
// the rest in the shipped image is in containers-image.test.ts; this file holds the tunnel case,
// which needs a raw CONNECT no browser sends.
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, expect, it } from "vite-plus/test";

const run = promisify(execFile);
const composeFile = path.join(import.meta.dirname, "egress/compose.yaml");
const workspace = "ws-trial";
const destinations = mkdtempSync(path.join(tmpdir(), "ditto-egress-"));

const env = { ...process.env, WORKSPACE_ID: workspace, DESTINATIONS_DIR: destinations };
const compose = (...args: string[]) =>
	run("docker", ["compose", "-f", composeFile, ...args], { env, maxBuffer: 16 * 1024 * 1024 });

type Decision = {
	workspace: string;
	host: string;
	decision: "allow" | "deny";
	method?: string;
};

async function filterLog(): Promise<Decision[]> {
	const { stdout } = await compose("logs", "--no-log-prefix", "filter");
	return stdout
		.split("\n")
		.filter((line) => line.startsWith("{"))
		.map((line) => JSON.parse(line) as Decision);
}

beforeAll(async () => {
	// mkdtemp makes the folder private to this user; the filter reads it as its own user.
	chmodSync(destinations, 0o755);
	writeFileSync(path.join(destinations, `${workspace}.txt`), "example.com\n", { mode: 0o644 });
	await compose("up", "-d", "--build", "--wait", "filter");
}, 600_000);

afterAll(async () => {
	await compose("down", "-v");
	rmSync(destinations, { recursive: true, force: true });
}, 120_000);

it("refuses every request in an unapproved tunnel, whatever host the request names", async () => {
	// A Host header naming an approved site must not send the request on to the tunnel's host.
	const { stdout } = await compose(
		"exec",
		"-T",
		"filter",
		"python3",
		"-c",
		`import socket, ssl
s = socket.create_connection(("127.0.0.1", 8080), timeout=10)
s.sendall(b"CONNECT example.net:443 HTTP/1.1\\r\\nHost: example.net:443\\r\\n\\r\\n")
print(s.recv(4096).split(b"\\r\\n")[0].decode())
t = ssl.create_default_context(cafile="/ca-public/ca.pem").wrap_socket(s, server_hostname="example.net")
t.sendall(b"GET /spoofed HTTP/1.1\\r\\nHost: example.com\\r\\nConnection: close\\r\\n\\r\\n")
print(t.recv(4096).split(b"\\r\\n")[0].decode())`,
	);

	expect(stdout.trim().split("\n").at(-1)).toMatch(/^HTTP\/1\.1 403/);
	expect(await filterLog()).toContainEqual(
		expect.objectContaining({ workspace, host: "example.net", decision: "deny", method: "GET" }),
	);
}, 120_000);
