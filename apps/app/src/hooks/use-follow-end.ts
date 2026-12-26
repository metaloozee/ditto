import { type RefObject, useLayoutEffect, useRef } from "react";

const NEAR_PX = 2;

export function useFollowEnd(inside: RefObject<HTMLElement | null>, content: string): void {
	const heightBefore = useRef<number>(undefined);
	useLayoutEffect(() => {
		const viewport = inside.current?.closest<HTMLElement>("[data-slot=message-scroller-viewport]");
		if (!viewport) return;
		const { scrollTop, clientHeight, scrollHeight } = viewport;
		const before = heightBefore.current;
		heightBefore.current = scrollHeight;
		const wasAtEnd = before !== undefined && before - scrollTop - clientHeight <= NEAR_PX;
		if (wasAtEnd && scrollHeight > before) viewport.scrollTop = scrollHeight;
	}, [inside, content]);
}
