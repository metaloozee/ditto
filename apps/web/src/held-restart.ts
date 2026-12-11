// How often a taken-over computer whose restart failed is tried again (#94).

/** How long a taken-over computer whose restart failed first waits before it is tried again. */
export const RESTART_RETRY_SECONDS = 15;

/** The longest a taken-over computer whose restarts keep failing waits between tries. */
const RESTART_RETRY_MAX_SECONDS = 5 * 60;

/** How long restarts of a taken-over computer may keep failing before it stays stopped. */
const RESTART_GIVE_UP_SECONDS = 30 * 60;

/**
 * Seconds until the next try at restarting a taken-over computer after `failures` tries in a row
 * failed, the first `failingFor` seconds ago: doubling from 15 s up to 5 min, or null once they
 * have failed for 30 min, when the computer stays stopped as after the owner's stop.
 */
export function nextRestartTry(failures: number, failingFor: number): number | null {
	if (failingFor >= RESTART_GIVE_UP_SECONDS) return null;
	const doubled = RESTART_RETRY_SECONDS * 2 ** Math.max(0, failures - 1);
	return Math.min(doubled, RESTART_RETRY_MAX_SECONDS);
}

/**
 * The failed tries in a row at restarting a taken-over computer, when the first was, and whether
 * they gave up. Kept until the computer starts or the owner stops it.
 */
export interface RestartFailures {
	count: number;
	since: number;
	gaveUp?: true;
}

/**
 * The failures once a try at `now` failed too, and seconds until the next try, or null once they
 * give up. A try after they gave up was the owner's reclaim, so it counts from scratch.
 */
export function restartFailed(
	failed: RestartFailures | undefined,
	now: number,
): { failures: RestartFailures; wait: number | null } {
	const before = failed?.gaveUp ? undefined : failed;
	const failures = { count: (before?.count ?? 0) + 1, since: before?.since ?? now };
	const wait = nextRestartTry(failures.count, (now - failures.since) / 1000);
	return { failures: wait === null ? { ...failures, gaveUp: true } : failures, wait };
}

/**
 * Whether the owner's reclaim starts a stopped, taken-over computer at once: one whose restart
 * failed, whether its next try waits or the tries gave up.
 */
export function reclaimRestarts(failed: RestartFailures | undefined): boolean {
	return failed !== undefined;
}
