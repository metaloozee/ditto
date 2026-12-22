import * as z from "zod/mini";

import type { AuthEnv } from "./auth.ts";
import { codeMessage } from "./code-message.ts";
import type { CodeEmail } from "./email-code.ts";

const rejection = z.catch(
	z.object({
		name: z.catch(z.optional(z.string()), undefined),
		message: z.catch(z.optional(z.string()), undefined),
	}),
	{ name: undefined, message: undefined },
);

export async function sendCodeEmail(env: AuthEnv, email: CodeEmail) {
	const response = await fetch(`${env.RESEND_BASE_URL ?? "https://api.resend.com"}/emails`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${env.RESEND_API_KEY}`,
			"content-type": "application/json",
		},
		body: JSON.stringify({
			from: env.RESEND_FROM,
			to: [email.to],
			...codeMessage(email),
		}),
	}).catch(() => {
		console.error("Email delivery failed before Resend returned an HTTP response");
		throw new Error("Resend connection failed");
	});
	if (!response.ok) {
		const answer: unknown = await response.json().catch(() => null);
		const { name, message } = rejection.parse(answer);
		const reason = [name, message]
			.filter((part) => part !== undefined)
			.join(": ")
			.replace(/[^\s<>"]+@[^\s<>"]+/g, "<address>")
			.slice(0, 300);
		console.error(
			`Resend rejected email delivery (HTTP ${response.status}): ${reason || "no reason given"}`,
		);
		throw new Error("Resend rejected email delivery");
	}
}
