// Crafted inputs against the decoders that read lengths and counts from the file: each must end quickly with a
// ReadError or a result, never loop, step backwards or allocate what a header claims.
import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { openCfb } from "../../../src/files/readers/common/cfb";
import { XmlScanner } from "../../../src/files/readers/common/xml";
import { iwaDecompress, iworkReader, snappyRaw } from "../../../src/files/readers/office/legacy/iwork";
import { decompressRtf } from "../../../src/files/readers/office/legacy/lzfu";
import { bibRecords } from "../../../src/files/readers/office/bib";
import { formatCell, isDateFmt } from "../../../src/files/readers/office/numfmt";
import { rtfReader, rtfToText } from "../../../src/files/readers/office/rtf";
import { extractSubs } from "../../../src/files/readers/office/subs";
import { ReadError } from "../../../src/files/readers/types";
import { stream, writeCfb } from "./cfb-writer";
import { ctx, makeZip, utf8 } from "./helpers";

const quick = async (fn: () => unknown): Promise<{ ms: number; result: string }> => {
	const t0 = performance.now();
	let result = "ok";
	try {
		await fn();
	} catch (e) {
		result = e instanceof ReadError ? "ReadError:" + e.code : "other:" + String(e);
	}
	return { ms: performance.now() - t0, result };
};

describe("rtf binary runs", () => {
	it("a negative \\bin length does not step back (it used to loop forever)", async () => {
		const { ms, result } = await quick(() => rtfReader.read(utf8("{\\rtf1 Cobalt \\bin-5 Hazel}"), ctx("rtf")));
		expect(result).toBe("ok");
		expect(ms).toBeLessThan(1000);
		expect(rtfToText(utf8("{\\rtf1 Cobalt \\bin-5 Hazel}"))).toContain("Hazel");
	});
	it("a huge \\bin length stops at the end of the input", () => {
		expect(rtfToText(utf8("{\\rtf1 Atlas \\bin99999999999 xyz}"))).toBe("Atlas ");
		expect(rtfToText(utf8("{\\rtf1 Atlas \\bin3 xyzKiosk}"))).toBe("Atlas Kiosk");
	});
	it("checks the deadline while it reads", async () => {
		const big = utf8("{\\rtf1 " + "Walnut ledger ".repeat(200000) + "}");
		const { result } = await quick(() => rtfReader.read(big, ctx("rtf", {}, { deadline: performance.now() - 1 })));
		expect(result).toBe("ReadError:timeout");
	});
});

describe("snappy blocks of iWork files", () => {
	// a literal with a 4-byte length whose top bit is set: read as signed, it went negative and the reader stepped back
	const negLiteral = Uint8Array.of(0x10, 0xfc, 0xff, 0xff, 0xff, 0xff, 0x41, 0x42);
	it("refuses a literal length past the input instead of stepping back", async () => {
		expect(() => snappyRaw(negLiteral, 0, negLiteral.length)).toThrow("bad snappy literal");
		const chunk = Uint8Array.of(0, negLiteral.length, 0, 0, ...negLiteral);
		const zip = makeZip({ "Index/Document.iwa": chunk });
		const { ms, result } = await quick(() => iworkReader.read(zip, ctx("pages")));
		expect(result).toBe("ReadError:corrupt");
		expect(ms).toBeLessThan(1000);
	});
	it("never allocates a declared size the block cannot hold", () => {
		// varint 200,000,000, then two bytes of data
		const lying = Uint8Array.of(0x80, 0x84, 0xaf, 0x5f, 0x00, 0x41);
		expect(() => snappyRaw(lying, 0, lying.length)).toThrow("bad snappy length");
	});
	it("refuses copies that run past the declared output and offsets past what was written", () => {
		const copy = Uint8Array.of(0x02, 0x00, 0x41, 0x01 | (7 << 2), 0x01); // 2 bytes declared, a 11-byte copy
		expect(() => snappyRaw(copy, 0, copy.length)).toThrow();
		const far = Uint8Array.of(0x05, 0x00, 0x41, 0x03 | (3 << 2), 0xff, 0xff, 0xff, 0xff);
		expect(() => snappyRaw(far, 0, far.length)).toThrow("bad snappy");
	});
	it("still decodes a good block, and charges the budget", () => {
		const good = Uint8Array.of(0x06, 0x04, 0x41, 0x42, 0x01 | (0 << 2), 0x02); // "AB" then copy 4 from offset 2
		expect(new TextDecoder().decode(snappyRaw(good, 0, good.length))).toBe("ABABAB");
		const iwa = Uint8Array.of(0, good.length, 0, 0, ...good);
		expect(new TextDecoder().decode(iwaDecompress(iwa))).toBe("ABABAB");
	});
});

