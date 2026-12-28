/**
 * A download asked for again when the server was busy, refused it for a moment or sent no answer: a few times, a
 * little later each time, so one busy moment on the server does not leave a file missing. A file that is not
 * there, or that comes back wrong, is not asked for again.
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

/** Tries in all, the first one included, unless a caller asks for fewer. */
export const TRIES = 5;
/** The wait before the second try; it doubles each time after. */
const FIRST_WAIT_MS = 1000;
/** No wait is longer, whatever the server asks. */
const LONGEST_WAIT_MS = 30_000;
/**
 * Answers that asking again a moment later may change: a server too busy, overloaded or timed out (5xx), a limit
 * on requests (429), or a refusal a CDN gives while it fetches the file itself (403). Not a file that is not
 * there (404) or a request that is wrong (400).
 */
const AGAIN = new Set([403, 408, 429, 500, 502, 503, 504]);

/**
 * How long to wait after the `tries`-th try failed with `e`, or null when it is not worth asking again. The wait
 * is a half to one and a half times its share, so files that failed together do not all come back together. No
 * answer is asked again once only: a dropped connection comes back, while offline every try would fail the
 * same way. A server that asks for a longer wait than the longest is not asked again.
 */
export const retryDelay = (
	tries: number,
	e: unknown,
	random: () => number = Math.random,
	most: number = TRIES,
): number | null => {
	if (tries >= most || !(e instanceof HttpError)) return null;
	if (e.status === null ? tries > 1 : !AGAIN.has(e.status)) return null;
	const asked = (e.retryAfter ?? 0) * 1000;
	if (asked > LONGEST_WAIT_MS) return null;
	const own = FIRST_WAIT_MS * 2 ** (tries - 1) * (0.5 + random());
	return Math.min(Math.max(own, asked), LONGEST_WAIT_MS);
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
	/** Tries in all; `TRIES` when not given. */
	tries?: number;
};

/** `get`, asked again as `retryDelay` says; the last failure is thrown when it is not asked again. */
export const withRetries = async <T>(get: () => Promise<T>, o: RetryOptions): Promise<T> => {
	for (let tries = 1; ; tries++) {
		try {
			return await get();
		} catch (e) {
			const ms = retryDelay(tries, e, o.random, o.tries);
			if (ms === null || o.stopped?.()) throw e;
			await o.wait(ms);
			if (o.stopped?.()) throw e;
		}
	}
};
