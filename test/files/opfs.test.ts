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
});
