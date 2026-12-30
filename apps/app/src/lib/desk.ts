import * as z from "zod/mini";

import type {
	BotActivity,
	DeskAction,
	DeskApproval,
	DeskReconnect,
	DeskSchedule,
	DeskSite,
	Member,
	TaskView,
} from "#/workspace-rpc.ts";

import { approvalSchema } from "./approvals.ts";
import { activitySchema } from "./bot-activity.ts";
import { memberSchema } from "./bots.ts";
import { reconnectSchema } from "./reconnects.ts";
import { scheduleSchema } from "./schedules-api.ts";
import { siteRequestSchema } from "./site-requests.ts";
import { actionSchema, taskViewSchema } from "./tasks.ts";

const subject = { title: z.string(), workThread: z.optional(z.string()) };

const frameSchema = z.object({
	type: z.literal("desk"),
	requests: z.array(z.object({ approval: approvalSchema, ...subject })),
	sites: z.array(z.object({ site: siteRequestSchema, ...subject })),
	tasks: z.array(taskViewSchema),
	actions: z.array(
		z.object({
			action: actionSchema,
			bot: z.string(),
			isOver: z.optional(z.boolean()),
			...subject,
		}),
	),
	reconnects: z.array(z.object({ request: reconnectSchema, ...subject })),
	schedules: z.optional(z.array(z.object({ schedule: scheduleSchema, bot: z.string() }))),
	activity: z.optional(z.record(z.string(), activitySchema)),
	unread: z.optional(z.array(z.string())),
	deleted: z.optional(z.array(memberSchema)),
});

export interface DeskFrame {
	requests: DeskApproval[];
	sites: DeskSite[];
	tasks: TaskView[];
	actions: DeskAction[];
	reconnects: DeskReconnect[];
	schedules?: DeskSchedule[];
	activity?: Record<string, BotActivity>;
	unread?: string[];
	deleted?: Member[];
}

const RETRY_MS = 500;
const RETRY_MAX_MS = 5000;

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
