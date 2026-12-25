import { useSyncExternalStore } from "react";

function onVisibilityChange(changed: () => void) {
	document.addEventListener("visibilitychange", changed);
	return () => document.removeEventListener("visibilitychange", changed);
}

export const useVisible = () =>
	useSyncExternalStore(
		onVisibilityChange,
		() => document.visibilityState === "visible",
		() => true,
	);
