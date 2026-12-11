// The owner's live view as a test reads it: a raw RFB client in the owner's signed-in page, so
// it sends the page's cookies and origin, and can send what the app's own view-only client never
// would. It asks for one full frame and reports what the screen's page area shows.
import type { Page } from "playwright";

import { appUrl } from "../auth/visitor.ts";

/** Key and pointer events a modified client sends before it asks for the frame. */
export type Input =
	/** Presses `keys` down in order, then lets them go in reverse, as a chord. */
	{ kind: "press"; keys: number[] } | { kind: "click"; x: number; y: number };

/** The workspace's screen socket, as the owner's page reaches it. */
const screenUrl = (workspaceId: string) =>
	new URL(`/api/workspaces/${workspaceId}/computer/screen`, appUrl.replace(/^http/, "ws")).href;

/** The workspace's input socket for the owner's take-over of `generation`. */
const inputUrl = (workspaceId: string, generation: number) =>
	new URL(
		`/api/workspaces/${workspaceId}/computer/control?generation=${generation}`,
		appUrl.replace(/^http/, "ws"),
	).href;

/**
 * Opens the owner's input socket for take-over `generation` from `page` and leaves it open; the
 * code it closes with lands in `window.inputClosed`.
 */
export async function holdInput(page: Page, workspaceId: string, generation: number) {
	await page.evaluate(
		(url) =>
			new Promise((resolve, reject) => {
				const socket = new WebSocket(url);
				socket.addEventListener("open", resolve, { once: true });
				socket.addEventListener("error", () => reject(new Error("upgrade refused")), {
					once: true,
				});
				socket.addEventListener("close", ({ code }) =>
					Object.assign(window, { inputClosed: code }),
				);
			}),
		inputUrl(workspaceId, generation),
	);
}

/** How the input socket `holdInput` opened closed, or null while it is open. */
export const inputClosed = (page: Page) =>
	page.evaluate(() => (window as { inputClosed?: number }).inputClosed ?? null);

/**
 * Sends `input` through the owner's input socket for take-over `generation`, as noVNC with input
 * on would, then reads one full frame through it.
 */
export const takeOverInput = (
	page: Page,
	workspaceId: string,
	generation: number,
	input: Input[],
): Promise<Frame> => readFrame(page, inputUrl(workspaceId, generation), input);

/** Opens the live view from `page` and leaves it open, reading whatever the screen sends. */
export async function keepWatching(page: Page, workspaceId: string): Promise<void> {
	await page.evaluate(
		(url) =>
			new Promise((resolve, reject) => {
				const socket = new WebSocket(url);
				socket.addEventListener("open", resolve, { once: true });
				socket.addEventListener("error", () => reject(new Error("upgrade refused")), {
					once: true,
				});
				Object.assign(window, { liveView: socket });
			}),
		screenUrl(workspaceId),
	);
}

export interface Frame {
	width: number;
	height: number;
	/** Pixels darker than mid-grey below the browser's toolbar, where the page is drawn. */
	darkInPage: number;
	/** A fingerprint of every pixel below the toolbar: equal only when the page area is. */
	pageArea: string;
}

/** Types `text` into the omnibox and presses Return, as X11 keysyms in RFB key events. */
export function typeAddress(text: string): Input[] {
	return [
		{ kind: "press", keys: [0xffe3, 0x6c] },
		// Printable ASCII keysyms are their character codes.
		...text.split("").map((char): Input => ({ kind: "press", keys: [char.charCodeAt(0)] })),
		{ kind: "press", keys: [0xff0d] },
	];
}

/**
 * A frame once the screen has stopped changing: two in a row, a second apart, alike. A computer
 * just started may still be drawing its browser.
 */
export async function settledScreen(page: Page, workspaceId: string): Promise<Frame> {
	let last = await watchScreen(page, workspaceId);
	for (let tries = 0; tries < 30; tries++) {
		await new Promise((resolve) => setTimeout(resolve, 1000));
		const next = await watchScreen(page, workspaceId);
		if (next.pageArea === last.pageArea) return next;
		last = next;
	}
	throw new Error("The screen never stopped changing");
}

/** Opens the workspace's screen socket from `page`, sends `input`, then reads one full frame. */
export const watchScreen = (page: Page, workspaceId: string, input: Input[] = []): Promise<Frame> =>
	readFrame(page, screenUrl(workspaceId), input);

