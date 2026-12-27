import type { Fault } from "../credentials-rpc.ts";

const SPENDING_LIMIT = "x-ditto-spending-limit";

export const limitReached = (resetsAt: Date) =>
	Response.json(
		{ error: { message: "This month's spending limit on included models is reached" } },
		{
			status: 429,
			headers: {
				[SPENDING_LIMIT]: "account",
				"retry-after": resetsAt.toUTCString(),
				"x-should-retry": "false",
			},
		},
	);

export function resetsAt(headers: Headers, now = Date.now()): string | undefined {
	const ms = Number(headers.get("retry-after-ms"));
	if (ms > 0) return new Date(now + ms).toISOString();
	const after = headers.get("retry-after");
	if (!after) return undefined;
	const seconds = Number(after);
	if (seconds > 0) return new Date(now + seconds * 1000).toISOString();
	const date = Date.parse(after);
	return Number.isNaN(date) ? undefined : new Date(date).toISOString();
}

export const isLimitText = (text: string) =>
	/rate_limit_exceeded|usage_limit_reached|rate limit/i.test(text);

export function faultOf(
	answer: { status: number; headers: Headers } | "unreachable" | null,
	error = "",
): Fault | null {
	if (answer === "unreachable") return { state: "Unavailable" };
	if (answer?.status === 429) {
		const resets = resetsAt(answer.headers);
		if (answer.headers.get(SPENDING_LIMIT) === "account") {
			return { state: "Throttled", resetsAt: resets, spendingLimit: "account" };
		}
		return resets ? { state: "Throttled", resetsAt: resets } : { state: "Throttled" };
	}
	if (isLimitText(error)) return { state: "Throttled" };
	if (answer?.status === 401 || answer?.status === 403) return { state: "ReconnectNeeded" };
	if (answer && answer.status >= 500) return { state: "Unavailable" };
	return null;
}
