import { describe, expect, it } from "vitest";
import { decompressRtf } from "../../../src/files/readers/office/legacy/lzfu";
import { extractMsg, msgReader, msgText } from "../../../src/files/readers/office/legacy/msg";
import { Bytes, storage, stream, utf16, writeCfb, type CfbNode } from "./cfb-writer";
import { allText, ctx } from "./helpers";
import { cp1251, failure, noise } from "./legacy-util";

const hex = (h: string): Uint8Array => Uint8Array.from(h.replace(/\s/g, "").match(/../g)!, (x) => parseInt(x, 16));
/** The compressed RTF example of the format description. */
const LZFU = "2d0000002b0000004c5a4675f1c5c7a70300 0a0072637067313235 42320af32068656c09002062770 5b06c647d0a800fa0";
const latin = (u: Uint8Array): string => String.fromCharCode(...u);

const prop = (tag: string, v: Uint8Array): CfbNode => stream(`__substg1.0_${tag}`, v);
const props = (header: number, entries: [number, number][] = []): CfbNode => {
	const b = new Bytes();
	for (let i = 0; i < header; i++) b.u8(0);
	for (const [tag, v] of entries) b.u32(tag).u32(6).u32(v).u32(0);
	return stream("__properties_version1.0", b.done());
};

const message = (): Uint8Array =>
	writeCfb([
		props(32),
		prop("0037001F", utf16("Walnut review")),
		prop("0C1A001F", utf16("Hazel Moon")),
		prop("5D01001F", utf16("hazel@example.org")),
		prop("0E04001F", utf16("Atlas Team")),
		prop("10000102", new Uint8Array(16)), // a binary twin of the body: the text wins
		prop("1000001F", utf16("The Cobalt budget review moves to Thursday afternoon.\0")),
		storage("__recip_version1.0_#00000000", [
			props(8),
			prop("3001001F", utf16("Atlas Team")),
			prop("39FE001F", utf16("atlas@example.org")),
		]),
		storage("__attach_version1.0_#00000000", [props(8), prop("3707001F", utf16("Kiosk plan.pdf"))]),
		storage("__attach_version1.0_#00000001", [
			props(8),
			prop("3707001F", utf16("Forwarded.msg")),
			storage("__substg1.0_3701000D", [
				props(24, [[0x3ffd0003, 1251]]),
				prop("0037001E", cp1251("Отчет Небула")),
				prop("1000001E", cp1251("Привет команда, отчет готов к пятнице")),
			]),
		]),
	]);

describe("compressed RTF", () => {
	it("decompresses the example of the format description", () => {
		expect(latin(decompressRtf(hex(LZFU))!)).toMatch(/^\{\\rtf1\\ansi\\ansicpg1252\\pard hello world\}/);
	});
	it("returns an uncompressed (MELA) body as it is, and refuses absurd sizes", () => {
		const b = new Uint8Array(21);
		const dv = new DataView(b.buffer);
		dv.setUint32(0, 17, true);
		dv.setUint32(4, 5, true);
		b.set([77, 69, 76, 65], 8);
		b.set([123, 92, 114, 116, 102], 16);
		expect(latin(decompressRtf(b)!)).toBe("{\\rtf");
		const big = new Uint8Array(40);
		new DataView(big.buffer).setUint32(4, 1e9, true);
		big.set([76, 90, 70, 117], 8);
		expect(() => decompressRtf(big, 1e6)).toThrow("too large");
		const junk = new Uint8Array(40).fill(0xff);
		new DataView(junk.buffer).setUint32(0, 36, true);
		new DataView(junk.buffer).setUint32(4, 1000, true);
		junk.set([76, 90, 70, 117], 8);
		expect(decompressRtf(junk, 1e6)!.length).toBeLessThanOrEqual(1000);
	});
});

describe("Outlook messages", () => {
	it("reads subject, people, body, recipients, attachment names and an embedded message in its code page", async () => {
		const m = extractMsg(message());
		expect(m.subject).toBe("Walnut review");
		expect(m.from).toBe("Hazel Moon hazel@example.org");
		expect(m.body).toBe("The Cobalt budget review moves to Thursday afternoon.");
		expect(m.recipients).toEqual(["Atlas Team atlas@example.org"]);
		expect(m.attachments).toEqual(["Kiosk plan.pdf", "Forwarded.msg"]);
		expect(m.embedded[0]!.subject).toBe("Отчет Небула");
		const r = await msgReader.read(message(), ctx("msg"));
		expect(r.meta).toMatchObject({ title: "Walnut review", author: "Hazel Moon hazel@example.org" });
		expect(r.units.map((u) => u.label)).toEqual(["properties", "message", "attached message 1"]);
		expect(r.units[0]!.text).toBe("Walnut review");
		expect(
			r.units
				.slice(1)
				.map((u) => u.text)
				.join("\n"),
		).toBe(msgText(m));
		expect(r.units[2]!.text).toContain("Привет команда");
	});
	it("reads a body that is only compressed RTF", async () => {
		const f = writeCfb([props(32), prop("0037001F", utf16("Moonbridge")), prop("10090102", hex(LZFU))]);
		expect(allText(await msgReader.read(f, ctx("msg")))).toContain("hello world");
	});
	it("stops at the deadline, and gives ReadError on noise and a cut file", async () => {
		const many = Array.from({ length: 300 }, (_, i) =>
			storage(`__attach_version1.0_#${String(i).padStart(8, "0")}`, [prop("3707001F", utf16(`file ${i}.txt`))]),
		);
		const f = writeCfb([props(32), prop("0037001F", utf16("Nebula")), ...many]);
		expect(await failure(() => msgReader.read(f, ctx("msg", {}, { deadline: performance.now() - 1 })))).toBe(
			"timeout",
		);
		expect(await failure(() => msgReader.read(noise(4000, 3), ctx("msg")))).toBe("corrupt");
		const g = message();
		expect(await failure(() => msgReader.read(g.subarray(0, g.length >> 1), ctx("msg")))).toBe("corrupt");
	});
	it("flags truncated at the output cap", async () => {
		const r = await msgReader.read(message(), ctx("msg", { maxOutputChars: 40 }));
		expect(r.flags).toContain("truncated");
	});
});
