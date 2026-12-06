import "fake-indexeddb/auto";
import { IDBDatabase, IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOC_INDEX_VERSION } from "../../src/files/worker/router";
import { idbDocStore } from "../../src/files/worker/store";

const manifest = (segments: number[]) => ({
	version: DOC_INDEX_VERSION,
	segments,
	dead: segments.map(() => []),
	nextFile: 1,
	nextSegment: 10,
});

afterEach(() => {
	vi.restoreAllMocks();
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
});
