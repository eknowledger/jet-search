import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { vaultStore } from "../../src/files/worker/vault-store";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("the vault's files index store", () => {
	it("does without postings files as a last resort when their folder can never be had", async () => {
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
		expect(asked).toBe(1);
	});

	it("is kept in memory where there is no IndexedDB", async () => {
		const store = await vaultStore("vault", { idb: undefined, onTaken: () => undefined });
		expect(store.kind).toBe("memory");
	});
});
