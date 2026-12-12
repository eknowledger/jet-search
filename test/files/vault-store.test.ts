import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDocSegment, DocSegment } from "../../src/files/engine/segment";
import { DOC_INDEX_VERSION } from "../../src/files/worker/router";
import { vaultStore } from "../../src/files/worker/vault-store";
import { corpus } from "./corpus";
import { fakeOpfs } from "./opfs-fake";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("the vault's files index store", () => {
	it("keeps its postings in files as a last resort, where they can be had", async () => {
		const fs = fakeOpfs();
		fs.install();
		const store = await vaultStore("vault", { idb: new IDBFactory(), lastResort: true, onTaken: () => undefined });
		const seg = DocSegment.of(buildDocSegment(corpus(9, 20).files));
		const manifest = { version: DOC_INDEX_VERSION, segments: [7], dead: [[]], nextFile: 1, nextSegment: 8 };
		await store.commit({ manifest, putSegments: [[7, { head: seg.buffer, postings: seg.postings }]] });
		expect(fs.names("jet-docs/vault")).toEqual(["7.postings"]);
		expect((await store.open()).segments.get(7)?.postings?.byteLength).toBe(seg.postings.byteLength);
	});

	it("does without postings files as a last resort when their folder cannot be had", async () => {
		let asked = 0;
		vi.stubGlobal(
			"navigator",
			Object.assign(Object.create(navigator) as object, {
				storage: {
					getDirectory: () => (asked++, Promise.reject(new DOMException("storage failed", "UnknownError"))),
				},
			}),
		);
		vi.stubGlobal("FileSystemSyncAccessHandle", class {});
		const idb = new IDBFactory();
		await expect(vaultStore("vault", { idb, onTaken: () => undefined })).rejects.toThrow(/storage failed/);
		const store = await vaultStore("vault", { idb, lastResort: true, onTaken: () => undefined });
		expect((await store.open()).manifest).toBeNull();
		expect(asked).toBe(2);
	});

	it("is kept in memory where there is no IndexedDB", async () => {
		const store = await vaultStore("vault", { idb: undefined, onTaken: () => undefined });
		expect(store.kind).toBe("memory");
	});
});
