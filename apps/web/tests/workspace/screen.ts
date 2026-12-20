import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { Page } from "playwright";

const run = promisify(execFile);

/** The local Docker container running `workspaceId`'s computer, found by the workspace it names. */
export async function containerOf(workspaceId: string) {
	const { stdout } = await run("docker", [
		"ps",
		"-q",
		"--filter",
		"name=workerd-ditto-app-test-Workspace-[0-9a-f]+$",
	]);
	for (const id of stdout.split("\n").filter(Boolean)) {
		const env = await run("docker", [
			"inspect",
			"--format",
			'{{range .Config.Env}}{{if eq (index (split . "=") 0) "WORKSPACE_ID"}}{{println .}}{{end}}{{end}}',
			id,
		]).catch(() => ({ stdout: "" }));
		if (env.stdout.split("\n").includes(`WORKSPACE_ID=${workspaceId}`)) return id;
	}
	throw new Error(`No container runs ${workspaceId}`);
}

/** Sends input through `screen`'s live socket and uses an RFB framebuffer update as a round trip. */
export function probeScreen(page: Page, workspaceId: string, screen = 0) {
	return page.evaluate(
		async ({ workspaceId, screen }) => {
			const url = new URL(
				`/api/workspaces/${workspaceId}/computer/screen?screen=${screen}`,
				location.href,
			);
			url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
			const socket = new WebSocket(url);
			socket.binaryType = "arraybuffer";

			let pending = new Uint8Array();
			let notify: () => void = () => {};
			socket.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
				const next = new Uint8Array(pending.length + data.byteLength);
				next.set(pending);
				next.set(new Uint8Array(data), pending.length);
				pending = next;
				notify();
			};
			socket.onclose = () => notify();
			const timeout = setTimeout(() => socket.close(), 10_000);

			const read = async (length: number) => {
				while (pending.length < length) {
					if (socket.readyState >= WebSocket.CLOSING) throw new Error("Live screen socket closed");
					await new Promise<void>((resolve) => {
						notify = resolve;
					});
				}
				const bytes = pending.subarray(0, length);
				pending = pending.subarray(length);
				return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			};
			const send = (bytes: number[]) => socket.send(Uint8Array.from(bytes));

			try {
				await read(12);
				socket.send(new TextEncoder().encode("RFB 003.008\n"));
				const options = await read((await read(1)).getUint8(0));
				if (
					!Array.from(
						new Uint8Array(options.buffer, options.byteOffset, options.byteLength),
					).includes(1)
				) {
					throw new Error("RFB did not offer the expected security type");
				}
				send([1]);
				if ((await read(4)).getUint32(0) !== 0) throw new Error("RFB refused the connection");
				send([1]); // Share the desktop.
				const init = await read(24);
				await read(init.getUint32(20));
				send([2, 0, 0, 1, 0, 0, 0, 0]); // Raw encoding only.
				send([4, 1, 0, 0, 0, 0, 0, 0x61]); // Leave the A key down so the test can query it.
				send([5, 1, 0, 200, 0, 200]); // Pointer button down at (200, 200).
				send([3, 0, 0, 0, 0, 0, 0, 1, 0, 1]); // One pixel, non-incremental.
				const width = init.getUint16(0);
				const height = init.getUint16(2);
				const bytesPerPixel = init.getUint8(4) / 8;
				while (true) {
					const type = (await read(1)).getUint8(0);
					if (type === 2) continue; // Bell.
					if (type === 3) {
						// Server cut text.
						await read(3);
						await read((await read(4)).getUint32(0));
						continue;
					}
					if (type !== 0) throw new Error(`Unexpected RFB message type ${type}`);
					const count = (await read(3)).getUint16(1);
					for (let index = 0; index < count; index++) {
						const rectangle = await read(12);
						const pixels = rectangle.getUint16(4) * rectangle.getUint16(6);
						if (rectangle.getInt32(8) !== 0 || pixels > width * height) {
							throw new Error("Expected a raw framebuffer rectangle within the screen");
						}
						await read(pixels * bytesPerPixel);
					}
					if (count > 0) return { width, height };
				}
			} catch (error) {
				socket.close();
				throw error;
			} finally {
				clearTimeout(timeout);
			}
		},
		{ workspaceId, screen },
	);
}
