import "fake-indexeddb/auto";
import { IDBDatabase, IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOC_INDEX_VERSION } from "../../src/files/worker/router";
import { BLOCKED_MS, idbDocStore } from "../../src/files/worker/store";

const manifest = (segments: number[]) => ({
	version: DOC_INDEX_VERSION,
	segments,
	dead: segments.map(() => []),
	nextFile: 1,
	nextSegment: 10,
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

/** Open `name` at `version` as another build would (creating no stores); resolves to the connection, or to "blocked". */
const openAs = (factory: IDBFactory, name: string, version: number, wait = 2000) =>
	new Promise<IDBDatabase | "blocked">((resolve, reject) => {
		const r = factory.open(name, version);
		const timer = setTimeout(() => resolve("blocked"), wait);
		r.onsuccess = () => {
			clearTimeout(timer);
			resolve(r.result);
		};
		r.onerror = () => reject(r.error);
	});

describe("the files index store", () => {
	it("writes a commit that deletes segments, and a clear, to disk before it resolves", async () => {
		const store = idbDocStore("vault", new IDBFactory());
		const writes: string[] = [];
		const transaction = IDBDatabase.prototype.transaction;
		vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (this: IDBDatabase, ...a) {
			const t = transaction.apply(this, a);
			if (t.mode === "readwrite") writes.push(t.durability);
			return t;
		});
		const head = new ArrayBuffer(8);
		await store.commit({
			manifest: manifest([1, 2]),
			putSegments: [
				[1, { head }],
				[2, { head }],
			],
		});
		await store.commit({ manifest: manifest([2]), deleteSegments: [1] });
		await store.clear();
		// The files of the segments it deletes are removed after it: a commit lost would name them.
		expect(writes).toEqual(["default", "strict", "strict"]);
	});

	it("lets go of its database when a newer version of the plugin opens it", async () => {
		const factory = new IDBFactory();
		const store = idbDocStore("vault", factory);
		await store.commit({ manifest: manifest([]) });
		const newer = await openAs(factory, "jet-docs/vault", 99);
		expect(newer).not.toBe("blocked");
		(newer as IDBDatabase).close();
	});

	it("says when a newer version of the plugin took its database, so the window that cannot write any more ends", async () => {
		const factory = new IDBFactory();
		let closed = 0;
		const store = idbDocStore("vault", factory, () => closed++);
		await store.commit({ manifest: manifest([]) });
		expect(closed).toBe(0);
		const newer = await openAs(factory, "jet-docs/vault", 99);
		expect(newer).not.toBe("blocked");
		expect(closed).toBe(1);
		(newer as IDBDatabase).close();
	});

	it("waits for an older version that holds its database, then says so, and opens once it is let go", async () => {
		const factory = new IDBFactory();
		const older = await openAs(factory, "jet-docs/vault", 1);
		if (older === "blocked") throw new Error("not opened");
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const store = idbDocStore("vault", factory);
		const opening = store.open();
		const failed = expect(opening).rejects.toThrow(/older version/);
		// The database's own turns (not timers) until the open is blocked, then the wait.
		for (let i = 0; i < 20; i++) await new Promise((res) => setImmediate(res));
		await vi.advanceTimersByTimeAsync(BLOCKED_MS);
		await failed;
		vi.useRealTimers();
		older.close();
		expect((await store.open()).manifest).toBeNull();
	});
});
