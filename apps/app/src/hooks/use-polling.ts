import { useCallback, useEffect, useRef } from "react";

interface Polling<T> {
	read: () => Promise<T | null | undefined>;
	onAnswer: (answer: T) => void;
	onNoAnswer?: () => void;
	everyMs: number;
	enabled?: boolean;
	subject?: string | undefined;
}

const HIDDEN_PAGE_READS_EVERY_MS = 60_000;

export function readAtThePagePace(read: () => void, everyMs: number): () => void {
	let timer: number | undefined;
	const isHidden = () => document.visibilityState === "hidden";
	const keepPace = () => {
		window.clearInterval(timer);
		const pace = isHidden() ? Math.max(everyMs, HIDDEN_PAGE_READS_EVERY_MS) : everyMs;
		timer = window.setInterval(read, pace);
	};
	const onVisibilityChange = () => {
		if (!isHidden()) read();
		keepPace();
	};
	read();
	keepPace();
	document.addEventListener("visibilitychange", onVisibilityChange);
	return () => {
		window.clearInterval(timer);
		document.removeEventListener("visibilitychange", onVisibilityChange);
	};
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
		const stop = readAtThePagePace(() => void readNow(), everyMs);
		return () => {
			stop();
			dropReadsUnderWay();
		};
	}, [enabled, everyMs, subject, readNow, dropReadsUnderWay]);

	return { readNow, dropReadsUnderWay };
}
