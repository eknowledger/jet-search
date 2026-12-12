import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { makeBudget } from "../../../src/files/readers/common/budget";
import { decodeWords, emlReader, extractEml, mboxReader } from "../../../src/files/readers/office/mail";
import { ReadError } from "../../../src/files/readers/types";
import { allText, ctx, read, utf8 } from "./helpers";
import { encodeLegacy } from "./legacy-bytes";

const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64");
const qpBytes = (u: Uint8Array): string =>
	[...u]
		.map((b) =>
			b > 127 || b === 61 ? "=" + b.toString(16).toUpperCase().padStart(2, "0") : String.fromCharCode(b),
		)
		.join("");
const latin = (s: string): Uint8Array => Uint8Array.from([...s].map((c) => c.charCodeAt(0) & 255));

describe("mail headers", () => {
	it("decodes B and Q words, joins adjacent words of one charset, Q underscores", () => {
		const euro = Buffer.from("€", "utf8");
		const w1 = "=?UTF-8?B?" + euro.subarray(0, 2).toString("base64") + "?=";
		const w2 = "=?UTF-8?B?" + euro.subarray(2).toString("base64") + "?=";
		expect(decodeWords(`${w1} ${w2} 5`)).toBe("€ 5");
		expect(decodeWords("=?iso-8859-1?Q?Caf=E9_Hazel?= and Atlas")).toBe("Café Hazel and Atlas");
		expect(decodeWords("=?utf-8?b?" + b64("Moonbridge ✓") + "?=")).toBe("Moonbridge ✓");
	});
});

