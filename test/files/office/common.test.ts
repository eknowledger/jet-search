import { describe, expect, it, vi } from "vitest";
import { unescapeOffice } from "../../../src/files/readers/common/parts";
import { randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { makeBudget, LimitError } from "../../../src/files/readers/common/budget";
import { sliceText, UnitSink } from "../../../src/files/readers/common/doc";
import { inflateRaw } from "../../../src/files/readers/common/inflate";
import { XmlScanner, attr, decodeHtml } from "../../../src/files/readers/common/xml";
import { fromBytes, openZip, ZipError } from "../../../src/files/readers/common/zip";
import { ctx, makeZip, utf8 } from "./helpers";

const zipCode = async (p: Promise<unknown>): Promise<string> => {
	try {
		await p;
		return "ok";
	} catch (e) {
		return e instanceof ZipError ? e.code : String(e);
	}
};

describe("inflate", () => {
	it("inflates what zlib deflates, and stops at the output cap", () => {
		const raw = utf8("Walnut harbour ledger ".repeat(500));
		const comp = new Uint8Array(deflateRawSync(raw));
		expect(new TextDecoder().decode(inflateRaw(comp))).toBe(new TextDecoder().decode(raw));
		expect(() => inflateRaw(comp, 1000)).toThrow("output limit");
	});
	it("throws on garbage instead of looping", () => {
		const junk = new Uint8Array(64).map((_, i) => (i * 37 + 11) & 255);
		expect(() => inflateRaw(junk, 1 << 20)).toThrow();
	});
});

describe("zip: an entry that says it is small", () => {
	/** Whether an entry of `kb` random kilobytes listed as 100 bytes reads, and the longest read it made. */
	const lying = async (kb: number): Promise<{ code: string; longest: number }> => {
		const bytes = makeZip({ "a.bin": new Uint8Array(randomBytes(kb << 10)) }, { lieSize: 100 });
		let longest = 0;
		const z = await openZip({
			size: bytes.length,
			read: (off, len) => {
				longest = Math.max(longest, len);
				return Promise.resolve(bytes.subarray(off, Math.min(bytes.length, off + len)));
			},
		});
		return { code: await zipCode(z.bytes(z.get("a.bin")!)), longest };
	};

	it("caps its output at twice its listed size however many bytes it stores", async () => {
		const [a, b] = [await lying(200), await lying(300)];
		expect(a.code).toBe("limit");
		expect(b.code).toBe("limit");
	});

	it("reads its stored bytes in chunks without a decompression stream too", async () => {
		vi.stubGlobal("DecompressionStream", undefined);
		try {
			const r = await lying(600);
			expect(r.code).toBe("limit");
			expect(r.longest).toBeLessThanOrEqual(256 << 10);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("reads a large compressed entry in chunks even when its listed size is tiny", async () => {
		// 2 MB that does not compress, listed as 100 bytes.
		const noise = new Uint8Array(randomBytes(2 << 20));
		const bytes = makeZip({ "big.bin": noise }, { lieSize: 100 });
		let longest = 0;
		const z = await openZip({
			size: bytes.length,
			read: (off, len) => {
				longest = Math.max(longest, len);
				return Promise.resolve(bytes.subarray(off, Math.min(bytes.length, off + len)));
			},
		});
		await zipCode(
			(async () => {
				for await (const _ of z.stream(z.get("big.bin")!));
			})(),
		);
		expect(z.get("big.bin")?.csize).toBeGreaterThan(2_000_000);
		expect(longest).toBeLessThanOrEqual(z.limits.chunk);
	});
});

describe("zip", () => {
	it("lists entries and reads stored and deflated ones", async () => {
		for (const stored of [false, true]) {
			const z = await openZip(fromBytes(makeZip({ "a/b.xml": "<x>Cobalt</x>", "c.txt": "Amber" }, { stored })));
			expect([...z.entries.keys()].sort()).toEqual(["a/b.xml", "c.txt"]);
			expect(new TextDecoder().decode(await z.bytes(z.get("A/B.XML")!))).toBe("<x>Cobalt</x>");
		}
	});
	it("stops a bomb: a header that lies about the size, and the output caps", async () => {
		const big = new Uint8Array(40 << 20).fill(48);
		const z = await openZip(fromBytes(makeZip({ "bomb.xml": big }, { lieSize: 10 })));
		expect(await zipCode(z.bytes(z.get("bomb.xml")!))).toBe("limit");
		const z2 = await openZip(fromBytes(makeZip({ "bomb.xml": big })), { maxEntryOut: 1 << 20 });
		expect(await zipCode(z2.bytes(z2.get("bomb.xml")!))).toBe("limit");
	});
	it("refuses too many entries and a cut file", async () => {
		const files: Record<string, string> = {};
		for (let i = 0; i < 50; i++) files[`f${i}.txt`] = "x";
		expect(await zipCode(openZip(fromBytes(makeZip(files)), { maxEntries: 10 }))).toBe("limit");
		const cut = makeZip({ "a.txt": "Hazel".repeat(100) }).subarray(0, 40);
		expect(await zipCode(openZip(fromBytes(cut)))).toBe("notzip");
	});
	it("stops at the deadline", async () => {
		const z = await openZip(fromBytes(makeZip({ "a.xml": "y".repeat(1 << 20) })), { ms: -1 });
		expect(await zipCode(z.bytes(z.get("a.xml")!))).toBe("time");
	});
});

describe("xml scanner", () => {
	it("reads tags, attributes and entities, and skips a DOCTYPE with entities", () => {
		const seen: string[] = [];
		const sc = new XmlScanner({
			open: (n, a) => seen.push(`<${n}${attr(a, "w:val") ? "=" + attr(a, "w:val") : ""}>`),
			text: (t) => seen.push(t),
		});
		const xml = '<!DOCTYPE x [<!ENTITY a "AAAA">]><w:p w:val="Moon &amp; bridge">Kiosk &lt;1&gt; &#x41;&a;</w:p>';
		for (let i = 0; i < xml.length; i += 7) sc.write(xml.slice(i, i + 7)); // chunk boundaries anywhere
		sc.end();
		expect(seen.join("")).toBe("<w:p=Moon & bridge>Kiosk <1> A&a;");
	});
	it("restores the usual Office prefixes", () => {
		const names: string[] = [];
		const sc = new XmlScanner({ open: (n) => names.push(n) });
		sc.write(
			'<x:document xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><x:t/></x:document>',
		);
		expect(names).toEqual(["w:document", "w:t"]);
	});
	it("decodes HTML entities", () => {
		expect(decodeHtml("caf&eacute; &mdash; &euro;5 &bogus;")).toBe("café — €5 &bogus;");
	});
});

describe("budget and units", () => {
	it("throws typed limit errors", () => {
		const b = makeBudget({ totalBytes: 10, maxEntries: 2, maxDepth: 1, ms: -1 });
		expect(() => b.charge(11)).toThrow(LimitError);
		b.count();
		b.count();
		expect(() => b.count()).toThrow("too many entries");
		expect(() => b.depth(2)).toThrow("nesting too deep");
		expect(() => b.check()).toThrow("time budget exceeded");
	});
	it("slices long text at line ends and keeps every word", () => {
		const text = Array.from({ length: 400 }, (_, i) => `line ${i} of the Atlas ledger`).join("\n");
		const parts = sliceText(text, 500);
		expect(parts.length).toBeGreaterThan(10);
		expect(parts.every((p) => p.length <= 500)).toBe(true);
		expect(parts.join("\n")).toBe(text);
		const code = ("a,b;c:d".repeat(150) + "{x}").repeat(3);
		const cut = sliceText(code, 500);
		expect(cut.join("")).toBe(code);
		expect(cut.every((p) => /[,;:}]$/.test(p) || p === cut[cut.length - 1])).toBe(true);
		const cjk = "雲".repeat(1200);
		expect(sliceText(cjk, 500).join("")).toBe(cjk);
	});
	it("caps units and characters, and honours onUnit", () => {
		const s = new UnitSink(ctx("txt", { maxUnits: 2 }));
		expect(s.add("a", "one")).toBe(true);
		expect(s.add("b", "two")).toBe(true);
		expect(s.truncated).toBe(false);
		expect(s.add("c", "three")).toBe(false);
		expect(s.truncated).toBe(true);
		const t = new UnitSink(ctx("txt", { maxOutputChars: 5 }));
		t.add("a", "abcdefgh");
		expect(t.units[0]!.text).toBe("abcde");
		expect(t.truncated).toBe(true);
		const seen: number[] = [];
		const u = new UnitSink(ctx("txt", {}, { onUnit: (x) => (seen.push(x.n), x.n < 2) }));
		u.add("a", "1");
		u.add("b", "2");
		u.add("c", "3");
		expect(seen).toEqual([1, 2]);
		expect(u.truncated).toBe(true);
	});
});

describe("Office escapes in properties", () => {
	it("decodes _xHHHH_ and turns the control characters it stands for into spaces", () => {
		expect(unescapeOffice("Agenda item 74_x000D__x0007_b")).toBe("Agenda item 74 b");
		expect(unescapeOffice("Caf_x00E9_")).toBe("Café");
		expect(unescapeOffice("plain text")).toBe("plain text");
	});
});
