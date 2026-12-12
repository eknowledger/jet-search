import { afterEach, describe, expect, it, vi } from "vitest";
import { timers, wait } from "../../src/files/worker/timers";

afterEach(() => {
	vi.useRealTimers();
});

describe("the doc worker's timers", () => {
	it("wait the time asked, and set and clear a timer", async () => {
		vi.useFakeTimers();
		let waited = false;
		void wait(100).then(() => (waited = true));
		await vi.advanceTimersByTimeAsync(99);
		expect(waited).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(waited).toBe(true);
		let fired = false;
		timers().clearTimeout(timers().setTimeout(() => (fired = true), 10));
		await vi.advanceTimersByTimeAsync(10);
		expect(fired).toBe(false);
	});
});
