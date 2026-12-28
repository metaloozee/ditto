import type { DeskDecision, DeskRequest } from "#/components/desk.tsx";

const NOW = "2:31 PM";

export function settle(
	request: DeskRequest,
	decision: DeskDecision,
	where: "desk" | "conversation",
): DeskRequest {
	if (request.kind === "approval" && decision.kind === "approval") {
		const given = decision.decision;
		const label =
			given === "decline" ? "Denied" : given === "always" ? "Always allowed" : "Allowed once";
		return {
			...request,
			answered: { label, where, at: NOW },
			approval: {
				...request.approval,
				status: given === "decline" ? "declined" : "used",
				always: given === "always",
			},
		};
	}
	if (request.kind === "site" && decision.kind === "site") {
		const refused = decision.answer.kind === "not-now";
		return {
			...request,
			answered: { label: refused ? "Not now" : `${request.site.host} allowed`, where, at: NOW },
			site: { ...request.site, status: refused ? "declined" : "allowed", answer: decision.answer },
		};
	}
	if (request.kind === "site" && decision.kind === "undo-site") {
		return {
			...request,
			answered: undefined,
			site: { host: request.site.host, status: "pending" },
		};
	}
	if (request.kind === "uncertain" && decision.kind === "uncertain") {
		return {
			...request,
			answered: {
				label: decision.decision === "once" ? "One more try" : "Not tried again",
				where,
				at: NOW,
			},
			uncertain: { ...request.uncertain, status: decision.decision },
		};
	}
	return request;
}
