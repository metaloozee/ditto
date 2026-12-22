import { useEffect, useState } from "react";

const secondsUntil = (at: number) => Math.max(0, Math.ceil((at - Date.now()) / 1000));

export function useCountdown(until: number): number {
	const [left, setLeft] = useState(() => secondsUntil(until));
	useEffect(() => {
		setLeft(secondsUntil(until));
		const timer = window.setInterval(() => {
			const now = secondsUntil(until);
			setLeft(now);
			if (now === 0) window.clearInterval(timer);
		}, 250);
		return () => window.clearInterval(timer);
	}, [until]);
	return left;
}
