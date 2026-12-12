import { describe, expect, it } from "vitest";
import { buildModels } from "../../../src/files/readers/enc/detect";
import {
	cpToLabel,
	decodeBytes,
	decodeFile,
	decodeText,
	detect,
	models,
	normalizeCharset,
	sampleForDetection,
} from "../../../src/files/readers/enc";
import { encodeLegacy, utf16 } from "../office/legacy-bytes";

const enc = new TextEncoder();

const SENTENCES: [string, string, string][] = [
	[
		"windows-1252",
		"French",
		"Le café de Hazel ouvre à l'aube. Les élèves préfèrent la crème brûlée, mais le garçon déteste les pâtes. Où est la clé du dépôt près de la forêt ? ",
	],
	[
		"koi8-r",
		"Russian",
		"Сегодня утром Хейзел пошла в библиотеку и прочитала новую книгу о звёздах. Погода была хорошая, и дети играли во дворе до вечера. ",
	],
	[
		"windows-1251",
		"Russian",
		"Вчера вечером мы гуляли по парку и разговаривали о новой работе. Потом пошёл дождь, и все побежали домой пить горячий чай. ",
	],
	[
		"iso-8859-9",
		"Turkish",
		"Bugün sabah öğrenciler kütüphaneye gitti ve yeni kitapları okudu. Şehirde hava güzeldi, çocuklar bahçede oynadılar. Işık çok parlaktı. ",
	],
	[
		"windows-1256",
		"Arabic",
		"ذهب الطلاب إلى المكتبة في الصباح وقرأوا كتبا جديدة عن النجوم والكواكب. كان الطقس جميلا في المدينة ولعب الأطفال في الحديقة. ",
	],
	[
		"shift_jis",
		"Japanese",
		"今日は朝から図書館へ行って、新しい本を読みました。天気がとても良かったので、子供たちは公園で遊んでいました。",
	],
	[
		"gbk",
		"Chinese",
		"今天早上学生们去了图书馆，读了很多关于星星和行星的新书。城市里的天气很好，孩子们在公园里玩耍。",
	],
];

describe("the decision order", () => {
	it("takes a byte-order mark first: UTF-8, UTF-16 LE and BE, UTF-32 LE and BE", () => {
		const t = "Atlas ☂ 東京";
		expect(decodeBytes(Uint8Array.of(0xef, 0xbb, 0xbf, ...enc.encode(t)))).toMatchObject({ text: t, how: "bom" });
		expect(decodeBytes(utf16(t, false, true))).toMatchObject({ text: t, encoding: "utf-16le" });
		expect(decodeBytes(utf16(t, true, true))).toMatchObject({ text: t, encoding: "utf-16be" });
		const cps = [...t].map((c) => c.codePointAt(0)!);
		const le = new Uint8Array(4 + cps.length * 4);
		const be = new Uint8Array(4 + cps.length * 4);
		le.set([0xff, 0xfe, 0, 0]);
		be.set([0, 0, 0xfe, 0xff]);
		cps.forEach((c, i) => {
			new DataView(le.buffer).setUint32(4 + i * 4, c, true);
			new DataView(be.buffer).setUint32(4 + i * 4, c, false);
		});
		expect(decodeBytes(le)).toMatchObject({ text: t, encoding: "utf-32le" });
		expect(decodeBytes(be)).toMatchObject({ text: t, encoding: "utf-32be" });
	});
	it("prefers valid UTF-8 over a declaration that says otherwise", () => {
		const r = decodeBytes(enc.encode("Moonbridge über alles"), { declared: "iso-8859-1" });
		expect(r).toMatchObject({ text: "Moonbridge über alles", how: "valid-utf8" });
	});
	it("honours a declared charset that decodes the bytes", () => {
		const bytes = encodeLegacy("Привет, Кобальт", "windows-1251");
		expect(decodeBytes(bytes, { declared: "cp1251" })).toMatchObject({ text: "Привет, Кобальт", how: "declared" });
		expect(decodeBytes(bytes, { cp: 1251 })).toMatchObject({ how: "declared" });
	});
	it("keeps declared UTF-8 when only a few bytes are damaged", () => {
		const good = enc.encode("Café Kiosk ".repeat(30));
		const bad = Uint8Array.of(...good.subarray(0, good.length - 1), 0xff);
		expect(decodeBytes(bad, { declared: "utf-8" }).how).toBe("declared-lenient");
	});
	it("recognises ISO-2022-JP by its escapes", () => {
		const bytes = Uint8Array.of(0x1b, 0x24, 0x42, 0x46, 0x7c, 0x4b, 0x5c, 0x1b, 0x28, 0x42);
		expect(decodeBytes(bytes)).toMatchObject({ text: "日本", encoding: "iso-2022-jp" });
	});
	it("reads plain ASCII as ASCII and NUL-patterned text as UTF-16", () => {
		expect(decodeBytes(enc.encode("plain words")).how).toBe("ascii");
		expect(decodeBytes(utf16("Walnut ledger notes", false, false)).encoding).toBe("utf-16le");
	});
	it("does not take UTF-16 where it cannot occur", () => {
		expect(decodeBytes(utf16("Walnut ledger notes", false, false), { allowUtf16: false }).encoding).toBe("ascii");
	});
});

