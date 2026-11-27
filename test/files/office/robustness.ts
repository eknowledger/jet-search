// The checks every reader of the zip-based families passes: typed errors only, the deadline, the output cap.
import { expect, it } from "vitest";
import { ReadError, type FileReader } from "../../../src/files/readers/types";
import { ctx, read } from "./helpers";

export const robustness = (reader: FileReader, ext: string, good: () => Uint8Array): void => {
	it("gives a ReadError and nothing else on random bytes and on a cut file", async () => {
		const junk = new Uint8Array(3000).map((_, i) => (i * 131 + 7) & 255);
		await expect(read(reader, junk, ext)).rejects.toBeInstanceOf(ReadError);
		const bytes = good();
		await expect(read(reader, bytes.subarray(0, bytes.length >> 1), ext)).rejects.toBeInstanceOf(ReadError);
	});
	it("refuses to start after the deadline", async () => {
		await expect(reader.read(good(), ctx(ext, {}, { deadline: performance.now() - 1 }))).rejects.toMatchObject({
			code: "timeout",
		});
	});
	it("flags truncated output at the character cap", async () => {
		const r = await read(reader, good(), ext, { maxOutputChars: 20 });
		expect(r.flags).toContain("truncated");
		expect(r.units.reduce((s, u) => s + u.text.length + (u.extra?.length ?? 0), 0)).toBeLessThanOrEqual(20);
	});
};
