import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { arr, int, obj, opt, str } from "@earendil-works/pi-schema";

import { PRIVATE_GIT_HOST } from "./private-git.ts";
import { OPEN_PULL_REQUEST } from "./pull-request-tool.ts";
import { answer } from "./tool-answer.ts";
import type { InstructionOrder, WorkThreadOrder } from "./workspace-rpc.ts";
import {
	MAX_REQUIREMENTS,
	MAX_TASKS_PER_MESSAGE,
	MAX_WORK_THREADS,
	TASK_BRIEF_LENGTH,
	TASK_TITLE_LENGTH,
} from "./workspace-rpc.ts";

const WORK_THREAD_INSTRUCTIONS =
	"You are a work thread, a separate session of a bot on the owner's team in Ditto. You do the one piece of work in your brief while that bot goes on talking with the owner. You have no memory of anything but this session: what you need is in the brief. The owner may write to you here while you work. Do what they say, also when it changes the brief. You can think, write, open pages, use the shared computer and use the apps listed for you, if any. Your commands run in a working folder of your own, which no other bot or thread reads, so hand over files only with publish_file. One work thread uses the computer at a time: when another has it, your reply ends and starts again when it's your turn. To change code, clone the repository into your folder, check out the commit you were given, make a branch, commit your change there and run the project's own tests. Then write the change to a patch file with git format-patch, publish that file, and say in your result what you changed, the branch and commit you worked from, and which tests ran and how they ended. Never run git push. Say plainly what you couldn't do or check. Write plain sentences and start with the answer.";

const CLONING_PRIVATE_CODE = `A GitHub repository the owner chose for you, private or not, is cloned from http://${PRIVATE_GIT_HOST}/OWNER/NAME.git, with no sign-in and no site to approve. When https://github.com asks for a sign-in, use that address. If Git answers with a line that starts with "Ditto:", say in your result what it says. When the brief or the owner asks for a pull request there, call ${OPEN_PULL_REQUEST} instead of publishing a patch file, and give its address in your result. If nothing could be pushed, publish the patch file.`;

export const workThreadInstructions = (clonesPrivateCode: boolean) =>
	clonesPrivateCode
		? `${WORK_THREAD_INSTRUCTIONS} ${CLONING_PRIVATE_CODE}`
		: WORK_THREAD_INSTRUCTIONS;

const WORK_THREAD_BASE_TOOLS = [
	"current_time",
	"history_search",
	"open_page",
	"use_screen",
	"shell",
	"publish_file",
];

export const isForWorkThreads = (tool: string) => WORK_THREAD_BASE_TOOLS.includes(tool);

export const requiredFiles = arr(
	obj({ name: str(), columns: opt(arr(str())), rows: opt(int({ minimum: 0 })) }),
	{ maxItems: MAX_REQUIREMENTS },
);

const COMMIT = /^[0-9a-f]{7,64}$/i;

function repositoryLine(repository: string, commit?: string): string | { refused: string } {
	const url = URL.canParse(repository) ? new URL(repository) : null;
	const isBareAddress =
		url?.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
	if (!url || !isBareAddress) {
		return {
			refused: "repository takes the https address of a repository, and no sign-in.",
		};
	}
	if (commit !== undefined && !COMMIT.test(commit)) {
		return { refused: "commit takes a commit's hash, of at least 7 characters." };
	}
	return `Repository: ${url.href}${commit ? `\nCommit: ${commit}` : ""}`;
}

type Answer = Promise<{ text: string } | { refused: string }>;

export interface WorkThreadOrders {
	clonesPrivateCode: boolean;
	startWorkThread(order: WorkThreadOrder): Answer;
	messageWorkThread(order: InstructionOrder): Answer;
	stopWorkThread(task: string): Answer;
}

export const workThreadTools = (orders: WorkThreadOrders): ToolRegistration[] => [
	defineTool({
		name: "start_work_thread",
		description: `Starts a work thread: a separate session of yours that does one piece of work on its own while you stay free to talk. Use it for longer work the owner asks you for, such as research, work in apps or code, or when they want something done in the background, never for a quick question. Give a short title (up to ${TASK_TITLE_LENGTH} characters) and a brief (up to ${TASK_BRIEF_LENGTH}) with everything it needs: it can't see this conversation and has no memory. It can open pages, use the shared computer and the same apps as you, and publish files; the sites, commands and changes it needs wait for the owner as yours do. It works in a folder of its own, so it can't see your files, nor you its files unless it publishes them. For a change to code, pass the https address of ${orders.clonesPrivateCode ? "the repository, public or one the owner chose for you in GitHub," : "the public repository,"} and the commit to start from if the owner named one: it hands back a patch file${orders.clonesPrivateCode ? ", or opens a pull request in a repository chosen in GitHub when the owner wants one, which they approve first. Say in the brief which they want" : ", never a push"}. In files, name each file it must publish, only if the owner asked for one. In criteria, say what the result must meet, from what the owner asked; you check it against that. Up to ${MAX_WORK_THREADS} threads run at once, one of them on the computer, and others wait in order, and one message of the owner's leads to at most ${MAX_TASKS_PER_MESSAGE} threads and tasks together. The answer is the thread's task ID, not its result: tell the owner in one sentence that it's under way and end your reply. You are told once when it finishes or stops.`,
		parameters: obj({
			title: str(),
			brief: str(),
			repository: opt(str()),
			commit: opt(str()),
			files: opt(requiredFiles),
			criteria: opt(arr(str(), { maxItems: MAX_REQUIREMENTS })),
		}),
		replay: "safe",
		execute: async ({ title, brief, repository, commit, files, criteria }, api) => {
			if (commit !== undefined && repository === undefined) {
				return answer({ refused: "Give the repository that commit is in." });
			}
			const source = repository === undefined ? "" : repositoryLine(repository, commit);
			if (typeof source !== "string") return answer(source);
			return answer(
				await orders.startWorkThread({
					operation: `${api.callId}:${title}`,
					title,
					brief: source ? `${brief}\n\n${source}` : brief,
					requires: { ...(files ? { files } : {}), ...(criteria ? { criteria } : {}) },
				}),
			);
		},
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
