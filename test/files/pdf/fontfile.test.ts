import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import {
	isSfnt,
	parseCFF,
	parseTrueTypeGidToUni,
	parseType1Encoding,
	unwrapCFF,
} from "../../../src/files/readers/pdf/fontfile";
import { cff, cmap12, cmap4, trueType } from "./font-builders";

describe("parseTrueTypeGidToUni", () => {
	it("inverts a format 4 cmap", () => {
		// "A".."C" -> glyphs 1..3, "a".."b" -> glyphs 10..11
		const m = parseTrueTypeGidToUni(
			trueType(
				cmap4([
					[0x41, 0x43, 1 - 0x41],
					[0x61, 0x62, 10 - 0x61],
				]),
			),
		);
		expect(m && [...m.entries()].sort((a, b) => a[0] - b[0])).toEqual([
			[1, "A"],
			[2, "B"],
			[3, "C"],
			[10, "a"],
			[11, "b"],
		]);
	});

	it("inverts a format 12 cmap, astral code points included, first code wins per glyph", () => {
		const m = parseTrueTypeGidToUni(
			trueType(
				cmap12([
					[0x1f600, 0x1f601, 5],
					[0x41, 0x41, 5],
				]),
				10,
			),
		);
		expect(m?.get(5)).toBe("\u{1F600}");
		expect(m?.get(6)).toBe("\u{1F601}");
	});

	it("returns null without a cmap table or a unicode subtable", () => {
		const noCmap = trueType(cmap4([[0x41, 0x41, 1]]));
		new DataView(noCmap.buffer).setUint32(12, 0x676c7966); // 'glyf'
		expect(parseTrueTypeGidToUni(noCmap)).toBeNull();
		const mac = trueType(cmap4([[0x41, 0x41, 1]]));
		new DataView(mac.buffer).setUint16(28 + 4, 1); // platform 1 (Macintosh)
		expect(parseTrueTypeGidToUni(mac)).toBeNull();
	});

	it("caps the total code iterations and stops at the deadline", () => {
		// 20,000 groups of 70,000 codes each would be 1.4 billion iterations without the caps.
		const groups: [number, number, number][] = [];
		for (let i = 0; i < 20000; i++) groups.push([i * 70000, i * 70000 + 69999, 1]);
		const font = trueType(cmap12(groups), 10);
		const t0 = performance.now();
		const m = parseTrueTypeGidToUni(font, { codes: 100000 });
		expect(m!.size).toBeLessThanOrEqual(100001);
		expect(performance.now() - t0).toBeLessThan(budget(500));
		const t1 = performance.now();
		parseTrueTypeGidToUni(font, { deadline: performance.now() - 1 });
		expect(performance.now() - t1).toBeLessThan(budget(500));
		const t2 = performance.now();
		expect(parseTrueTypeGidToUni(font)!.size).toBeLessThanOrEqual(0x110001);
		expect(performance.now() - t2).toBeLessThan(budget(3000));
	});

	it("throws on a truncated table directory (the caller catches)", () => {
		expect(() => parseTrueTypeGidToUni(new Uint8Array(3))).toThrow();
	});
});

describe("parseCFF", () => {
	it("reads glyph names from the charset and the built-in encoding", () => {
		const info = parseCFF(cff({ glyphs: ["space", "walnut.alt", "A"], codes: [32, 0x80, 0x41] }));
		expect(info.isCID).toBe(false);
		expect(info.nGlyphs).toBe(4);
		expect(info.gidToName).toEqual([".notdef", "space", "walnut.alt", "A"]);
		expect(info.codeToName[32]).toBe("space");
		expect(info.codeToName[0x80]).toBe("walnut.alt");
		expect(info.codeToName[0x41]).toBe("A");
	});

	it("uses the standard encoding when the font names none", () => {
		const info = parseCFF(cff({ glyphs: ["A"] }));
		expect(info.codeToName[0x41]).toBe("A");
		expect(info.codeToName[0x20]).toBe("space");
	});

	it("maps glyphs to CIDs for CID-keyed fonts", () => {
		const info = parseCFF(cff({ glyphs: ["x", "y"], cid: true, cids: [100, 7000] }));
		expect(info.isCID).toBe(true);
		expect(info.gidToName).toBeNull();
		expect(info.gidToCid).toEqual([0, 100, 7000]);
	});

	it("finds the CFF table inside an OpenType wrapper", () => {
		const bare = cff({ glyphs: ["A"] });
		const otf = new Uint8Array(12 + 16 + bare.length);
		const dv = new DataView(otf.buffer);
		otf.set([0x4f, 0x54, 0x54, 0x4f]);
		dv.setUint16(4, 1);
		dv.setUint32(12, 0x43464620);
		dv.setUint32(20, 28);
		dv.setUint32(24, bare.length);
		otf.set(bare, 28);
		expect(isSfnt(otf)).toBe(true);
		expect(unwrapCFF(otf)).toEqual(bare);
		expect(unwrapCFF(bare)).toBe(bare);
		expect(isSfnt(bare)).toBe(false);
	});
});

describe("parseType1Encoding", () => {
	const enc = new TextEncoder();
	it("reads the clear-text encoding vector", () => {
		const r = parseType1Encoding(
			enc.encode(
				"%!PS-AdobeFont-1.0\n/Encoding 256 array\ndup 65 /A put\ndup 200 /lantern put\nreadonly def\neexec dup 66 /B put",
			),
		);
		expect(r.standard).toBe(false);
		expect(r.n).toBe(2);
		expect(r.codeToName[65]).toBe("A");
		expect(r.codeToName[200]).toBe("lantern");
		expect(r.codeToName[66]).toBe("");
	});

	it("says when the font uses the standard encoding", () => {
		expect(parseType1Encoding(enc.encode("/Encoding StandardEncoding def")).standard).toBe(true);
	});
});
