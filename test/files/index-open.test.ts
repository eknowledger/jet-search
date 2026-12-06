import { describe, expect, it } from "vitest";
import type { PoolWorkerLike } from "../../src/files/pool/pool";
import { indexOpener, type OpenWorld } from "../../src/files/worker/index-open";
import { memoryDocStore } from "../../src/files/worker/store";
import type { Locks } from "../../src/files/worker/writer-lock";

/** A macrotask: every promise settled by now has run its callbacks. */
const turn = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
/** Two: a timer those callbacks set has fired too. */
const turns = async (): Promise<void> => {
	await turn();
	await turn();
};

/**
 * Web Locks where another window holds the writer's lock: this one only reads, and its wait for the lock
 * is granted when `letGo` is called (later than the request, as the browser does).
 */
const heldElsewhere = () => {
	let waiting: (() => void) | null = null;
	const locks: Locks = {
		request(_name, opts, fn) {
			if (opts.ifAvailable) void fn(null);
			else waiting = () => void fn({ name: "lock" });
			return Promise.resolve();
		},
	};
	return { locks, letGo: () => waiting?.() };
};

/** An opener with a store in memory, no extraction worker started, and what it told the main thread. */
const world = (over: Partial<OpenWorld> = {}) => {
	const told: string[] = [];
	const stores: Array<{ lastResort: boolean }> = [];
	const open = indexOpener({
		locks: undefined,
		spawner: () => () => ({}) as PoolWorkerLike,
		cores: 2,
		store: (_vaultId, { lastResort }) => (stores.push({ lastResort }), Promise.resolve(memoryDocStore())),
		readBinary: () => Promise.reject(new Error("not read")),
		onlineOnly: () => Promise.resolve(false),
		onProgress: () => undefined,
		ended: () => told.push("ended"),
		...over,
	});
	return { open, told, stores };
};

describe("the doc worker's open of its index", () => {
	it("ends a worker that only read once the writer lets go of its lock, so its window's next worker writes", async () => {
		const lock = heldElsewhere();
		const w = world({ locks: lock.locks });
		const r = await w.open("vault", "code");
		expect(w.told).toEqual([]);
		lock.letGo();
		await turns();
		expect(w.told).toEqual(["ended"]);
		r.stop();
	});

	it("ends a worker granted the lock as it opens only once the open's answer has gone out", async () => {
		const lock = heldElsewhere();
		const w = world({ locks: lock.locks });
		// Answered as the doc worker answers a request: the router kept, then its stats posted.
		const open = async () => await w.open("vault", "code");
		const handle = async () => (await open()).stats();
		const answered = handle().then(() => w.told.push("answer"));
		lock.letGo();
		await answered;
		await turns();
		expect(w.told).toEqual(["answer", "ended"]);
		(await w.open("vault", "code")).stop();
	});

	it("opens as a last resort only where it writes: a window that only reads fails and is tried again", async () => {
		const writes = world();
		(await writes.open("vault", "code", { lastResort: true })).stop();
		const reads = world({ locks: heldElsewhere().locks });
		(await reads.open("vault", "code", { lastResort: true })).stop();
		expect([...writes.stores, ...reads.stores]).toEqual([{ lastResort: true }, { lastResort: false }]);
	});

	it("opens once per worker", async () => {
		const w = world();
		const first = w.open("vault", "code");
		expect(w.open("vault", "code")).toBe(first);
		(await first).stop();
		expect(w.stores).toHaveLength(1);
	});

	it("fails where no extraction worker can start", async () => {
		await expect(world({ spawner: null }).open("vault", "code")).rejects.toThrow(/extraction workers/);
		await expect(world().open("vault", undefined)).rejects.toThrow(/extraction workers/);
	});
});
