import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { docReader, extractDoc } from "../../../src/files/readers/office/legacy/doc";
import { Bytes, bytes8, storage, stream, utf16, writeCfb } from "./cfb-writer";
import { allText, ctx } from "./helpers";
import { failure } from "./legacy-util";

/** A Word 97 file: a FIB, a CLX with one Prc and a piece table of an 8-bit piece and a UTF-16 piece. */
const word97 = (piece8: string, piece16: string, extra: { embedded?: boolean } = {}): Uint8Array => {
	const textAt = 1024;
	const at16 = textAt + piece8.length + (piece8.length & 1);
	const wd = new Uint8Array(at16 + piece16.length * 2);
	const dv = new DataView(wd.buffer);
	dv.setUint16(0, 0xa5ec, true);
	dv.setUint16(0x0a, 0x200, true); // the table stream is 1Table
	dv.setUint16(32, 14, true); // csw
	dv.setUint16(62, 22, true); // cslw
	dv.setUint32(64 + 3 * 4, piece8.length + piece16.length, true); // ccpText
	dv.setUint16(152, 93, true); // cbRgFcLcb
	wd.set(bytes8(piece8), textAt);
	wd.set(utf16(piece16), at16);
	const plc = new Bytes()
		.u32(0)
		.u32(piece8.length)
		.u32(piece8.length + piece16.length)
		.u16(0)
		.u32((textAt * 2) | 0x40000000)
		.u16(0)
		.u16(0)
		.u32(at16)
		.u16(0)
		.done();
	const clx = new Bytes().u8(1).u16(2).u8(0, 0).u8(2).u32(plc.length).bytes(plc).done();
	dv.setUint32(154 + 33 * 8, 0, true); // fcClx
	dv.setUint32(154 + 33 * 8 + 4, clx.length, true);
	const nodes = [stream("WordDocument", wd), stream("1Table", clx)];
	if (extra.embedded) {
		const inner = new Uint8Array(1024);
		new DataView(inner.buffer).setUint16(0, 0xa5dc, true);
		nodes.unshift(storage("ObjectPool", [stream("WordDocument", inner)]));
	}
	return writeCfb(nodes);
};

const word6 = (text: string): Uint8Array => {
	const wd = new Uint8Array(0x200 + text.length);
	const dv = new DataView(wd.buffer);
	dv.setUint16(0, 0xa5dc, true);
	dv.setUint32(0x18, 0x200, true);
	dv.setUint32(0x1c, 0x200 + text.length, true);
	wd.set(bytes8(text), 0x200);
	return writeCfb([stream("WordDocument", wd)]);
};

describe("legacy Word", () => {
	it("reads the pieces of a Word 97 file in order, 8-bit and UTF-16, with marks turned into text", async () => {
		const f = word97("Cobalt harbour caf\xe9 report\r", "Moonbridge Ω notes\x07cell\x13field\r", {
			embedded: true,
		});
		expect(extractDoc(f)).toEqual({
			version: "word97",
			text: "Cobalt harbour café report\nMoonbridge Ω notes\tcell field\n",
		});
		const r = await docReader.read(f, ctx("doc"));
		expect(r.kind).toBe("doc");
		expect(r.units.map((u) => u.label)).toEqual(["document"]);
		expect(allText(r)).toContain("Moonbridge Ω notes");
		expect(docReader.sniff?.(f)).toBe(true);
	});
	it("reads a Word 6 file as one cp1252 run", () => {
		expect(extractDoc(word6("Amber Studio \xfcber alles\r"))).toEqual({
			version: "word6",
			text: "Amber Studio über alles\n",
		});
	});
	it("cuts a long document into slices and keeps every word", async () => {
		const line = "Atlas kiosk walnut ledger entry with several plain words\r";
		const r = await docReader.read(word97(line.repeat(200), "Nebula end\r"), ctx("doc"));
		expect(r.units.length).toBeGreaterThan(3);
		expect(r.units[1]!.label).toBe("document, part 2");
		expect(
			r.units
				.map((u) => u.text)
				.join("\n")
				.split(/\s+/)
				.filter(Boolean).length,
		).toBe(200 * 9 + 2);
	});
	it("flags truncated at the output cap", async () => {
		const r = await docReader.read(word97("Hazel ".repeat(100), "x"), ctx("doc", { maxOutputChars: 20 }));
		expect(r.flags).toContain("truncated");
		expect(allText(r).length).toBeLessThanOrEqual(20);
	});
	it("refuses a looping directory chain, random bytes, a cut file and a stream above the cap with a ReadError", async () => {
		const good = word97("Kiosk text\r", "more\r");
		const loop = writeCfb([stream("WordDocument", new Uint8Array(600))], { loopDir: true });
		const t0 = performance.now();
		expect(await failure(() => docReader.read(loop, ctx("doc")))).toBe("corrupt");
		expect(performance.now() - t0).toBeLessThan(budget(1000));
		const junk = Uint8Array.from({ length: 4096 }, (_, i) => (i * 131 + 7) & 255);
		expect(await failure(() => docReader.read(junk, ctx("doc")))).toBe("corrupt");
		expect(await failure(() => docReader.read(good.subarray(0, good.length >> 1), ctx("doc")))).toBe("corrupt");
		expect(await failure(() => docReader.read(good, ctx("doc", { maxInflatedBytes: 1000 })))).toBe("limit");
	});
});
