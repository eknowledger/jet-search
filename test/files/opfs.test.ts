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
