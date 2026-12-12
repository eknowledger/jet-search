import { App, TFile } from "obsidian";
import { describe, expect, it } from "vitest";
import { JetFiles } from "../../src/files/files";
import {
	FAMILY_OF_READER,
	MB,
	RANGED_READERS,
	rateClass,
	READ_BUDGET,
	readCost,
	readsByRanges,
	SHEET_EXTS,
	SOURCE_MIN_BYTES,
} from "../../src/files/pool/budget";
import { READER_CATALOG } from "../../src/files/readers/catalog";
import { flatOdfReader } from "../../src/files/readers/office/odf";
import { defaultRegistry } from "../../src/files/readers/registry";
import { calibrate, estimateWork, rangeFactors, readMs, roundMs } from "../../src/files/pool/estimate";

const GB = 1024 * MB;

describe("the estimate before Files reads a vault", () => {
	it("counts files and bytes by family and extension, and the files over the size limit apart", () => {
		const e = estimateWork(
			[
				{ path: "Papers/a.pdf", size: 2 * MB },
				{ path: "Papers/b.PDF", size: 1 * MB },
				{ path: "Docs/c.docx", size: 50_000 },
				{ path: "Data/d.xlsx", size: 80_000 },
				{ path: "Notes/e.txt", size: 1000 },
				{ path: "Video/huge.pdf", size: 300 * MB },
			],
			{ maxFileBytes: 200 * MB },
		);
		expect(e.files).toBe(5);
		expect(e.bytes).toBe(3 * MB + 131_000);
		expect(e.kinds.map((k) => [k.kind, k.files])).toEqual([
			["pdf", 2],
			["sheet", 1],
			["office", 1],
			["text", 1],
		]);
		expect(e.exts.pdf).toEqual({ files: 2, bytes: 3 * MB });
		expect(e.over).toEqual({ files: 1, bytes: 300 * MB });
	});

	it("gives the time as a range of x0.6 to x1.6, rounded as shown, at each speed", () => {
		const items = Array.from({ length: 20_000 }, (_, i) => ({ path: `P/${i}.pdf`, size: 4 * MB }));
		const e = estimateWork(items);
		const t = e.time.balanced;
		expect(t.low).toBeLessThan(t.mid);
		expect(t.high).toBeGreaterThan(t.mid);
		expect(t.low / t.mid).toBeCloseTo(0.6, 1);
		expect(t.high / t.mid).toBeCloseTo(1.6, 1);
		// Gently is the slowest, Fast the quickest.
		expect(e.time.gently.mid).toBeGreaterThan(t.mid);
		expect(e.time.fast.mid).toBeLessThanOrEqual(t.mid);
		// The range narrows as the work goes.
		const half = estimateWork(items, { done: 0.5 }).time.balanced;
		expect(half.high / half.mid).toBeCloseTo(1.3, 1);
	});

	it("prices the reference vault in minutes and about 200 MB of disk", () => {
		// 5,000 PDFs of 10.2 GB: the measured table says 3.6 to 5.2 minutes of one core, about 200 MB on disk.
		const items = Array.from({ length: 5000 }, (_, i) => ({ path: `P/${i}.pdf`, size: (10.2 * GB) / 5000 }));
		const e = estimateWork(items);
		expect(e.cpu.read / 60_000).toBeGreaterThan(3);
		expect(e.cpu.read / 60_000).toBeLessThan(7);
		expect(e.disk.mid / MB).toBeGreaterThan(150);
		expect(e.disk.mid / MB).toBeLessThan(260);
	});

	it("prices the memory of a read by family and size, capped where the readers stop growing", () => {
		// PDFs from 8 MB are read by ranges: what they take no longer grows with their size.
		expect(readCost("pdf", 200 * MB)).toBe(readCost("pdf", 9 * MB));
		expect(readCost("pdf", 100_000)).toBeLessThan(readCost("pdf", 4 * MB));
		// Spreadsheets take the most for their size, up to where reading stops at the output cap.
		expect(readCost("xlsx", 3 * MB)).toBeGreaterThan(readCost("pdf", 3 * MB));
		expect(readCost("xlsx", 15 * MB)).toBe(readCost("xlsx", 40 * MB));
		expect(readCost("docx", 2 * MB)).toBeLessThan(readCost("xlsx", 2 * MB));
		expect(readCost("txt", 1000)).toBeLessThan(2 * MB);
		// Legacy and OpenDocument sheets are spreadsheets; flat OpenDocument files are one XML text read whole.
		expect(readCost("xls", 6 * MB)).toBe(readCost("xlsx", 6 * MB));
		expect(readCost("ods", 6 * MB)).toBe(readCost("xlsx", 6 * MB));
		expect(readCost("fods", 72 * MB)).toBeGreaterThan(140 * MB);
		expect(readCost("fodt", 24 * MB)).toBeGreaterThan(70 * MB);
		// Three of the largest PDFs fit at once; two of the largest spreadsheets do too, not three.
		expect(3 * readCost("pdf", 50 * MB)).toBeLessThanOrEqual(READ_BUDGET);
		expect(2 * readCost("xlsx", 50 * MB)).toBeLessThanOrEqual(READ_BUDGET);
		expect(3 * readCost("xlsx", 50 * MB)).toBeGreaterThan(READ_BUDGET);
	});

	it("prices a file read whole at least at its own bytes, with no cap", () => {
		// A file read whole is held whole: three slide decks of 190 MB do not fit the budget together.
		expect(readCost("pptx", 190 * MB, false)).toBeGreaterThanOrEqual(190 * MB);
		expect(readCost("mbox", 190 * MB)).toBeGreaterThanOrEqual(190 * MB);
		expect(2 * readCost("mbox", 190 * MB)).toBeGreaterThan(READ_BUDGET);
		// Text takes about three times its size, however large.
		expect(readCost("txt", 100 * MB)).toBeGreaterThanOrEqual(300 * MB);
		// A PDF read whole (its ranges failed here) is priced as a whole read.
		expect(readCost("pdf", 120 * MB, false)).toBeGreaterThanOrEqual(120 * MB);
		expect(readCost("pdf", 120 * MB)).toBe(readCost("pdf", 120 * MB, true));
		expect(readCost("pdf", 4 * MB)).toBe(readCost("pdf", 4 * MB, false));
	});

	it("knows every extension of the Office and sheet readers, from the readers' own lists", () => {
		for (const e of ["dotm", "ppsm", "potm", "odt", "odg", "ott", "otp", "epub", "ltx", "mbx", "dot", "pps", "azw"])
			expect(rateClass(e), e).toBe("office");
		for (const e of ["xltm", "xlt", "ods", "ots", "fods", "numbers"]) expect(rateClass(e), e).toBe("sheet");
		for (const e of ["dotm", "xltm", "ppsm", "potm", "odg", "ott", "ots", "otp"])
			expect(readsByRanges(e, SOURCE_MIN_BYTES), e).toBe(true);
		// Flat OpenDocument files: the flat reader's own list, never ranged.
		for (const e of flatOdfReader.exts) expect(readsByRanges(e, SOURCE_MIN_BYTES), e).toBe(false);
		expect(readCost("fodp", 30 * MB)).toBe(readCost("txt", 30 * MB));
	});

	it("names only readers that exist, and spreadsheet extensions they take", () => {
		const ids = new Set(READER_CATALOG.map((r) => r.id));
		for (const id of Object.keys(FAMILY_OF_READER)) expect(ids.has(id), id).toBe(true);
		for (const id of RANGED_READERS) expect(ids.has(id), id).toBe(true);
		const exts = new Set(READER_CATALOG.flatMap((r) => [...r.exts]));
		expect([...SHEET_EXTS].sort()).toEqual(["fods", "numbers", "ods", "ots"]);
		for (const e of SHEET_EXTS) expect(exts.has(e), e).toBe(true);
	});

	it("knows which readers read by ranges", () => {
		const readers = defaultRegistry({ legacy: true, images: true }).readers;
		// Flat OpenDocument files: one XML text, read whole even from a source.
		const ranged = readers.filter((r) => r.readSource).flatMap((r) => r.exts.filter((e) => !e.startsWith("fod")));
		for (const r of readers)
			for (const ext of r.exts) expect(readsByRanges(ext, SOURCE_MIN_BYTES), ext).toBe(ranged.includes(ext));
		expect(readsByRanges("pdf", SOURCE_MIN_BYTES - 1)).toBe(false);
	});

	it("times a vault of large spreadsheets by the memory their reads take, not by the workers alone", () => {
		const items = Array.from({ length: 300 }, (_, i) => ({ path: `S/${i}.xlsx`, size: 12 * MB }));
		const e = estimateWork(items);
		// Two at a time fit the budget: Fast is no quicker than Balanced.
		const two = e.cpu.read / 2;
		expect(e.time.fast.mid).toBeGreaterThanOrEqual(roundMs(two) * 0.95);
		expect(e.time.fast.mid).toBe(e.time.balanced.mid);
		// Small PDFs fit three at a time: Fast stays quicker.
		const pdfs = estimateWork(Array.from({ length: 3000 }, (_, i) => ({ path: `P/${i}.pdf`, size: MB })));
		expect(pdfs.time.fast.mid).toBeLessThan(pdfs.time.balanced.mid);
	});

	it("prices many tiny files by their count, not by a big file's overhead", () => {
		const tiny = estimateWork(Array.from({ length: 1000 }, (_, i) => ({ path: `T/${i}.pdf`, size: 80_000 })));
		expect(tiny.cpu.read).toBeLessThan(1000 * 6);
		expect(readMs("pdf", 2 * MB)).toBeGreaterThan(readMs("pdf", 900_000));
	});

	it("knows the families by extension", () => {
		expect(["pdf", "docx", "pptx", "epub", "xlsx", "ods", "txt", "ts", "csv"].map(rateClass)).toEqual([
			"pdf",
			"office",
			"office",
			"office",
			"sheet",
			"sheet",
			"text",
			"text",
			"text",
		]);
	});

	it("applies a measured speed only from 20 files on and outside x0.67 to x1.5", () => {
		expect(calibrate(3000, 1000, 10)).toBe(1);
		expect(calibrate(1200, 1000, 40)).toBe(1);
		expect(calibrate(3000, 1000, 40)).toBe(3);
		expect(calibrate(500, 1000, 40)).toBe(0.5);
		const items = [{ path: "a.pdf", size: 100 * MB }];
		expect(estimateWork(items, { calibration: 3 }).cpu.read).toBeCloseTo(estimateWork(items).cpu.read * 3, 5);
	});

	it("rounds to 10 s under 2 minutes, to the minute under an hour, to 5 minutes above", () => {
		expect([3_000, 64_000, 9 * 60_000 + 20_000, 2 * 3_600_000 + 100_000].map(roundMs)).toEqual([
			10_000,
			60_000,
			9 * 60_000,
			2 * 3_600_000,
		]);
		expect(rangeFactors(0)).toEqual([0.6, 1.6]);
		expect(rangeFactors(0.3)).toEqual([0.6, 1.4]);
	});

	it("is worked out on the main thread from the vault's list, without starting the files worker", () => {
		const app = new App();
		const add = (path: string, size: number) => {
			const f = new TFile(path);
			f.stat = { mtime: 1, ctime: 1, size };
			app.vault.files.set(path, f);
		};
		add("Notes/plan.md", 100);
		add("Files/a.txt", 5000);
		add("Files/b.json", 3000);
		add("Archive/c.txt", 9000);
		const files = new JetFiles(app as never, "v", () => ["Archive"]);
		const e = files.estimate();
		expect(e.files).toBe(2);
		expect(e.bytes).toBe(8000);
		expect(files.client.running).toBe(false);
	});
});
