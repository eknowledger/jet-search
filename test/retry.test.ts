import { describe, expect, it, vi } from "vitest";
import { HttpError, TRIES, retryDelay, retryAfter, withRetries } from "../src/retry";

const busy = (status: number | null, after: number | null = null) =>
	new HttpError("https://example.org/f", status, after);

describe("a download asked for again", () => {
	it("waits about a second, then two, four and eight, a little more or less each time", () => {
		const low = [1, 2, 3, 4].map((n) => retryDelay(n, busy(503), () => 0));
		const high = [1, 2, 3, 4].map((n) => retryDelay(n, busy(503), () => 0.999));
		expect(low).toEqual([500, 1000, 2000, 4000]);
		expect(high.map((ms) => Math.round(ms ?? 0))).toEqual([1499, 2998, 5996, 11992]);
	});

	it("is asked for again once only when no answer came, as offline every try fails the same way", () => {
		expect(retryDelay(1, busy(null), () => 0.5)).toBe(1000);
		expect(retryDelay(2, busy(null), () => 0.5)).toBeNull();
		expect(retryDelay(2, busy(503), () => 0.5)).toBe(2000);
	});

	it("is asked for again on a busy or timed-out server, a limit, a CDN's brief refusal, and when no answer came", () => {
		for (const s of [503, 502, 504, 500, 408, 429, 403, null]) expect(retryDelay(1, busy(s), () => 0.5)).toBe(1000);
	});

	it("is not asked for again when the file is not there or the request is wrong", () => {
		for (const s of [404, 410, 401, 400, 501]) expect(retryDelay(1, busy(s), () => 0.5)).toBeNull();
		expect(retryDelay(1, new Error("pins.mp4: 9 bytes, not 6"), () => 0.5)).toBeNull();
	});

	it(`gives up after ${TRIES} tries`, () => {
		expect(retryDelay(TRIES - 1, busy(503), () => 0.5)).not.toBeNull();
		expect(retryDelay(TRIES, busy(503), () => 0.5)).toBeNull();
	});

	it("gives up after as many tries as the caller asks for", () => {
		expect(retryDelay(2, busy(503), () => 0.5, 3)).toBe(2000);
		expect(retryDelay(3, busy(503), () => 0.5, 3)).toBeNull();
	});

	it("waits as long as the server asks when that is longer, up to half a minute", () => {
		expect(retryDelay(1, busy(429, 5), () => 0.5)).toBe(5000);
		expect(retryDelay(1, busy(429, 0), () => 0.5)).toBe(1000);
		expect(retryDelay(1, busy(429, 30), () => 0.5)).toBe(30_000);
		// Longer than that: not asked again, so the next place is tried at once.
		expect(retryDelay(1, busy(429, 3600), () => 0.5)).toBeNull();
	});

	it("reads the server's Retry-After as seconds or as a date, in any case of its name", () => {
		const now = Date.parse("2026-12-27T10:00:00Z");
		expect(retryAfter({ "retry-after": "7" }, now)).toBe(7);
		expect(retryAfter({ "Retry-After": "0" }, now)).toBe(0);
		expect(retryAfter({ "retry-after": "Sun, 27 Dec 2026 10:00:12 GMT" }, now)).toBe(12);
		expect(retryAfter({ "retry-after": "soon" }, now)).toBeNull();
		expect(retryAfter({}, now)).toBeNull();
	});
});

describe("withRetries", () => {
	const waits: number[] = [];
	const wait = vi.fn(async (ms: number) => void waits.push(ms));

	it("asks again after each busy answer until the file comes", async () => {
		waits.length = 0;
		const get = vi
			.fn()
			.mockRejectedValueOnce(busy(null))
			.mockRejectedValueOnce(busy(503))
			.mockResolvedValue("body");
		await expect(withRetries(get, { wait, random: () => 0.5 })).resolves.toBe("body");
		expect(get).toHaveBeenCalledTimes(3);
		expect(waits).toEqual([1000, 2000]);
	});

	it(`fails with the last answer after ${TRIES} tries`, async () => {
		waits.length = 0;
		const get = vi.fn().mockRejectedValue(busy(503));
		await expect(withRetries(get, { wait, random: () => 0.5 })).rejects.toMatchObject({ status: 503 });
		expect(get).toHaveBeenCalledTimes(TRIES);
	});

	it("tries only as often as asked", async () => {
		const get = vi.fn().mockRejectedValue(busy(503));
		await expect(withRetries(get, { wait, tries: 3 })).rejects.toMatchObject({ status: 503 });
		expect(get).toHaveBeenCalledTimes(3);
	});

	it("fails at once on an answer not worth asking again", async () => {
		waits.length = 0;
		const get = vi.fn().mockRejectedValue(busy(404));
		await expect(withRetries(get, { wait })).rejects.toMatchObject({ status: 404 });
		expect(get).toHaveBeenCalledTimes(1);
		expect(waits).toEqual([]);
	});

	it("asks no more once it is told to stop, while it waits", async () => {
		let stop = false;
		const get = vi.fn().mockRejectedValue(busy(503));
		const stopping = async () => {
			stop = true;
		};
		await expect(withRetries(get, { wait: stopping, stopped: () => stop })).rejects.toMatchObject({ status: 503 });
		expect(get).toHaveBeenCalledTimes(1);
	});
});
