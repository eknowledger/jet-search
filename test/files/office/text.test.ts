import { describe, expect, it } from "vitest";
import { texReader, textReader, slicesWithOffsets, groupItems } from "../../../src/files/readers/office/text";
import { ReadError } from "../../../src/files/readers/types";
import { allText, ctx, read, utf8 } from "./helpers";
import { encodeLegacy, utf16, utf32le } from "./legacy-bytes";

const SAMPLES: Record<string, { label: string; text: string }> = {
	french: {
		label: "windows-1252",
		text: "Le café de Hazel ouvre à l'aube. Les élèves préfèrent la crème brûlée, mais le garçon déteste les pâtes. Où est la clé du dépôt près de la forêt ? ",
	},
	russian: {
		label: "koi8-r",
		text: "Сегодня утром Хейзел пошла в библиотеку и прочитала новую книгу о звёздах. Погода была хорошая, и дети играли во дворе до вечера. ",
	},
	turkish: {
		label: "iso-8859-9",
		text: "Bugün sabah öğrenciler kütüphaneye gitti ve yeni kitapları okudu. Şehirde hava güzeldi, çocuklar bahçede oynadılar. Işık çok parlaktı. ",
	},
	arabic: {
		label: "windows-1256",
		text: "ذهب الطلاب إلى المكتبة في الصباح وقرأوا كتبا جديدة عن النجوم والكواكب. كان الطقس جميلا في المدينة ولعب الأطفال في الحديقة. ",
	},
	japanese: {
		label: "shift_jis",
		text: "今日は朝から図書館へ行って、新しい本を読みました。天気がとても良かったので、子供たちは公園で遊んでいました。",
	},
	chinese: {
		label: "gbk",
		text: "今天早上学生们去了图书馆，读了很多关于星星和行星的新书。城市里的天气很好，孩子们在公园里玩耍。",
	},
};

describe("text reader: encodings", () => {
	for (const [name, { label, text }] of Object.entries(SAMPLES)) {
		it(`reads undeclared ${name} (${label}) and flags the guess`, async () => {
			const r = await read(textReader, encodeLegacy(text.repeat(4), label), "txt");
			expect(allText(r)).toBe(text.repeat(4));
			expect(r.flags).toContain("encoding-detected");
		});
	}
	it("reads UTF-16 LE and BE with a byte-order mark, and UTF-32", async () => {
		const t = "Moonbridge Atlas: Привет, 世界";
		for (const b of [utf16(t, false), utf16(t, true), utf32le(t)]) {
			const r = await read(textReader, b, "txt");
			expect(allText(r)).toBe(t);
			expect(r.flags).not.toContain("encoding-detected");
		}
	});
	it("does not flag UTF-8 or ASCII", async () => {
		const r = await read(textReader, utf8("Cobalt ledger, déjà vu"), "txt");
		expect(allText(r)).toBe("Cobalt ledger, déjà vu");
		expect(r.flags).toEqual([]);
		expect(r.kind).toBe("text");
	});
	it("rejects binary bytes with a ReadError", async () => {
		const bin = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);
		await expect((async () => textReader.read(bin, ctx("txt")))()).rejects.toBeInstanceOf(ReadError);
	});
});

describe("text reader: units", () => {
	const lines = Array.from({ length: 600 }, (_, i) => `Line ${i + 1}: the Walnut kiosk ledger keeps a note.`);
	const text = lines.join("\n");
	it("slices long text with line-number labels and keeps every character", async () => {
		const r = await read(texReader, utf8(text), "tex");
		expect(r.kind).toBe("tex");
		expect(r.units.length).toBeGreaterThan(5);
		expect(r.units[0]!.label).toMatch(/^lines 1-\d+$/);
		expect(r.units.map((u) => u.text).join("\n")).toBe(text);
		for (const u of r.units) {
			const [, a] = /^lines (\d+)-/.exec(u.label)!;
			expect(u.text.startsWith(`Line ${a}:`)).toBe(true);
		}
	});
	it("labels a short text 'text'", async () => {
		const r = await read(textReader, utf8("Nebula"), "txt");
		expect(r.units).toEqual([{ n: 1, label: "text", text: "Nebula" }]);
	});
	it("truncates at the output cap", async () => {
		const r = await read(textReader, utf8(text), "txt", { maxOutputChars: 500 });
		expect(r.flags).toContain("truncated");
		expect(allText(r).length).toBeLessThanOrEqual(500);
	});
	it("gives a timeout when the deadline has passed", async () => {
		await expect(
			(async () => textReader.read(utf8(text), ctx("txt", {}, { deadline: performance.now() - 1 })))(),
		).rejects.toMatchObject({ code: "timeout" });
	});
	it("finds slice offsets and groups items", () => {
		const parts = slicesWithOffsets(text, 400);
		for (const p of parts) expect(text.startsWith(p.text, p.start)).toBe(true);
		expect(groupItems([{ text: "a".repeat(10) }, { text: "b".repeat(10) }, { text: "c".repeat(30) }], 25)).toEqual([
			[0, 1],
			[2, 2],
		]);
	});
});
