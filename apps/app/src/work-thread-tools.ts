import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { arr, obj, opt, str } from "@earendil-works/pi-schema";

import { answer } from "./tool-answer.ts";
import type { InstructionOrder, WorkThreadOrder } from "./workspace-rpc.ts";
import {
	MAX_REQUIREMENTS,
	MAX_TASKS_PER_MESSAGE,
	MAX_WORK_THREADS,
	TASK_BRIEF_LENGTH,
	TASK_TITLE_LENGTH,
} from "./workspace-rpc.ts";

export const WORK_THREAD_INSTRUCTIONS =
	"You are a work thread, a separate session of a bot on the owner's team in Ditto. You do the one piece of work in your brief while that bot goes on talking with the owner. Nobody talks with you here, and you have no memory of anything but this session: what you need is in the brief. You can think, write and use the apps listed for you, if any. You can't use the computer or open pages, so say plainly what you couldn't do or check. Write plain sentences and start with the answer.";

const WORK_THREAD_BASE_TOOLS = ["current_time", "history_search"];

export const isForWorkThreads = (tool: string) => WORK_THREAD_BASE_TOOLS.includes(tool);

type Answer = Promise<{ text: string } | { refused: string }>;

export interface WorkThreadOrders {
	startWorkThread(order: WorkThreadOrder): Answer;
	messageWorkThread(order: InstructionOrder): Answer;
	stopWorkThread(task: string): Answer;
}

export const workThreadTools = (orders: WorkThreadOrders): ToolRegistration[] => [
	defineTool({
		name: "start_work_thread",
		description: `Starts a work thread: a separate session of yours that does one piece of work on its own while you stay free to talk. Use it only when the owner asks for work to be done in a thread or in the background. Give a short title (up to ${TASK_TITLE_LENGTH} characters) and a brief (up to ${TASK_BRIEF_LENGTH}) with everything it needs: it can't see this conversation and has no memory. For now it can think, write and use the same apps as you, and a change it makes in one waits for the owner as yours does. It can't use the computer, open pages or publish files. In criteria, say what the result must meet, from what the owner asked; you check it against that. Up to ${MAX_WORK_THREADS} threads run at once and others wait in order, and one message of the owner's leads to at most ${MAX_TASKS_PER_MESSAGE} threads and tasks together. The answer is the thread's task ID, not its result: tell the owner in one sentence that it's under way and end your reply. You are told once when it finishes or stops.`,
		parameters: obj({
			title: str(),
			brief: str(),
			criteria: opt(arr(str(), { maxItems: MAX_REQUIREMENTS })),
		}),
		replay: "safe",
		execute: async ({ title, brief, criteria }, api) =>
			answer(
				await orders.startWorkThread({
					operation: `${api.callId}:${title}`,
					title,
					brief,
					requires: criteria ? { criteria } : {},
				}),
			),
	}),
	defineTool({
		name: "message_work_thread",
		description: `Sends a work thread you started more instructions, by its task ID, in up to ${TASK_BRIEF_LENGTH} characters. It reads them at its next step, or with its brief if it hasn't begun. Use it when the owner changes or adds to what they asked for. It doesn't answer you: you are told when it finishes.`,
		parameters: obj({ task: str(), text: str() }),
		replay: "safe",
		execute: async ({ task, text }, api) =>
			answer(await orders.messageWorkThread({ operation: api.callId, task, text })),
	}),
	defineTool({
		name: "stop_work_thread",
		description:
			"Stops a work thread you started, by its task ID, for good. Its work isn't reported any more. Use it when the owner wants it stopped or no longer needs it.",
		parameters: obj({ task: str() }),
		replay: "safe",
		execute: async ({ task }) => answer(await orders.stopWorkThread(task)),
	}),
];