/** Opens the socket at `url` from `page`, sends `input`, then reads one full frame. */
function readFrame(page: Page, url: string, input: Input[]): Promise<Frame> {
	return page.evaluate(
		async ({ url, input }) => {
			const socket = new WebSocket(url);
			socket.binaryType = "arraybuffer";
			const chunks: Uint8Array[] = [];
			let buffered = 0;
			let wake: (() => void) | null = null;
			let failed: Error | null = null;
			socket.addEventListener("message", (event) => {
				const chunk = new Uint8Array(event.data as ArrayBuffer);
				chunks.push(chunk);
				buffered += chunk.length;
				wake?.();
			});
			let step = "opening";
			socket.addEventListener("error", () => {
				failed = new Error(`The screen socket failed while ${step}`);
				wake?.();
			});
			socket.addEventListener("close", ({ code, reason }) => {
				failed = new Error(`The screen socket closed (${code} ${reason}) while ${step}`);
				wake?.();
			});
			await new Promise((resolve, reject) => {
				socket.addEventListener("open", resolve, { once: true });
				socket.addEventListener("error", () => reject(new Error("upgrade refused")), {
					once: true,
				});
			});
			const read = async (length: number): Promise<Uint8Array> => {
				while (buffered < length) {
					if (failed) throw failed;
					await new Promise<void>((resolve) => (wake = resolve));
				}
				const out = new Uint8Array(length);
				let at = 0;
				while (at < length) {
					const chunk = chunks[0] as Uint8Array;
					const take = Math.min(chunk.length, length - at);
					out.set(chunk.subarray(0, take), at);
					at += take;
					if (take === chunk.length) chunks.shift();
					else chunks[0] = chunk.subarray(take);
				}
				buffered -= length;
				return out;
			};
			const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset);
			const send = (bytes: number[]) => socket.send(new Uint8Array(bytes));
			const u16 = (n: number) => [(n >> 8) & 255, n & 255];
			const u32 = (n: number) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

			step = "reading the version";
			await read(12);
			step = "negotiating";
			socket.send(new TextEncoder().encode("RFB 003.008\n"));
			const offered = await read((await read(1))[0] ?? 0);
			if (!offered.includes(1)) throw new Error(`No unauthenticated access: ${offered.join()}`);
			send([1]);
			if (view(await read(4)).getUint32(0) !== 0) throw new Error("The screen refused us");
			send([1]);
			const init = view(await read(24));
			const width = init.getUint16(0);
			const height = init.getUint16(2);
			await read(init.getUint32(20));
			// 32 bits a pixel, little-endian, red at bit 16: each pixel's bytes are blue, green, red.
			send([0, 0, 0, 0, 32, 24, 0, 1, ...u16(255), ...u16(255), ...u16(255), 16, 8, 0, 0, 0, 0]);
			send([2, 0, ...u16(1), ...u32(0)]);
			for (const event of input) {
				if (event.kind === "press") {
					for (const key of event.keys) send([4, 1, 0, 0, ...u32(key)]);
					for (const key of [...event.keys].reverse()) send([4, 0, 0, 0, ...u32(key)]);
				} else {
					send([5, 1, ...u16(event.x), ...u16(event.y)]);
					send([5, 0, ...u16(event.x), ...u16(event.y)]);
				}
			}
			send([3, 0, ...u16(0), ...u16(0), ...u16(width), ...u16(height)]);

			step = "reading the frame";
			const pixels = new Uint8Array(width * height * 4);
			let covered = 0;
			while (covered < width * height) {
				const type = (await read(1))[0];
				if (type === 0) {
					const rects = view(await read(3)).getUint16(1);
					for (let rect = 0; rect < rects; rect++) {
						const header = view(await read(12));
						const [x, y, w, h] = [0, 2, 4, 6].map((at) => header.getUint16(at)) as number[];
						if (header.getInt32(8) !== 0) throw new Error("Only raw rectangles were asked for");
						const data = await read((w as number) * (h as number) * 4);
						for (let row = 0; row < (h as number); row++) {
							const from = row * (w as number) * 4;
							pixels.set(
								data.subarray(from, from + (w as number) * 4),
								(((y as number) + row) * width + (x as number)) * 4,
							);
						}
						covered += (w as number) * (h as number);
					}
				} else if (type === 2) {
					// A bell carries nothing.
				} else if (type === 3) {
					await read(3);
					await read(view(await read(4)).getUint32(0));
				} else {
					throw new Error(`Unexpected server message ${type}`);
				}
			}
			socket.close();

			// Chromium's toolbar is above this line at 1280×800; below it only the page is drawn.
			let darkInPage = 0;
			// FNV-1a over the page area's colour bytes.
			let hash = 0x811c9dc5;
			for (let at = 120 * width * 4; at < pixels.length; at += 4) {
				const [blue, green, red] = [pixels[at], pixels[at + 1], pixels[at + 2]] as number[];
				if ((red as number) < 128 && (green as number) < 128 && (blue as number) < 128) {
					darkInPage++;
				}
				for (const byte of [blue, green, red] as number[]) {
					hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
				}
			}
			return { width, height, darkInPage, pageArea: hash.toString(16) };
		},
		{ url, input },
	);
}
