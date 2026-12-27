/** When the row offering What's new is shown: after an update or a new install, until this version's What's new is seen. */

const VERSION = /^\d+\.\d+\.\d+$/;

/** Below 0, 0 or above 0, as `a` is older than, the same as or newer than `b`. */
export const compareVersions = (a: string, b: string): number => {
	const x = a.split(".").map(Number);
	const y = b.split(".").map(Number);
	for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
	return 0;
};

/** The newer of two versions seen (the synced one and this device's); one that is not a version is left out. */
export const higher = (a: string | null, b: string | null): string | null => {
	const ok = [a, b].filter((v): v is string => typeof v === "string" && VERSION.test(v));
	return ok.reduce<string | null>((m, v) => (m === null || compareVersions(v, m) > 0 ? v : m), null);
};

/** Due: the option is on and this version is newer than the one last seen (none seen: it is). */
export const rowDue = (o: { on: boolean; seen: string | null; current: string }): boolean =>
	o.on && (o.seen === null || compareVersions(o.current, o.seen) > 0);
