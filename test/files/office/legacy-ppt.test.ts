import { describe, expect, it } from "vitest";
import { pptReader } from "../../../src/files/readers/office/legacy/ppt";
import { Bytes, stream, utf16, writeCfb } from "./cfb-writer";
import { allText, ctx } from "./helpers";
import { cp1251, failure, noise } from "./legacy-util";

const atom = (type: number, data: Uint8Array, instance = 0): Uint8Array =>
	new Bytes()
		.u16(instance << 4)
		.u16(type)
		.u32(data.length)
		.bytes(data)
		.done();
const box = (type: number, kids: Uint8Array[], instance = 0): Uint8Array => {
	const body = new Bytes();
	for (const k of kids) body.bytes(k);
	const b = body.done();
	return new Bytes()
		.u16(0xf | (instance << 4))
		.u16(type)
		.u32(b.length)
		.bytes(b)
		.done();
};
const header = (t: number): Uint8Array => atom(0x0f9f, new Bytes().u32(t).done());
const chars = (s: string): Uint8Array => atom(0x0fa0, utf16(s));
const bytesAtom = (b: Uint8Array): Uint8Array => atom(0x0fa8, b);
const font = (charset: number): Uint8Array => {
	const f = new Uint8Array(68);
	f[64] = charset;
	return atom(0x0fb7, f);
};

const PROMPT = "Click to edit Master title style";

const deck = (extraSlides: Uint8Array[] = []): Uint8Array => {
	const doc = box(0x03e8, [
		font(0xcc),
		box(0x0ff0, [header(0), chars(PROMPT), header(4), chars("Moonbridge footer box")], 1),
		box(
			0x0ff0,
			[
				header(0),
				chars("Atlas quarterly plan"),
				header(1),
				bytesAtom(cp1251("Привет команда")),
				header(1),
				chars(PROMPT),
				...extraSlides,
			],
			0,
		),
		box(0x0ff0, [header(2), chars("Hazel speaker notes")], 2),
	]);
	return writeCfb([stream("PowerPoint Document", doc), stream("Current User", new Uint8Array(20))]);
};

describe("legacy PowerPoint", () => {
	it("reads slide text (UTF-16 and 8-bit in the fonts' code page), notes and master text boxes; drops the master prompts", async () => {
		const r = await pptReader.read(deck(), ctx("ppt"));
		expect(r.kind).toBe("ppt");
		expect(r.units.map((u) => [u.label, u.text])).toEqual([
			["slides", "Atlas quarterly plan\nПривет команда"],
			["notes", "Hazel speaker notes"],
			["master text boxes", "Moonbridge footer box"],
		]);
		expect(allText(r)).not.toContain("Click to edit");
		expect(pptReader.sniff?.(deck())).toBe(true);
	});
	it("stops at the deadline and at the output cap", async () => {
		const many = Array.from({ length: 600 }, (_, i) => chars(`Walnut slide line ${i}`));
		const f = deck(many);
		expect(await failure(() => pptReader.read(f, ctx("ppt", {}, { deadline: performance.now() - 1 })))).toBe(
			"timeout",
		);
		const r = await pptReader.read(f, ctx("ppt", { maxOutputChars: 100 }));
		expect(r.flags).toContain("truncated");
	});
	it("gives ReadError on noise, a cut file and a compound file without the stream", async () => {
		expect(await failure(() => pptReader.read(noise(3000, 7), ctx("ppt")))).toBe("corrupt");
		const f = deck();
		expect(await failure(() => pptReader.read(f.subarray(0, 1200), ctx("ppt")))).toBe("corrupt");
		expect(await failure(() => pptReader.read(writeCfb([stream("Other", new Uint8Array(10))]), ctx("ppt")))).toBe(
			"corrupt",
		);
	});
});
