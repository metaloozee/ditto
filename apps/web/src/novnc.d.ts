// The part of noVNC's RFB client the live view uses (docs/API.md in the package), which ships no types.
declare module "@novnc/novnc" {
	export default class RFB extends EventTarget {
		constructor(target: HTMLElement, url: string);
		viewOnly: boolean;
		scaleViewport: boolean;
		focusOnClick: boolean;
		background: string;
		disconnect(): void;
	}
}
