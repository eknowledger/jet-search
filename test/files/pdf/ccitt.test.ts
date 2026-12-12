import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { decodeCCITT } from "../../../src/files/readers/pdf/ccitt";
import { encodeG3, encodeG4, packWhiteIs1, type Image } from "./bilevel-encoders";

const W = 200;
/** A strip with a black block and a few word-like rectangles (strokes up to 14 pixels wide). */
const strip = (): Image => {
	const img: Image = [];
	for (let y = 0; y < 40; y++) {
		const row = Array.from({ length: W }, () => 0);
		if (y >= 4 && y < 30) for (let x = 10; x < 22; x++) row[x] = 1; // block
		for (const [x0, w, y0, h] of [
			[40, 8, 8, 10],
			[52, 3, 6, 14],
			[60, 14, 10, 6],
			[90, 1, 2, 30],
			[120, 5, 20, 12],
			[150, 13, 15, 5],
			[187, 13, 0, 40],
		] as const)
			if (y >= y0 && y < y0 + h) for (let x = x0; x < x0 + w; x++) row[x] = 1;
		img.push(row);
	}
	return img;
};
const limits = { maxBytes: 1 << 20, deadline: 0 };
/** The image rows of a decode (an end-of-block code adds one byte after them, as the filter does in pdf.js). */
const rows = (out: Uint8Array, n: number): number[] => Array.from(out.subarray(0, n));

describe("CCITT fax decoding", () => {
	it("decodes a Group 4 strip to the same bits", () => {
		const img = strip();
		const out = decodeCCITT(
			encodeG4(img, W, { endOfBlock: true }),
			{ K: -1, Columns: W, Rows: img.length },
			limits,
		);
		const want = packWhiteIs1(img, W);
		expect(rows(out, want.length)).toEqual(Array.from(want));
		expect(out.length).toBeLessThanOrEqual(want.length + 1);
	});

	it("decodes Group 4 rows that start on a byte, and BlackIs1", () => {
		const img = strip();
		// (with an end-of-block code as well, pdf.js ends the decode one row early: kept as it is)
		const data = encodeG4(img, W, { byteAlign: true });
		const out = decodeCCITT(
			data,
			{ K: -1, Columns: W, Rows: img.length, EncodedByteAlign: true, BlackIs1: true, EndOfBlock: false },
			limits,
		);
		const want = packWhiteIs1(img, W);
		expect(rows(out, want.length)).toEqual(Array.from(want).map((b) => b ^ 0xff));
	});

	it("decodes Group 3 one-dimensional rows, also byte aligned", () => {
		const img = strip();
		const parms = { K: 0, Columns: W, Rows: img.length, EndOfBlock: false };
		expect(Array.from(decodeCCITT(encodeG3(img, W), parms, limits))).toEqual(Array.from(packWhiteIs1(img, W)));
		const aligned = decodeCCITT(
			encodeG3(img, W, { byteAlign: true }),
			{ ...parms, EncodedByteAlign: true },
			limits,
		);
		expect(Array.from(aligned)).toEqual(Array.from(packWhiteIs1(img, W)));
	});

	it("decodes all-white rows", () => {
		const img: Image = Array.from({ length: 12 }, () => Array.from({ length: W }, () => 0));
		const out = decodeCCITT(encodeG4(img, W, { endOfBlock: true }), { K: -1, Columns: W, Rows: 12 }, limits);
		expect(out.length).toBeGreaterThanOrEqual(12 * 25);
		expect(out.subarray(0, 12 * 25).every((b) => b === 0xff)).toBe(true);
	});

	it("stops at the byte budget and on corrupt data", () => {
		const img = strip();
		const data = encodeG4(img, W, { endOfBlock: true });
		expect(decodeCCITT(data, { K: -1, Columns: W, Rows: img.length }, { maxBytes: 100, deadline: 0 }).length).toBe(
			100,
		);
		const junk = new Uint8Array(4000).map((_, i) => (i * 131 + 7) & 255);
		const t0 = performance.now();
		const out = decodeCCITT(
			junk,
			{ K: -1, Columns: 2000 },
			{ maxBytes: 1 << 22, deadline: performance.now() + 2000 },
		);
		expect(out.length).toBeLessThanOrEqual(1 << 22);
		expect(performance.now() - t0).toBeLessThan(budget(3000));
	});
});
