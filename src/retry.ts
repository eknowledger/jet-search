/**
 * A download asked for again when the server was busy or no answer came: a few times, a little later each time,
 * so one busy moment on the server does not leave a file missing. A file that is not there, or that comes back
 * wrong, is not asked for again.
 */

/** A GET that did not come back: its HTTP status (null when no answer came) and the wait the server asked for. */
export class HttpError extends Error {
	constructor(
		readonly url: string,
		readonly status: number | null,
		/** Retry-After, in seconds; null when the server said nothing. */
		readonly retryAfter: number | null = null,
	) {
		super(status === null ? `${url}: no answer` : `${url}: HTTP ${status}`);
	}
}

/** Tries in all, the first one included. */
export const TRIES = 5;
/** The wait before the second try; it doubles each time after. */
const FIRST_WAIT_MS = 1000;
/** No wait is longer, whatever the server asks. */
const LONGEST_WAIT_MS = 30_000;
/** Busy or limited answers: asking again a moment later may work. A 500 is an error of its own, not a busy server. */
const BUSY = new Set([429, 502, 503, 504]);

/**
 * How long to wait after the `tries`-th try failed with `e`, or null when it is not worth asking again. The wait
 * is a half to one and a half times its share, so files that failed together do not all come back together.
 */
export const retryDelay = (tries: number, e: unknown, random: () => number = Math.random): number | null => {
	if (tries >= TRIES || !(e instanceof HttpError)) return null;
	if (e.status !== null && !BUSY.has(e.status)) return null;
	const own = FIRST_WAIT_MS * 2 ** (tries - 1) * (0.5 + random());
	return Math.min(Math.max(own, (e.retryAfter ?? 0) * 1000), LONGEST_WAIT_MS);
};

/** The server's Retry-After, in seconds from `now`: a number of seconds or a date. Null when absent or unreadable. */
export const retryAfter = (headers: Record<string, string>, now = Date.now()): number | null => {
	const name = Object.keys(headers).find((k) => k.toLowerCase() === "retry-after");
	const v = name === undefined ? "" : (headers[name] ?? "").trim();
	if (/^\d+$/.test(v)) return Number(v);
	const at = Date.parse(v);
	return Number.isNaN(at) ? null : Math.max(0, Math.round((at - now) / 1000));
};

export type RetryOptions = {
	/** Resolves after `ms`. */
	wait: (ms: number) => Promise<void>;
	random?: () => number;
	/** True once nothing more is to be asked for (the window that wanted the file has closed). */
	stopped?: () => boolean;
};

/** `get`, asked again as `retryDelay` says; the last failure is thrown when it is not asked again. */
export const withRetries = async <T>(get: () => Promise<T>, o: RetryOptions): Promise<T> => {
	for (let tries = 1; ; tries++) {
		try {
			return await get();
		} catch (e) {
			const ms = retryDelay(tries, e, o.random);
			if (ms === null || o.stopped?.()) throw e;
			await o.wait(ms);
			if (o.stopped?.()) throw e;
		}
	}
};
