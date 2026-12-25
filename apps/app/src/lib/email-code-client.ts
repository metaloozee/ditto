import { useHydrated, useLocation, useRouter, type HistoryState } from "@tanstack/react-router";
import { useRef, useState } from "react";
import * as z from "zod/mini";

import {
	codeResentToast,
	resendFailedToast,
	type CodeStatus,
	type SignUpDetails,
} from "#/components/auth.tsx";
import { toast, type ToastInput } from "#/components/ui/toast.tsx";
import { useCountdown } from "#/hooks/use-countdown.ts";
import { authClient } from "#/lib/auth-client.ts";

declare module "@tanstack/react-router" {
	interface HistoryState {
		resendAt?: number;
	}
}

export function useEmailCodeHistory<K extends "email" | "signUp">(key: K) {
	const hydrated = useHydrated();
	const state = useLocation({ select: (location) => location.state });
	const saved: HistoryState[K] = state[key];
	const resendAt = state.resendAt ?? 0;
	const last = useRef(saved);
	if (saved) last.current = saved;
	return { hydrated, value: hydrated ? last.current : undefined, resendAt };
}

export function useDownloadHome() {
	const router = useRouter();
	return () => void router.loadRouteChunk(router.routesById["/_account/"])?.catch(() => {});
}

export type CodeFailure = { code?: string; attemptsLeft?: number; retryAfter?: number };

export type CodeResult<T> = { ok: true; data: T } | { ok: false; error: CodeFailure };

const refusal = z.object({
	code: z.catch(z.optional(z.string()), undefined),
	attemptsLeft: z.catch(z.optional(z.number()), undefined),
});

async function post<T>(
	path: string,
	body: unknown,
	answer: z.ZodMiniType<T>,
): Promise<CodeResult<T>> {
	const response = await fetch(`/api/auth${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	}).catch(() => undefined);
	if (!response) return { ok: false, error: {} };
	const json: unknown = await response.json().catch(() => null);
	if (response.ok) {
		const read = answer.safeParse(json);
		return read.success ? { ok: true, data: read.data } : { ok: false, error: {} };
	}
	const retryAfter = Number(response.headers.get("x-retry-after"));
	return {
		ok: false,
		error: { ...refusal.safeParse(json).data, retryAfter: retryAfter > 0 ? retryAfter : undefined },
	};
}

export type CodeOutcome = "signed-in" | "account-exists" | "wrong-method";

const resendWait = z.object({ resendIn: z.number() });

export const sendSignUpCode = (email: string) =>
	post("/email-code/sign-up/send", { email }, resendWait);

export const verifySignUpCode = ({ firstName, lastName, email }: SignUpDetails, code: string) =>
	post(
		"/email-code/sign-up/verify",
		{ firstName, lastName, email, code },
		z.object({ outcome: z.enum(["signed-in", "account-exists", "wrong-method"]) }),
	);

export const sendLinkEmailCode = () => post("/email-code/link-email/send", {}, resendWait);

export const cancelLinkEmailCode = () =>
	post("/email-code/link-email/cancel", {}, z.object({ cancelled: z.literal(true) }));

export const verifyLinkEmailCode = (code: string) =>
	post("/email-code/link-email/verify", { code }, z.object({ outcome: z.literal("linked") }));

export async function sendSignInCode(email: string): Promise<CodeResult<{ resendIn: number }>> {
	let resendIn = 0;
	let retryAfter = 0;
	const result = await authClient.emailOtp
		.sendVerificationOtp({
			email,
			type: "sign-in",
			fetchOptions: {
				onResponse: ({ response }) => {
					resendIn = Number(response.headers.get("x-resend-in"));
					retryAfter = Number(response.headers.get("x-retry-after"));
				},
			},
		})
		.catch(() => undefined);
	return result?.data?.success
		? { ok: true, data: { resendIn } }
		: { ok: false, error: { code: result?.error?.code, retryAfter } };
}

export async function verifySignInCode(
	email: string,
	otp: string,
): Promise<CodeResult<{ outcome: "signed-in" }>> {
	const result = await authClient.signIn.emailOtp({ email, otp }).catch(() => undefined);
	return result?.data
		? { ok: true, data: { outcome: "signed-in" } }
		: { ok: false, error: { code: result?.error?.code } };
}

export function resendAtFrom(result: CodeResult<{ resendIn: number }>) {
	const wait = result.ok ? result.data.resendIn : (result.error.retryAfter ?? 0);
	return Date.now() + wait * 1000;
}

const codeThrottledToast: ToastInput = {
	id: "code-throttled",
	state: "error",
	message: "Too many tries",
	description: "Wait a moment, then enter the code again.",
};

export function useEmailCode<Outcome extends CodeOutcome | "linked">({
	resendAt: initialResendAt,
	send,
	verify,
	onOutcome,
	onInterrupted,
	resentToast = codeResentToast,
}: {
	resendAt: number;
	send: () => Promise<CodeResult<{ resendIn: number }>>;
	verify: (code: string) => Promise<CodeResult<{ outcome: Outcome }>>;
	onOutcome: (outcome: Outcome) => void;
	onInterrupted?: () => void;
	resentToast?: ToastInput;
}) {
	const [status, setStatus] = useState<CodeStatus>({ kind: "sent" });
	const [pending, setPending] = useState(false);
	const [resending, setResending] = useState(false);
	const [resendAt, setResendAt] = useState(initialResendAt);
	const resendIn = useCountdown(resendAt);
	const busy = useRef(false);

	return {
		status,
		pending,
		resending,
		resendIn,
		resend: async () => {
			if (busy.current) return;
			busy.current = true;
			setResending(true);
			const result = await send();
			busy.current = false;
			setResending(false);
			setResendAt(resendAtFrom(result));
			if (!result.ok && result.error.code === "UNAUTHORIZED" && onInterrupted)
				return onInterrupted();
			if (!result.ok) return toast(resendFailedToast);
			setStatus({ kind: "sent" });
			toast(resentToast);
		},
		verify: async (code: string) => {
			if (busy.current) return;
			busy.current = true;
			setPending(true);
			const result = await verify(code);
			setPending(false);
			if (!result.ok || (result.data.outcome !== "signed-in" && result.data.outcome !== "linked"))
				busy.current = false;
			if (result.ok) {
				const { outcome } = result.data;
				if (outcome !== "signed-in" && outcome !== "linked") return onOutcome(outcome);
				setStatus({ kind: "verified" });
				setTimeout(() => onOutcome(outcome), 700);
				return;
			}
			const { code: reason, attemptsLeft } = result.error;
			if ((reason === "UNAUTHORIZED" || reason === "LINK_INTERRUPTED") && onInterrupted)
				return onInterrupted();
			if (reason === "INVALID_OTP") setStatus({ kind: "invalid" });
			else if (reason === "INVALID_CODE" && attemptsLeft)
				setStatus({ kind: "invalid", attemptsLeft });
			else if (reason === "TOO_MANY_ATTEMPTS") setStatus({ kind: "locked" });
			else if (reason === "CODE_EXPIRED") setStatus({ kind: "expired" });
			else toast(codeThrottledToast);
		},
	};
}
