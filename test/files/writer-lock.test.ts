import { describe, expect, it } from "vitest";
import { type Locks, writerLock } from "../../src/files/worker/writer-lock";

/**
 * Web Locks across workers, in memory: one lock at a time, waiting requests granted in order, and a
 * worker's lock and requests let go when it ends.
 */
const fakeLocks = () => {
	let holder: string | null = null;
	const waiting: Array<{ worker: string; fn: (lock: unknown) => unknown }> = [];
	const grant = (worker: string, fn: (lock: unknown) => unknown): void => {
		holder = worker;
		void fn({ name: "lock" });
	};
	return {
		of: (worker: string): Locks => ({
			request(_name, opts, fn) {
				if (holder === null) grant(worker, fn);
				else if (opts.ifAvailable) void fn(null);
				else waiting.push({ worker, fn });
				return Promise.resolve();
			},
		}),
		end(worker: string): void {
			for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i]?.worker === worker) waiting.splice(i, 1);
			if (holder !== worker) return;
			holder = null;
			const next = waiting.shift();
			if (next) grant(next.worker, next.fn);
		},
		holder: () => holder,
	};
};

describe("the files index's writer lock", () => {
	it("is held by the first worker; one that only reads is told when it is let go, so its window's next worker writes", async () => {
		const locks = fakeLocks();
		const told: string[] = [];
		expect(await writerLock(locks.of("first"), "jet-docs/vault", () => told.push("first"))).toBe(true);
		// A window whose worker started while the first held it (a reload, Files off and on).
		expect(await writerLock(locks.of("reader"), "jet-docs/vault", () => told.push("reader"))).toBe(false);
		expect(told).toEqual([]);
		locks.end("first");
		expect(told).toEqual(["reader"]);
		expect(locks.holder()).toBe("reader");
		// The window ends that worker, and its next one writes.
		locks.end("reader");
		expect(await writerLock(locks.of("next"), "jet-docs/vault", () => told.push("next"))).toBe(true);
		expect(told).toEqual(["reader"]);
	});

	it("is the writer's where there are no Web Locks", async () => {
		expect(await writerLock(undefined, "jet-docs/vault", () => undefined)).toBe(true);
	});
});