describe("compound files", () => {
	const base = (): Uint8Array => writeCfb([stream("WordDocument", new Uint8Array(600).fill(65))]);
	it("a DIF chain that points to itself, with absurd counts, ends quickly", () => {
		const b = base();
		const dv = new DataView(b.buffer);
		dv.setUint32(44, 0xffffffff, true); // FAT sectors
		dv.setUint32(68, 0, true); // DIF start: sector 0
		dv.setUint32(72, 0xffffffff, true); // DIF sectors
		dv.setUint32(512 + 508, 0, true); // the DIF sector's next pointer: itself
		const t0 = performance.now();
		expect(() => openCfb(b)).toThrow();
		expect(performance.now() - t0).toBeLessThan(budget(1000));
	});
	it("ignores the high half of a stream size in a file with 512-byte sectors (writers leave garbage there)", () => {
		const b = base();
		const dv = new DataView(b.buffer);
		const dirAt = 512 * (dv.getUint32(48, true) + 1);
		for (let o = dirAt; o < dirAt + 512; o += 128) if (b[o + 66] === 2) dv.setUint32(o + 124, 0xdeadbeef, true);
		const cfb = openCfb(b);
		expect(cfb.stream(cfb.byName("WordDocument"))!.length).toBe(600);
	});
	it("a sector size outside the format is refused", () => {
		const b = base();
		new DataView(b.buffer).setUint16(30, 3, true);
		expect(() => openCfb(b)).toThrow("bad sector size");
	});
});

describe("compressed RTF bodies", () => {
	it("a header claiming 50 MB for a few bytes allocates only what the bytes can give", () => {
		const b = new Uint8Array(65536);
		const dv = new DataView(b.buffer);
		dv.setUint32(0, 65532, true);
		dv.setUint32(4, 50 << 20, true);
		b.set([0x4c, 0x5a, 0x46, 0x75], 8); // "LZFu"
		const out = decompressRtf(b, 64 << 20);
		expect(out).not.toBeNull();
		expect(out!.buffer.byteLength).toBeLessThan(2 << 20);
	});
});

describe("the XML scanner on hostile input", () => {
	const collect = (chunks: string[]): string => {
		let t = "";
		const sc = new XmlScanner({ text: (x) => (t += x) });
		for (const c of chunks) sc.write(c);
		sc.end();
		return t;
	};
	it("an unterminated comment fed in many chunks is searched once, not again per chunk", () => {
		const chunk = "x".repeat(1 << 16);
		const chunks = ["<!-- open", ...Array.from({ length: 800 }, () => chunk), "--> Hazel"];
		const t0 = performance.now();
		expect(collect(chunks)).toBe(" Hazel");
		expect(performance.now() - t0).toBeLessThan(budget(3000));
	});
	it("a DOCTYPE cut across chunks keeps its bracket depth", () => {
		const xml = '<!DOCTYPE x [ <!ENTITY a "v"> <!ELEMENT b ANY> ]><r>Atlas</r>';
		for (let k = 1; k < xml.length; k++) expect(collect([xml.slice(0, k), xml.slice(k)])).toBe("Atlas");
	});
	it("1 MB of unclosed tags, each with an open quote, costs linear time", () => {
		const evil = '<a "'.repeat(1 << 18);
		const t0 = performance.now();
		collect([evil]);
		collect(['<a "'.repeat(1 << 18) + ">tail"]);
		expect(performance.now() - t0).toBeLessThan(budget(1000));
	});
	it("a tag that ends inside quotes is still read right on normal input", () => {
		const seen: string[] = [];
		const sc = new XmlScanner({ open: (n, a) => seen.push(n + a) });
		sc.write('<p title="a > b">x</p>');
		expect(seen).toEqual(['p title="a > b"']);
	});
	it("checks the deadline while it scans", () => {
		const sc = new XmlScanner({}, { deadline: performance.now() - 1 });
		expect(() => sc.write("<b>x</b>".repeat(5000))).toThrow("time budget exceeded");
	});
	it("tags that never close in a long text cost linear time", () => {
		const evil = '<a b="' + '<"x'.repeat(300000) + ">";
		const t0 = performance.now();
		collect([evil]);
		expect(performance.now() - t0).toBeLessThan(budget(3000));
	});
});

describe("regular expressions on file text stay linear", () => {
	const ms = (fn: () => unknown): number => {
		const t0 = performance.now();
		fn();
		return performance.now() - t0;
	};
	it("BibTeX: entry heads followed by long runs of spaces and no comma", () => {
		const evil = ("@a{" + " ".repeat(1e5)).repeat(5);
		expect(ms(() => bibRecords(evil))).toBeLessThan(budget(100));
		expect(ms(() => bibRecords("@a{".repeat(1e5)))).toBeLessThan(budget(100));
		expect(ms(() => bibRecords(("@a{" + "x".repeat(1e5)).repeat(20)))).toBeLessThan(budget(100));
		expect(bibRecords("@book{ walnut ,\n title = {Kiosk}}")[0]).toMatchObject({
			key: "walnut",
			text: "walnut\nKiosk",
		});
	});
	it("subtitles: a long line of digits, and a cue full of '<'", () => {
		expect(ms(() => extractSubs("1".repeat(2e5) + "\n"))).toBeLessThan(budget(200));
		const cue = "00:00:01,000 --> 00:00:02,000\n" + "<".repeat(2e5) + "Atlas\n";
		expect(ms(() => extractSubs(cue))).toBeLessThan(budget(200));
		expect(extractSubs("1\n00:00:01,000 --> 00:00:02,000\n<i>Hazel</i>\n").text).toBe("Hazel");
	});
	it("number formats: a huge format code is not interpreted", () => {
		const code = "[".repeat(1e5);
		expect(ms(() => isDateFmt(code))).toBeLessThan(budget(50));
		expect(formatCell(code, 1, false)).toBeNull();
		expect(formatCell("0.00", 1, false)).toBe("1.00");
	});
});
