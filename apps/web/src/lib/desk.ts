// The page's side of the Desk's live feed: every bot's approval requests, site requests and the
// tasks with an uncertain action, whole on each change.
import * as z from "zod/mini";

import type { DeskApproval, DeskSite, Member, TaskView } from "#/workspace-rpc.ts";

import { approvalSchema } from "./approvals.ts";
import { memberSchema } from "./bots.ts";
import { siteRequestSchema } from "./site-requests.ts";
import { taskViewSchema } from "./tasks.ts";

const frameSchema = z.object({
	type: z.literal("desk"),
	requests: z.array(z.object({ approval: approvalSchema, title: z.string() })),
	sites: z.array(z.object({ site: siteRequestSchema, title: z.string() })),
	tasks: z.array(taskViewSchema),
	deleted: z.optional(z.array(memberSchema)),
});

/** Everything the Desk lists, as one frame of the feed carries it. */
export interface DeskFrame {
	requests: DeskApproval[];
	sites: DeskSite[];
	tasks: TaskView[];
	/** All deletions on join, then only new ones. */
	deleted?: Member[];
}

/** The first wait before joining again; each failed try doubles it, up to `RETRY_MAX_MS`. */
const RETRY_MS = 500;
const RETRY_MAX_MS = 5000;

/**
 * Holds the page's Desk socket and joins again whenever it drops. Each frame carries every
 * request as it stands, so a rejoin needs nothing more. Answers a function that closes it.
 */
export function followDesk(workspaceId: string, onFrame: (frame: DeskFrame) => void): () => void {
	let socket: WebSocket | null = null;
	let closed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let delay = RETRY_MS;

	const join = () => {
		const url = new URL(`/api/workspaces/${workspaceId}/desk`, location.href);
		url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
		const current = new WebSocket(url);
		socket = current;
		current.addEventListener("message", ({ data }) => {
			if (typeof data !== "string") return;
			let sent: unknown;
			try {
				sent = JSON.parse(data);
			} catch {
				return;
			}
			const frame = frameSchema.safeParse(sent).data;
			if (!frame) return;
			delay = RETRY_MS;
			onFrame(frame);
		});
		current.addEventListener("close", () => {
			if (closed || socket !== current) return;
			socket = null;
			timer = setTimeout(join, delay);
			delay = Math.min(delay * 2, RETRY_MAX_MS);
		});
	};

	join();
	return () => {
		closed = true;
		clearTimeout(timer);
		socket?.close();
	};
}
