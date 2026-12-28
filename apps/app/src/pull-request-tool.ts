import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";

import { PUSH_LIMITS } from "./pull-requests.ts";
import { answer } from "./tool-answer.ts";

export const OPEN_PULL_REQUEST = "open_pull_request";

export type OpenPullRequest = (
	asked: Record<string, string>,
	call: string,
) => Promise<{ text: string; pause: boolean }>;

export const pullRequestTool = (open: OpenPullRequest): ToolRegistration =>
	defineTool({
		name: OPEN_PULL_REQUEST,
		description: `Pushes the commit checked out in a clone and opens a pull request into the repository's default branch, for a GitHub repository the owner chose for you. The owner is asked once and sees the branch, the commit, its changed files, the title and the body, so commit and test everything first: another commit needs another approval. repository is OWNER/NAME. folder is the clone's path inside your working folder. branch is a new name on GitHub, or one you pushed from this thread before, never the default branch and never anyone else's. title takes up to ${PUSH_LIMITS.title} characters, body up to ${PUSH_LIMITS.body}: say what was wrong, what you changed and how you tested it. After the owner approves, call it again exactly as it was. It answers with the pull request's address.`,
		parameters: obj({
			repository: str(),
			folder: str(),
			branch: str(),
			title: str(),
			body: str(),
		}),
		replay: "safe",
		execute: async (asked, api) => {
			const { text, pause } = await open(asked, api.callId);
			return { ...answer({ text }), control: { terminate: pause } };
		},
	});
