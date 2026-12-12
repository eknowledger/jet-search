import { describe, expect, it } from "vitest";
import {
	BLOCK_PIECES,
	dimsOf,
	FILE_DIMS,
	MAX_BLOCKS,
	pageBlocks,
	pieceSlices,
	queryVector,
	textBlocks,
} from "../../../src/files/meaning/blocks";
import { meaningWanted, wordsFor } from "../../../src/files/meaning/question";
import type { MeaningModel } from "../../../src/meaning/model";
import { tokenize } from "../../../src/meaning/tokenizer";
import { tinyModel } from "./model";

const norm = (v: Int8Array): number => Math.hypot(...v);

describe("block vectors of a page", () => {
	const m = tinyModel();

	it("one block for a short page: the mean of its pieces, unit length × 127, int8", () => {
		const v = textBlocks(m, "cat kitten");
		expect(v.length).toBe(dimsOf(m));
		expect(norm(v)).toBeGreaterThan(125);
		expect(norm(v)).toBeLessThan(129);
		// Mostly the "pets" number.
		expect(v[0]).toBeGreaterThan(100);
	});

	it("unknown pieces are left out; a page with none has no block", () => {
		expect(textBlocks(m, "zzz qqq").length).toBe(0);
		expect([...textBlocks(m, "cat zzz")]).toEqual([...textBlocks(m, "cat")]);
	});

	it("cuts a long page into as few blocks of at most 256 pieces as cover it, of about one size", () => {
		const d = dimsOf(m);
		expect(
			pageBlocks(
				m,
				Array.from({ length: 256 }, () => 2),
			).length / d,
		).toBe(1);
		expect(
			pageBlocks(
				m,
				Array.from({ length: 257 }, () => 2),
			).length / d,
		).toBe(2);
		expect(
			pageBlocks(
				m,
				Array.from({ length: 600 }, () => 2),
			).length / d,
		).toBe(3);
		// 600 pieces: 200 + 200 + 200, so the last block is not a short tail. Block 2 is all "ledger".
		const ids = [...Array.from({ length: 400 }, () => 2), ...Array.from({ length: 200 }, () => 5)];
		const v = pageBlocks(m, ids);
		expect(v[2 * d + 2]).toBeGreaterThan(120);
		expect(v[2 * d + 0]).toBe(0);
		expect(v[d + 0]).toBeGreaterThan(100);
	});

	it("a page holds at most 255 blocks", () => {
		const v = pageBlocks(
			m,
			Array.from({ length: BLOCK_PIECES * (MAX_BLOCKS + 3) }, () => 2),
		);
		expect(v.length / dimsOf(m)).toBe(MAX_BLOCKS);
	});

	it("reads a long text in slices whose pieces are the whole text's", () => {
		const text = Array.from({ length: 3000 }, (_, i) => ["cat", "ledger", "storm", "where"][i % 4]).join(" ");
		const slices = [...pieceSlices(m, text)];
		expect(slices.length).toBeGreaterThan(2);
		expect(slices.flat()).toEqual(tokenize(text, m.vocab, m.unk).filter((x) => x !== m.unk));
	});

	it("keeps only the first 128 numbers of a wider model, normalized over those", () => {
		// A model of 136 numbers: the last 8 carry a lot and must not count.
		const dim = 136;
		const table = new Int8Array(3 * dim);
		const scales = new Float32Array([1, 1, 1]);
		table[2 * dim + 0] = 10;
		table[2 * dim + 130] = 100;
		const wide: MeaningModel = {
			id: "wide",
			dim,
			vocab: new Map([
				["[UNK]", 1],
				["cat", 2],
			]),
			unk: 1,
			scales,
			table,
			bytes: 0,
		};
		expect(dimsOf(wide)).toBe(FILE_DIMS);
		const v = textBlocks(wide, "cat");
		expect(v.length).toBe(128);
		expect(v[0]).toBe(127);
		const q = queryVector(wide, "cat") as Float32Array;
		expect(q.length).toBe(128);
		expect(q[0]).toBeCloseTo(1, 5);
	});

	it("a search's vector: its first 64 pieces, float, unit length; null when none is known", () => {
		const q = queryVector(m, "where is my kitten") as Float32Array;
		expect(Math.hypot(...q)).toBeCloseTo(1, 5);
		expect(queryVector(m, "zzz")).toBeNull();
	});
});

describe("when files go by meaning, and the words of a question", () => {
	it("questions always; long searches only with the opt-in; keywords never", () => {
		expect(meaningWanted("where is my kitten", false)).toBe(true);
		expect(meaningWanted("kitten ledger?", false)).toBe(false);
		expect(meaningWanted("kitten ledger storm?", false)).toBe(true);
		expect(meaningWanted("kitten ledger", false)).toBe(false);
		expect(meaningWanted("cat kitten purr ledger invoice budget", false)).toBe(false);
		expect(meaningWanted("cat kitten purr ledger invoice budget", true)).toBe(true);
		expect(meaningWanted('where is "the kitten"', false)).toBe(false);
	});

	it("a question's words route leaves its stop words and its question mark out", () => {
		expect(wordsFor("What did the walnut orchard ledger say?")).toBe("walnut orchard ledger say");
		expect(wordsFor("Where's my kitten?")).toBe("kitten");
		// Not a question: as typed.
		expect(wordsFor("the walnut ledger")).toBe("the walnut ledger");
		// Nothing but stop words: as typed.
		expect(wordsFor("what is it?")).toBe("what is it?");
		expect(wordsFor("أين عقد إيجار الشقة؟")).toBe("عقد إيجار الشقة");
		expect(wordsFor("هل دفعت فاتورة الكهرباء في مارس")).toBe("دفعت فاتورة الكهرباء مارس");
	});
});
