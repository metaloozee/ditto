const NO_TRANSITION_IS_THIS_FAR_MS = 36 * 60 * 60_000;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function timeZoneNamed(name: string | undefined): string | undefined {
	if (!name || name === "Etc/Unknown") return undefined;
	try {
		return new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone;
	} catch {
		return undefined;
	}
}

export const dateIn = (zone: string, instant: number) =>
	new Intl.DateTimeFormat("en-CA", {
		timeZone: zone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(instant);

function clockAsUtc(local: string): number | undefined {
	const parts = LOCAL.exec(local)?.slice(1).map(Number);
	if (!parts) return undefined;
	const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = parts;
	const clock = Date.UTC(year, month - 1, day, hour, minute);
	return new Date(clock).toISOString().startsWith(local) ? clock : undefined;
}

function offsetsIn(zone: string): (instant: number) => number {
	const format = new Intl.DateTimeFormat("en-US", {
		timeZone: zone,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		second: "numeric",
	});
	return (instant) => {
		const shown = Object.fromEntries(
			format.formatToParts(instant).map(({ type, value }) => [type, Number(value)]),
		);
		const { year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0 } = shown;
		const wholeSecond = Math.floor(instant / 1000) * 1000;
		return Date.UTC(year, month - 1, day, hour, minute, second) - wholeSecond;
	};
}

export function instantAt(local: string, zone: string): Date | undefined {
	const clock = clockAsUtc(local);
	if (clock === undefined) return undefined;
	const offsetAt = offsetsIn(zone);
	const before = offsetAt(clock - NO_TRANSITION_IS_THIS_FAR_MS);
	const after = offsetAt(clock + NO_TRANSITION_IS_THIS_FAR_MS);
	const firstTimeItShows = [clock - before, clock - after]
		.sort((a, b) => a - b)
		.find((instant) => instant + offsetAt(instant) === clock);
	if (firstTimeItShows !== undefined) return new Date(firstTimeItShows);
	let skippedFrom = clock - after;
	let skippedTo = clock - before;
	while (skippedTo - skippedFrom > 1) {
		const middle = Math.floor((skippedFrom + skippedTo) / 2);
		if (offsetAt(middle) === before) skippedFrom = middle;
		else skippedTo = middle;
	}
	return new Date(skippedTo);
}

export function timeIn(zone: string, instant: Date | string): string {
	const said = new Intl.DateTimeFormat("en-US", {
		timeZone: zone,
		weekday: "long",
		year: "numeric",
		month: "long",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	}).format(new Date(instant));
	return `${said.replace(/\s/g, " ")} (${zone})`;
}
