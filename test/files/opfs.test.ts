import { afterEach, describe, expect, it, vi } from "vitest";
import { opfsDir } from "../../src/files/worker/opfs";
import type { FileDir } from "../../src/files/worker/postings-files";
import { fakeOpfs } from "./opfs-fake";

afterEach(() => {
	vi.unstubAllGlobals();
});

const opened = async (fs: ReturnType<typeof fakeOpfs>): Promise<FileDir> => {
	fs.install();
	const dir = await opfsDir("vault");
	if (!dir) throw new Error("no folder");
	return dir;
};

describe("postings files in the origin's private file system", () => {
	it("open a missing file as none, and throw for one a handle that writes it holds", async () => {
		const fs = fakeOpfs();
		const dir = await opened(fs);
		expect(await dir.open("1.postings")).toBeNull();
		const w = await dir.create("1.postings");
		await expect(dir.open("1.postings")).rejects.toThrow(/held/);
		w.close();
		const r = await dir.open("1.postings");
		expect(r?.size).toBe(0);
		r?.close();
		expect(fs.counts.closed).toBe(fs.counts.opened);
	});

	it("are used only where two read-only handles can be open on one file at once, and leave no file of the check", async () => {
		const shared = fakeOpfs();
		await opened(shared);
		expect(shared.names("jet-docs/vault")).toEqual([]);
		expect(shared.counts.closed).toBe(shared.counts.opened);
		vi.unstubAllGlobals();
		// A browser that ignores read-only, or gives a file one handle at a time: no files (IndexedDB instead).
		const alone = fakeOpfs({ shared: false });
		alone.install();
		expect(await opfsDir("vault")).toBeNull();
		expect(alone.names("jet-docs/vault")).toEqual([]);
		expect(alone.counts.closed).toBe(alone.counts.opened);
	});

	it("are used in two windows that check at once, one done with its check before the other opens its file", async () => {
		const fs = fakeOpfs();
		fs.install();
		let other: Promise<FileDir | null> | null = null;
		fs.hooks.beforeHandle = async () => {
			fs.hooks.beforeHandle = null;
			// The second window checks from start to end in between.
			other = opfsDir("vault");
			await other;
		};
		expect(await opfsDir("vault")).not.toBeNull();
		expect(await other).not.toBeNull();
		expect(fs.names("jet-docs/vault")).toEqual([]);
		expect(fs.counts.closed).toBe(fs.counts.opened);
	});

	it("remove the files of checks a window left behind, and check with one still held", async () => {
		const fs = fakeOpfs();
		const dir = await opened(fs);
		(await dir.create("read-check-left")).close();
		const held = await dir.create("read-check-held");
		await opened(fs);
		expect(fs.names("jet-docs/vault")).toEqual(["read-check-held"]);
		held.close();
	});

	it("throw when the check cannot be made, not taken for a browser whose files cannot be shared", async () => {
		const fs = fakeOpfs();
		const dir = await opened(fs);
		fs.hooks.beforeHandle = () => Promise.reject(new DOMException("damaged", "UnknownError"));
		await expect(opfsDir("vault")).rejects.toThrow(/damaged/);
		// Another window removed this one's file as it opened it (a check's own leftovers): checked again.
		let tries = 0;
		fs.hooks.beforeHandle = async (name) => {
			if (tries++ === 0) await dir.remove(name);
		};
		expect(await opfsDir("vault")).not.toBeNull();
		expect(tries).toBe(3);
		expect(fs.names("jet-docs/vault")).toEqual([]);
	});

	it("throw when the folder cannot be had, so the open is tried again rather than files turned off", async () => {
		vi.stubGlobal(
			"navigator",
			Object.assign(Object.create(navigator) as object, {
				storage: { getDirectory: () => Promise.reject(new DOMException("storage failed", "UnknownError")) },
			}),
		);
		vi.stubGlobal("FileSystemSyncAccessHandle", class {});
		await expect(opfsDir("vault")).rejects.toThrow(/storage failed/);
	});

	it("check again when another window's sweep holds this one's file as it opens it", async () => {
		const fs = fakeOpfs();
		fs.install();
		let tries = 0;
		fs.hooks.beforeHandle = (name) => {
			// The other window's sweep removes the file and holds it meanwhile.
			if (tries++ > 0) return Promise.resolve();
			const file = fs.file("jet-docs/vault", name);
			if (file) file.writer = true;
			return Promise.resolve();
		};
		const dir = await opfsDir("vault");
		expect(dir).not.toBeNull();
		expect(tries).toBe(3);
	});

	it("close the handle when a file cannot be emptied or sized", async () => {
		const fs = fakeOpfs();
		const dir = await opened(fs);
		(await dir.create("1.postings")).close();
		fs.fail.add("truncate");
		await expect(dir.create("2.postings")).rejects.toThrow(/truncate/);
		fs.fail.add("getSize");
		await expect(dir.open("1.postings")).rejects.toThrow(/getSize/);
		expect(fs.counts.closed).toBe(fs.counts.opened);
	});
});