describe("the detector", () => {
	for (const [label, lang, text] of SENTENCES)
		it(`finds ${lang} in ${label} without a declaration`, () => {
			const bytes = encodeLegacy(text.repeat(3), label);
			const r = decodeText(bytes);
			expect(r.text).toBe(text.repeat(3));
			expect(r.detected).toBe(true);
		});
	it("does not flag a marked or valid text as detected", () => {
		expect(decodeText(enc.encode("Amber Studio — notes")).detected).toBe(false);
		expect(decodeText(encodeLegacy("Привет, Кобальт", "koi8-r"), "koi8-r").detected).toBe(false);
	});
	it("reads a charset declared inside an HTML file", () => {
		const html = enc.encode('<html><head><meta charset="windows-1251"></head><body>');
		const body = encodeLegacy("Привет, Кобальт</body></html>", "windows-1251");
		const r = decodeText(Uint8Array.of(...html, ...body));
		expect(r).toMatchObject({ encoding: "windows-1251", detected: false });
		expect(r.text).toContain("Привет, Кобальт");
	});
	it("looks at 16 KB at most: the lines with high bytes of a big file", () => {
		const ascii = enc.encode("Atlas line of plain ascii words\n".repeat(4000));
		const tail = encodeLegacy("Сегодня утром Хейзел пошла в библиотеку.\n", "windows-1251");
		const big = new Uint8Array(ascii.length + tail.length);
		big.set(ascii);
		big.set(tail, ascii.length);
		const s = sampleForDetection(big);
		expect(s.length).toBeLessThanOrEqual(16384);
		expect([...s].some((b) => b > 127)).toBe(true);
		expect(detect(models(), s).best).toBe("windows-1251");
	});
	it("builds its models from the packed data: 46 languages in 8 scripts", () => {
		const M = models();
		const n = Object.values(M.langs).reduce((s, a) => s + a.length, 0);
		expect(n).toBe(46);
		expect(Object.keys(M.langs).sort()).toEqual(["arb", "cyr", "grk", "han", "heb", "lat", "tha"].sort());
		// the TextDecoder labels this runtime knows (all 27 in Obsidian), the 18 tables and the 5 multi-byte
		const known = [...M.dec.keys()].filter((l) => M.dec.get(l)!.kind === "sb").length - 18;
		expect(known).toBeGreaterThanOrEqual(26);
		expect(M.dec.size).toBe(known + 18 + 5);
	});
	it("leaves out a single-byte encoding the runtime's TextDecoder lacks, and still detects the others", () => {
		const knows = (l: string): boolean => l !== "iso-8859-16" && l !== "windows-1250";
		const M = buildModels(knows);
		expect(M.dec.has("iso-8859-16")).toBe(false);
		expect(M.dec.has("windows-1250")).toBe(false);
		expect(M.dec.has("windows-1252")).toBe(true);
		const fr = encodeLegacy(
			"Le café de la gare était fermé, déjà, à côté du théâtre où il a été élevé.",
			"windows-1252",
		);
		expect(detect(M, fr).best).toBe("windows-1252");
	});
	it("says binary for NUL bytes that are not UTF-16", () => {
		const b = Uint8Array.of(0x50, 0, 0, 0, 0x41, 0x99, 0, 7, 0xff, 0, 0, 0x10);
		expect(decodeFile(b)).toBeNull();
	});
});

describe("labels", () => {
	it("maps charset names and code pages to decoder labels", () => {
		expect(normalizeCharset('"KS_C_5601-1987"')).toBe("euc-kr");
		expect(normalizeCharset("x-unknown")).toBeNull();
		expect(normalizeCharset("latin1")).toBe("windows-1252");
		expect(normalizeCharset("no-such-charset")).toBeNull();
		expect(cpToLabel(932)).toBe("shift_jis");
		expect(cpToLabel(28599)).toBe("iso-8859-9");
		expect(cpToLabel(12345)).toBeNull();
	});
});
