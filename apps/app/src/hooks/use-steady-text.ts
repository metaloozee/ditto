import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { cutAt, HELD_MS, typedTo } from "#/lib/steady-text.ts";

export function useSteadyText(text: string, running: boolean): string {
	const [shown, setShown] = useState(text);
	const still = useReducedMotion() ?? false;
	const typed = useRef({ text, length: text.length, heardAt: 0, movedAt: 0 });
	useEffect(() => {
		const was = typed.current;
		const continues = was.text.trim() !== "" && text.startsWith(was.text);
		const now = performance.now();
		if (!continues) Object.assign(was, { length: 0, heardAt: now });
		if (!continues || was.length >= was.text.length) was.movedAt = now;
		was.text = text;
		let frame = 0;
		const type = (at: number) => {
			const isHeld = running && was.length === 0 && at - was.heardAt < HELD_MS;
			if (!isHeld) {
				const elapsed = Math.max(0, at - was.movedAt);
				was.length = still
					? text.length
					: typedTo(was.length, text.length, elapsed, running ? "running" : "ended");
				setShown(cutAt(text, was.length));
			}
			was.movedAt = at;
			if (was.length < text.length) frame = requestAnimationFrame(type);
		};
		if (!text.trim()) setShown("");
		else if (was.length < text.length) frame = requestAnimationFrame(type);
		return () => cancelAnimationFrame(frame);
	}, [text, running, still]);
	return text.startsWith(shown) ? shown : "";
}
