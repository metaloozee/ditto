import type { Fault } from "../credentials-rpc.ts";
import { isLimitScope, type LimitScope } from "./spending.ts";

const SPENDING_LIMIT = "x-ditto-spending-limit";

export const limitAnswer = (scope: LimitScope, resetsAt: Date) =>
	Response.json(
		{ error: { message: "This month's spending limit on included models is reached" } },
		{
			status: 429,
			headers: {
				[SPENDING_LIMIT]: scope,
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

const NO_CREDIT = "insufficient_quota";
const CREDIT_IS_USED_UP =
	/insufficient_quota|credit_balance_exhausted|(?:spend|usage)_limit_exceeded|payment_required|openrouter_(?:credits|key_limit|guardrail_budget|workspace_budget)|"code":\s*402\b/;

const NO_TOOLS = "tools_not_supported";
const CANNOT_USE_TOOLS =
	/tools_not_supported|(?:not|n['’]t|that) support (?:tools?\b|tool use|tool call|function call)|\b(?:tools|tool use|tool calling|function tools|function calling)\b(?![[.])[^.[\]]{0,60}?(?:not|n['’]t) supported|tool choice requires --/i;

export const isOutOfCreditText = (text: string) => CREDIT_IS_USED_UP.test(text);
export const isWithoutToolsText = (text: string) => CANNOT_USE_TOOLS.test(text);

export function knownReasonIn(said: string): string | undefined {
	if (isOutOfCreditText(said)) return NO_CREDIT;
	if (isLimitText(said)) return "rate_limit_exceeded";
	return isWithoutToolsText(said) ? NO_TOOLS : undefined;
}

const MODEL_TIMED_OUT = 408;
const MODEL_FAILED_MIDWAY = 424;
const GATEWAY_WAS_CUT_OFF = 499;

export const mayHaveWorked = (status: number) =>
	status >= 500 || [MODEL_TIMED_OUT, MODEL_FAILED_MIDWAY, GATEWAY_WAS_CUT_OFF].includes(status);

export function faultOf(
	answer: { status: number; headers: Headers } | "unreachable" | null,
	error = "",
): Fault | null {
	if (answer === "unreachable") return { state: "Unavailable" };
	const resets = answer ? resetsAt(answer.headers) : undefined;
	const until = resets ? { resetsAt: resets } : {};
	const spendingLimit = answer?.headers.get(SPENDING_LIMIT);
	if (isLimitScope(spendingLimit)) {
		return { state: "Throttled", ...until, spendingLimit };
	}
	if (answer?.status === 402 || isOutOfCreditText(error)) return { state: "OutOfCredit", ...until };
	if (answer?.status === 429) return { state: "Throttled", ...until };
	if (isLimitText(error)) return { state: "Throttled" };
	if (answer?.status === 401 || answer?.status === 403) return { state: "ReconnectNeeded" };
	if (answer && mayHaveWorked(answer.status)) return { state: "Unavailable" };
	return null;
}

export const onOperatorsAccount = (fault: Fault | null): Fault | null =>
	fault?.state === "OutOfCredit" ? { ...fault, state: "Unavailable" } : fault;
