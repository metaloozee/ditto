import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { PROBLEMS } from "#/components/apps.tsx";
import { toast } from "#/components/ui/toast.tsx";
import type { ConnectReturn } from "#/lib/apps.ts";

export function useReconnectReturn(outcome: ConnectReturn["outcome"] | undefined) {
	const navigate = useNavigate();
	useEffect(() => {
		if (!outcome) return;
		if (outcome !== "connected") {
			toast({
				id: "notice-apps",
				state: "error",
				message: "You aren’t signed in again yet",
				description: PROBLEMS[outcome]("the app"),
			});
		}
		void navigate({
			to: "/",
			search: ({ workThread }) => (workThread ? { workThread } : {}),
			replace: true,
		});
	}, [outcome, navigate]);
}