describe("eml", () => {
	it("reads a leading mbox line, a quoted-printable windows-1251 body and an RFC 2231 attachment name", async () => {
		const ru = qpBytes(encodeLegacy("Привет из Лунного моста, это Хейзел.", "windows-1251"));
		const name = encodeURIComponent("отчёт.pdf");
		const msg = [
			"From hazel@example.org Mon Jan  1 00:00:00 2024",
			"Subject: =?UTF-8?B?" + b64("Отчёт Atlas") + "?=",
			"From: Hazel <hazel@example.org>",
			"To: Atlas <atlas@example.org>",
			"Date: Mon, 1 Jan 2024 10:00:00 +0000",
			'Content-Type: multipart/mixed; boundary="XX"',
			"",
			"--XX",
			"Content-Type: text/plain; charset=windows-1251",
			"Content-Transfer-Encoding: quoted-printable",
			"",
			ru,
			"--XX",
			"Content-Type: application/pdf",
			`Content-Disposition: attachment; filename*=UTF-8''${name}`,
			"Content-Transfer-Encoding: base64",
			"",
			b64("SECRET PDF CONTENT"),
			"--XX--",
			"",
		].join("\r\n");
		const r = await read(emlReader, latin(msg), "eml");
		const t = allText(r);
		expect(t).toContain("Привет из Лунного моста");
		expect(t).toContain("отчёт.pdf");
		expect(t).not.toContain("SECRET");
		expect(r.units[0]).toMatchObject({ n: 0, label: "properties", text: "Отчёт Atlas" });
		expect(r.units[1]!.label).toBe("message");
		expect(r.meta).toMatchObject({
			title: "Отчёт Atlas",
			author: "Hazel <hazel@example.org>",
			created: "2024-01-01T10:00:00.000Z",
		});
	});
	it("decodes a Latin RFC 2231 name and a koi8-r subject (as the earlier reader did)", () => {
		const m =
			'Subject: =?koi8-r?B?8NLJ18XU?=\r\nContent-Type: multipart/mixed; boundary="b1"\r\n\r\n--b1\r\nContent-Type: application/pdf\r\n' +
			"Content-Disposition: attachment; filename*=utf-8''r%C3%A9sum%C3%A9.pdf\r\n\r\nxx\r\n--b1--\r\n";
		const t = extractEml(utf8(m)).text;
		expect(t).toContain("Привет");
		expect(t).toContain("résumé.pdf");
	});
	it("multipart/alternative keeps HTML only when it adds words; base64 UTF-8 body", () => {
		const alt = (html: string): string =>
			[
				'Content-Type: multipart/alternative; boundary="b"',
				"",
				"--b",
				"Content-Type: text/plain; charset=utf-8",
				"Content-Transfer-Encoding: base64",
				"",
				b64("Kiosk opens at nine in Walnut square today"),
				"--b",
				"Content-Type: text/html",
				"",
				html,
				"--b--",
			].join("\n");
		expect(extractEml(utf8(alt("<p>Kiosk opens at nine in Walnut square today</p>"))).text).toBe(
			"Kiosk opens at nine in Walnut square today",
		);
		const more = extractEml(
			utf8(alt("<p>Completely different Nebula words appear in this richer rendering here</p>")),
		).text;
		expect(more).toContain("Nebula");
		expect(more).toContain("Walnut");
	});
	it("decodes an ISO-2022-JP body (7-bit with escapes)", () => {
		const jp = Uint8Array.from([
			0x1b, 0x24, 0x42, 0x24, 0x33, 0x24, 0x73, 0x24, 0x4b, 0x24, 0x41, 0x24, 0x4f, 0x1b, 0x28, 0x42,
		]);
		const head = utf8("Subject: Cobalt\nContent-Type: text/plain\n\n");
		const all = new Uint8Array(head.length + jp.length);
		all.set(head);
		all.set(jp, head.length);
		expect(extractEml(all).text).toContain("こんにちは");
	});
	it("stops deep nesting and huge part counts with a typed error, quickly", async () => {
		let deep = "Subject: x\nContent-Type: text/plain\n\nAtlas";
		for (let i = 0; i < 100; i++) deep = `Content-Type: message/rfc822\n\n${deep}`;
		await expect((async () => emlReader.read(utf8(deep), ctx("eml")))()).rejects.toMatchObject({ code: "limit" });
		const parts = ['Content-Type: multipart/mixed; boundary="p"', ""];
		for (let i = 0; i < 30000; i++) parts.push("--p", "", "x");
		parts.push("--p--");
		const t0 = performance.now();
		expect(() => extractEml(utf8(parts.join("\n")), makeBudget({ maxEntries: 1000 }))).toThrow("too many entries");
		expect(performance.now() - t0).toBeLessThan(budget(2000));
	});
	it("a deadline already passed gives a timeout", async () => {
		await expect(
			(async () =>
				emlReader.read(utf8("Subject: a\n\nb"), ctx("eml", {}, { deadline: performance.now() - 1 })))(),
		).rejects.toMatchObject({ code: "timeout" });
	});
	it("garbage still gives text or a ReadError, never another error", async () => {
		const junk = Uint8Array.from({ length: 4096 }, (_, i) => (i * 131 + 7) & 255);
		try {
			const r = await read(emlReader, junk, "eml");
			expect(Array.isArray(r.units)).toBe(true);
		} catch (e) {
			expect(e).toBeInstanceOf(ReadError);
		}
	});
});

describe("mbox", () => {
	it("one unit per message, >From unescaped, labelled by subject", async () => {
		const box = [
			"From a@example.org Mon Jan  1 00:00:00 2024",
			"Subject: Hazel notes",
			"",
			">From the harbour we saw Atlas.",
			"",
			"From b@example.org Tue Jan  2 00:00:00 2024",
			"Subject: =?utf-8?q?Nebula_=E2=9C=93?=",
			"",
			"Second body Walnut.",
			"",
		].join("\n");
		const r = await read(mboxReader, utf8(box), "mbox");
		expect(r.units.map((u) => u.label)).toEqual(["message 1: Hazel notes", "message 2: Nebula ✓"]);
		expect(r.units[0]!.text).toContain("From the harbour we saw Atlas.");
		expect(r.units[0]!.text).not.toContain(">From");
		expect(r.meta.count).toBe(2);
	});
	it("truncates at the output cap", async () => {
		const box = Array.from(
			{ length: 50 },
			(_, i) => `From x Mon Jan  1 00:00:00 2024\nSubject: m${i}\n\n${"Kiosk ".repeat(50)}\n`,
		).join("");
		const r = await read(mboxReader, utf8(box), "mbox", { maxOutputChars: 2000 });
		expect(r.flags).toContain("truncated");
	});
});
