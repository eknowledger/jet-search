import { describe, expect, it } from "vitest";
import { iwaDecompress, iworkReader, snappyRaw } from "../../../src/files/readers/office/legacy/iwork";
import { allText, concat, makeZip, read, utf8 } from "./helpers";
import { robustness } from "./robustness";

const varint = (v: number): number[] => {
	const o: number[] = [];
	let x = v;
	while (x >= 0x80) {
		o.push((x & 0x7f) | 0x80);
		x >>>= 7;
	}
	o.push(x);
	return o;
};
const field = (n: number, payload: number[]): number[] => [(n << 3) | 2, ...varint(payload.length), ...payload];

/** One .iwa record: archive info (id, message info with type and length), then the payload. */
const record = (id: number, type: number, payload: number[]): number[] => {
	const info = [0x08, ...varint(id), ...field(2, [0x08, ...varint(type), 0x18, ...varint(payload.length)])];
	return [...varint(info.length), ...info, ...payload];
};

/** Snappy with literals only, in chunks of at most 60 bytes. */
const snappy = (data: number[]): number[] => {
	const o = [...varint(data.length)];
	for (let i = 0; i < data.length; i += 60) {
		const part = data.slice(i, i + 60);
		o.push((part.length - 1) << 2, ...part);
	}
	return o;
};
const iwa = (data: number[]): Uint8Array => {
	const block = snappy(data);
	return Uint8Array.from([0, block.length & 255, (block.length >> 8) & 255, block.length >> 16, ...block]);
};

const str = (s: string): number[] => [...utf8(s)];

describe("iwork", () => {
	it("reads the text storages and the table strings of a 2013+ file", async () => {
		const data = [
			...record(1, 2001, field(3, str("Nebula keynote opening"))),
			...record(2, 6005, field(3, field(3, str("Walnut cell")))),
		];
		const r = await read(iworkReader, makeZip({ "Index/Document.iwa": iwa(data) }), "key");
		expect(r.kind).toBe("iwork");
		expect(r.units.map((u) => [u.label, u.text])).toEqual([
			["document", "Nebula keynote opening"],
			["tables", "Walnut cell"],
		]);
	});

	it("reads a bundle saved with Index.zip inside", async () => {
		const inner = makeZip(
			{ "Index/Document.iwa": iwa(record(1, 2001, field(3, str("Hazel pages text")))) },
			{ stored: true },
		);
		const r = await read(iworkReader, makeZip({ "Doc.pages/Index.zip": inner }, { stored: true }), "pages");
		expect(allText(r)).toBe("Hazel pages text");
	});

	it("reads the iWork '09 index.xml form", async () => {
		const xml =
			'<sl:document xmlns:sf="sf" xmlns:sfa="sfa"><sf:p>Cobalt pages text<sf:br/>second line</sf:p><sf:t sfa:s="Amber cell"/></sl:document>';
		const r = await read(iworkReader, makeZip({ "index.xml": xml }), "pages");
		expect(r.units.map((u) => u.text)).toEqual(["Cobalt pages text\nsecond line\nAmber cell\n"]);
	});

	it("decodes Snappy copies and refuses bad offsets", () => {
		// "abcabcabc": literal "abc", then a copy of length 6 at offset 3 (tag type 1: len-4 in bits 2-4)
		const block = Uint8Array.from([9, 2 << 2, 97, 98, 99, ((6 - 4) << 2) | 1, 3]);
		expect(new TextDecoder().decode(snappyRaw(block, 0, block.length))).toBe("abcabcabc");
		const bad = Uint8Array.from([9, ((6 - 4) << 2) | 1, 3]);
		expect(() => snappyRaw(bad, 0, bad.length)).toThrow("bad snappy offset");
		expect(iwaDecompress(concat([iwa(str("Kiosk"))])).length).toBe(5);
	});

	robustness(iworkReader, "pages", () =>
		makeZip({ "Index/Document.iwa": iwa(record(1, 2001, field(3, str("Atlas keynote text body")))) }),
	);
});
