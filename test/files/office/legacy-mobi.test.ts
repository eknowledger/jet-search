import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { extractMobi, mobiReader } from "../../../src/files/readers/office/legacy/mobi";
import { concat, ctx, utf8 } from "./helpers";
import { failure, noise } from "./legacy-util";

const be16 = (v: number): number[] => [(v >> 8) & 255, v & 255];
const be32 = (v: number): number[] => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

/** A Palm database: the header, the record list, record 0 (PalmDOC + optional MOBI header), then the text records. */
const palm = (kind: "BOOKMOBI" | "TEXtREAd", comp: number, encoding: number, texts: Uint8Array[]): Uint8Array => {
	const r0 = new Uint8Array(0xe8);
	r0.set([
		...be16(comp),
		0,
		0,
		...be32(texts.reduce((s, t) => s + t.length, 0)),
		...be16(texts.length),
		...be16(4096),
		0,
		0,
		0,
		0,
	]);
	if (kind === "BOOKMOBI") r0.set([...ascii("MOBI"), ...be32(0xe8), ...be32(2), ...be32(encoding)], 16);
	const recs = [r0, ...texts];
	const head = new Uint8Array(78 + recs.length * 8 + 2);
	head.set(ascii("Walnut Tales"), 0);
	head.set(ascii(kind), 60);
	head.set(be16(recs.length), 76);
	let off = head.length;
	recs.forEach((r, i) => {
		head.set(be32(off), 78 + i * 8);
		off += r.length;
	});
	return concat([head, ...recs]);
};

const HTML_A = "<html><head><title>Walnut Tales</title></head><body><p>Walnut ";
const HTML_B = "</p></body></html>";
/** PalmDOC LZ77: literals, a back reference ("Walnut" again), a space-plus-letter byte (" h"), an escaped run for high bytes. */
const lz = (high: number[]): Uint8Array =>
	Uint8Array.from([
		...ascii(HTML_A),
		0x80,
		0x3b,
		0xe8,
		...ascii("arbour caf"),
		high.length,
		...high,
		...ascii(HTML_B),
	]);

describe("MOBI books", () => {
	it("decodes PalmDOC LZ77 (back references, space pairs, escaped runs) in UTF-8", async () => {
		const f = palm("BOOKMOBI", 2, 65001, [lz([0xc3, 0xa9])]);
		expect(extractMobi(f).html).toBe(
			"<html><head><title>Walnut Tales</title></head><body><p>Walnut Walnut harbour café</p></body></html>",
		);
		const r = await mobiReader.read(f, ctx("mobi"));
		expect(r.kind).toBe("mobi");
		expect(r.meta.title).toBe("Walnut Tales");
		expect(r.units.map((u) => [u.label, u.text])).toEqual([
			["properties", "Walnut Tales"],
			["book", "Walnut Walnut harbour café\n"],
		]);
		expect(mobiReader.sniff?.(f)).toBe(true);
	});
	it("reads an uncompressed cp1252 book, records in order", async () => {
		const f = palm("TEXtREAd", 1, 0, [
			Uint8Array.from([...ascii("<p>Amber Studio caf"), 0xe9]),
			utf8(" Kiosk</p>"),
		]);
		expect(extractMobi(f).html).toBe("<p>Amber Studio café Kiosk</p>");
	});
	it("refuses DRM and unknown compression, gives ReadError on noise and a cut file", async () => {
		const drm = palm("BOOKMOBI", 2, 65001, [lz([0x41])]);
		drm[78 + 2 * 8 + 2 + 13] = 1; // record 0 starts after the header, two record entries and the gap; bytes 12-13: encryption
		expect(await failure(() => mobiReader.read(drm, ctx("mobi")))).toBe("encrypted");
		expect(await failure(() => mobiReader.read(palm("BOOKMOBI", 9, 65001, [utf8("x")]), ctx("mobi")))).toBe(
			"unsupported",
		);
		expect(await failure(() => mobiReader.read(noise(500, 9), ctx("mobi")))).toBe("corrupt");
		const f = palm("BOOKMOBI", 2, 65001, [lz([0x41])]);
		expect(["ok", "corrupt"]).toContain(await failure(() => mobiReader.read(f.subarray(0, 120), ctx("mobi"))));
	});
	it("flags truncated at the output cap", async () => {
		const r = await mobiReader.read(palm("BOOKMOBI", 2, 65001, [lz([0x41])]), ctx("mobi", { maxOutputChars: 15 }));
		expect(r.flags).toContain("truncated");
	});
	it("a trailing-entry size that read as a negative number no longer sends the reader crawling (it hung)", async () => {
		const book = palm("BOOKMOBI", 1, 65001, [
			utf8("Walnut grove"),
			Uint8Array.of(...utf8("Kiosk"), 0x88, 0, 0, 0, 0),
		]);
		// a longer record 0 with the extra-data flags (bits 1 and 2: two trailing entries per text record)
		const r0At = (book[78]! << 24) | (book[79]! << 16) | (book[80]! << 8) | book[81]!;
		const grown = new Uint8Array(book.length + 0x20);
		grown.set(book.subarray(0, r0At + 0xe8));
		grown.set(book.subarray(r0At + 0xe8), r0At + 0x108);
		for (let i = 0; i < 2; i++) {
			const o = 78 + (i + 1) * 8;
			const v = ((grown[o]! << 24) | (grown[o + 1]! << 16) | (grown[o + 2]! << 8) | grown[o + 3]!) + 0x20;
			grown.set([(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255], o);
		}
		grown.set([0, 6], r0At + 0xf2); // two trailing entries: the second walked back from the far end
		const t0 = performance.now();
		const code = await failure(() => mobiReader.read(grown, ctx("mobi")));
		expect(["ok", "corrupt"]).toContain(code);
		expect(performance.now() - t0).toBeLessThan(budget(1000));
	});
});
