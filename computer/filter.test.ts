import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, expect, it } from "vite-plus/test";

const run = promisify(execFile);
const composeFile = path.join(import.meta.dirname, "compose.yaml");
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
	chmodSync(destinations, 0o755);
	writeFileSync(path.join(destinations, `${workspace}.txt`), "example.com\n127.0.0.1\n", {
		mode: 0o644,
	});
	await compose("up", "-d", "--build", "--wait", "filter");
}, 600_000);

afterAll(async () => {
	await compose("down", "-v");
	rmSync(destinations, { recursive: true, force: true });
}, 120_000);

it("refuses every request in an unapproved tunnel, whatever host the request names", async () => {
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

const OPENINGS = {
	"an empty line before a request": {
		port: 8765,
		bytes: "\r\nGET / HTTP/1.1\r\nHost: localhost\r\n\r\n",
	},
	"an SSH greeting": { port: 8765, bytes: "SSH-2.0-test\r\n" },
	"bytes that are no protocol": { port: 8765, bytes: "\x00\x01\x02\x03 secret" },
	"a DNS question on the DNS port": {
		port: 53,
		bytes:
			"\x00\x1d\x12\x34\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00\x06secret\x04test\x00\x00\x01\x00\x01",
	},
	"a plain request": { port: 8765, bytes: "GET / HTTP/1.1\r\nHost: localhost\r\n\r\n" },
};

async function arrivedThroughTunnel(host: string, port: number, bytes: string) {
	const { stdout } = await compose(
		"exec",
		"-T",
		"filter",
		"python3",
		"-c",
		`import base64, socket, sys
host, port, opening = sys.argv[1], int(sys.argv[2]), base64.b64decode(sys.argv[3])
site = socket.create_server(("127.0.0.1", port))
site.settimeout(3)
s = socket.create_connection(("127.0.0.1", 8080), timeout=10)
s.sendall(f"CONNECT {host}:{port} HTTP/1.1\\r\\nHost: {host}:{port}\\r\\n\\r\\n".encode())
print(s.recv(4096).split(b"\\r\\n")[0].decode())
s.sendall(opening)
try:
    peer, _ = site.accept()
    peer.settimeout(3)
    print("arrived", len(peer.recv(4096)))
except TimeoutError:
    print("nothing")`,
		host,
		String(port),
		Buffer.from(bytes, "latin1").toString("base64"),
	);
	const [tunnel, outcome] = stdout.trim().split("\n");
	return { tunnel, outcome };
}

it.each(Object.entries(OPENINGS))(
	"never contacts an unapproved host when its tunnel opens with %s",
	async (_, { port, bytes }) => {
		expect(await arrivedThroughTunnel("localhost", port, bytes)).toEqual({
			tunnel: expect.stringContaining(" 200 "),
			outcome: "nothing",
		});
	},
	60_000,
);

it("still carries other protocols to an approved host", async () => {
	const { port, bytes } = OPENINGS["an SSH greeting"];
	expect((await arrivedThroughTunnel("127.0.0.1", port, bytes)).outcome).toBe(
		`arrived ${bytes.length}`,
	);
}, 60_000);
