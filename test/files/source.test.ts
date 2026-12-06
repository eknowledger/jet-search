import { describe, expect, it } from "vitest";
import { Bytes } from "../../src/files/engine/bytes";
import { readPosting, writePosting } from "../../src/files/engine/postings";
import { filePostings, memoryPostings, ReadBuffer, readView } from "../../src/files/engine/source";
import { countingFile } from "./postings-file";

/** Postings of `lists` lists, short and long, counts over one among them, and where each list starts. */
const postings = (lists: number): { bytes: Uint8Array; starts: number[] } => {
	const w = new Bytes();
	const starts: number[] = [];
	for (let k = 0; k < lists; k++) {
		starts.push(w.length);
		const n = k % 97 === 3 ? 30_000 : 1 + (k % 5);
		for (let i = 0; i < n; i++) writePosting(w, (k * 7 + i) % 300, 1 + ((k + i) % 3 ? 0 : 200 + i));
	}
	starts.push(w.length);
	return { bytes: w.view().slice(), starts };
};

describe("postings read from a file", () => {
	const { bytes, starts } = postings(400);
	const mem = memoryPostings(bytes);

	it("reads the bytes and skips the postings memory does", () => {
		const file = countingFile(bytes);
		const src = filePostings(file, bytes.length, new ReadBuffer());
		expect(src.byteLength).toBe(bytes.length);
		for (let k = 0; k < starts.length - 1; k++) {
			const [from, to] = [starts[k] as number, starts[k + 1] as number];
			expect(readView(src, from, to)).toEqual(readView(mem, from, to));
			expect(src.skip(from)).toBe(mem.skip(from));
		}
		// The last posting of the file, skipped from fewer bytes than a posting may take.
		const at = { pos: 0, unit: -1, tf: 0 };
		let last = 0;
		while (at.pos < bytes.length) {
			last = at.pos;
			readPosting(bytes, at);
		}
		expect(src.skip(last)).toBe(bytes.length);
	});

	it("skips postings side by side from one read, and reads a short list among them from it too", () => {
		const file = countingFile(bytes);
		const src = filePostings(file, bytes.length, new ReadBuffer());
		let pos = starts[0] as number;
		for (let i = 0; i < 20; i++) pos = src.skip(pos);
		expect(file.reads).toBe(1);
		const [from, to] = [starts[1] as number, starts[2] as number];
		expect(readView(src, from, to)).toEqual(readView(mem, from, to));
		expect(file.reads).toBe(1);
	});

	it("reads every list into one buffer, grown to the longest and let go at rest", () => {
		const buffer = new ReadBuffer();
		const a = filePostings(countingFile(bytes), bytes.length, buffer);
		const b = filePostings(countingFile(bytes), bytes.length, buffer);
		const first = readView(a, starts[0] as number, starts[1] as number);
		const second = readView(b, starts[1] as number, starts[2] as number);
		expect(second.buffer).toBe(first.buffer);
		expect(buffer.byteLength).toBe(16 * 1024);
		const long = starts.findIndex((s, k) => (starts[k + 1] as number) - s > 16 * 1024);
		readView(a, starts[long] as number, starts[long + 1] as number);
		expect(buffer.byteLength).toBeGreaterThan(16 * 1024);
		b.rest();
		expect(buffer.byteLength).toBe(0);
		const [from, to] = [starts[0] as number, starts[1] as number];
		expect(readView(a, from, to)).toEqual(readView(mem, from, to));
	});

	it("grows the buffer to the longest list in steps of 64 KB, not to the next power of two", () => {
		const buffer = new ReadBuffer();
		buffer.take(150_000);
		expect(buffer.byteLength).toBe(3 * 65_536);
		buffer.take(100);
		expect(buffer.byteLength).toBe(3 * 65_536);
		buffer.rest();
		buffer.take(100);
		expect(buffer.byteLength).toBe(16 * 1024);
	});

	it("reads in order through a window of its own, a read per stretch of lists", () => {
		const file = countingFile(bytes);
		const buffer = new ReadBuffer();
		const src = filePostings(file, bytes.length, buffer);
		const all = src.inOrder();
		for (let k = 0; k < starts.length - 1; k++) {
			const [from, to] = [starts[k] as number, starts[k + 1] as number];
			expect(all.skip(from)).toBe(mem.skip(from));
			const list = readView(all, from, to);
			// A query between: it reads through the source's own buffer and moves nothing here.
			src.read(starts[0] as number, starts[1] as number);
			expect(list).toEqual(readView(mem, from, to));
		}
		// Less one read per query.
		expect(file.reads - (starts.length - 1)).toBeLessThan(starts.length / 10);
	});

	it("is not read as whole when the file is shorter, and lets the file go when closed", () => {
		const file = countingFile(bytes.subarray(0, bytes.length - 1));
		const src = filePostings(file, bytes.length, new ReadBuffer());
		expect(() => src.read(starts.at(-2) as number, bytes.length)).toThrow(/cut short/);
		src.close();
		expect(file.closed).toBe(true);
	});
});
