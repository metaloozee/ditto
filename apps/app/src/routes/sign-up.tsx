import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import {
	noticeToast,
	CodeStep,
	oneOf,
	PROVIDERS,
	SignUpForm,
	type AuthNotice,
	type Provider,
	type SignUpDetails,
} from "#/components/auth.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { redirectIfSignedIn } from "#/lib/account.ts";
import { continueWith } from "#/lib/auth-client.ts";
import {
	resendAtFrom,
	sendSignUpCode,
	useDownloadHome,
	useEmailCode,
	useEmailCodeHistory,
	verifySignUpCode,
	type CodeOutcome,
} from "#/lib/email-code-client.ts";
import { forgetAccount } from "#/lib/known-account.ts";

const SIGN_UP_NOTICES = ["cancelled", "delivery-failed"] as const satisfies AuthNotice[];

type SignUpSearch = {
	step?: "verify";
	notice?: (typeof SIGN_UP_NOTICES)[number];
	provider?: Provider;
};

export const Route = createFileRoute("/sign-up")({
	beforeLoad: redirectIfSignedIn,
	head: () => ({ meta: [{ title: "Sign up · Ditto" }] }),
	validateSearch: (search): SignUpSearch => ({
		step: oneOf(["verify"], search.step),
		notice: oneOf(SIGN_UP_NOTICES, search.notice),
		provider: oneOf(Object.keys(PROVIDERS) as Provider[], search.provider),
	}),
	component: SignUp,
});

function SignUp() {
	const { step, notice, provider } = Route.useSearch();
	const { hydrated, value: details, resendAt } = useEmailCodeHistory("signUp");
	const navigate = useNavigate();
	const downloadHome = useDownloadHome();
	const [sending, setSending] = useState(false);

	const requestCode = async (next: SignUpDetails) => {
		setSending(true);
		const result = await sendSignUpCode(next.email);
		setSending(false);
		if (result.ok || result.error.code === "CODE_RECENTLY_SENT") {
			void navigate({
				to: "/sign-up",
				search: { step: "verify" },
				state: { signUp: next, resendAt: resendAtFrom(result) },
			});
			return downloadHome();
		}
		toast(noticeToast("delivery-failed", { onSignUp: () => {} }));
	};

	const finish = (outcome: CodeOutcome) => {
		if (outcome === "signed-in") {
			forgetAccount();
			return void navigate({ to: "/" });
		}
		void navigate({
			to: "/sign-in",
			search: { notice: outcome },
			state: { email: details?.email },
		});
	};

	useEffect(() => {
		if (!notice) return;
		toast(noticeToast(notice, { provider, onSignUp: () => void navigate({ to: "/sign-up" }) }));
		void navigate({ to: "/sign-up", search: { step }, state: true, replace: true });
	}, [notice, provider, step, navigate]);

	if (step === "verify" && !hydrated) return null;

	return (
		<main className="grid min-h-dvh place-items-center px-4 py-8 sm:px-8">
			{step === "verify" && details ? (
				<VerifyStep
					details={details}
					resendAt={resendAt}
					onOutcome={finish}
					onChangeEmail={() => void navigate({ to: "/sign-up", state: { signUp: details } })}
				/>
			) : (
				<SignUpForm
					key={details?.email}
					defaults={details}
					pending={sending}
					onEmail={(next) => void requestCode(next)}
					onProvider={continueWith}
				/>
			)}
		</main>
	);
}

function VerifyStep({
	details,
	resendAt,
	onOutcome,
	onChangeEmail,
}: {
	details: SignUpDetails;
	resendAt: number;
	onOutcome: (outcome: CodeOutcome) => void;
	onChangeEmail: () => void;
}) {
	const challenge = useEmailCode({
		resendAt,
		send: () => sendSignUpCode(details.email),
		verify: (code) => verifySignUpCode(details, code),
		onOutcome,
	});
	return (
		<CodeStep
			email={details.email}
			status={challenge.status}
			resendIn={challenge.resendIn}
			submitLabel="Create account"
			pending={challenge.pending}
			resending={challenge.resending}
			onSubmit={(code) => void challenge.verify(code)}
			onResend={() => void challenge.resend()}
			onChangeEmail={onChangeEmail}
		/>
	);
}
