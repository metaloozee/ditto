import { useCallback, useEffect, useRef } from "react";

interface Polling<T> {
	read: () => Promise<T | null | undefined>;
	onAnswer: (answer: T) => void;
	onNoAnswer?: () => void;
	everyMs: number;
	enabled?: boolean;
	subject?: string | undefined;
}

export function usePolling<T>({
	read,
	onAnswer,
	onNoAnswer,
	everyMs,
	enabled = true,
	subject,
}: Polling<T>) {
	const latest = useRef({ read, onAnswer, onNoAnswer });
	useEffect(() => {
		latest.current = { read, onAnswer, onNoAnswer };
	});

	const lastStarted = useRef(0);
	const lastSettled = useRef(0);
	const dropReadsUnderWay = useCallback(() => {
		lastSettled.current = ++lastStarted.current;
	}, []);
	const readNow = useCallback(async () => {
		const started = ++lastStarted.current;
		const answer = await latest.current.read();
		const overtaken = started < lastSettled.current;
		if (overtaken) return;
		if (answer === null || answer === undefined) return latest.current.onNoAnswer?.();
		lastSettled.current = started;
		latest.current.onAnswer(answer);
	}, []);

	useEffect(() => {
		if (!enabled) return;
		void readNow();
		const timer = window.setInterval(() => void readNow(), everyMs);
		return () => {
			window.clearInterval(timer);
			dropReadsUnderWay();
		};
	}, [enabled, everyMs, subject, readNow, dropReadsUnderWay]);

	return { readNow, dropReadsUnderWay };
}
