import { describe, expect, it } from "vitest";
import { rangeSource } from "../../../src/files/pool/source";
import { extractPages } from "../../../src/files/readers/pdf/extract";
import { pdfReader, readPdf } from "../../../src/files/readers/pdf/reader";
import type { ByteSource } from "../../../src/files/readers/pdf/source";
import { DEFAULT_LIMITS, type FileReadResult, type ReadContext } from "../../../src/files/readers/types";
import { lines, makePdf, type Obj, textPdf } from "./make-pdf";

/** A ranged source over bytes that copies every read (as a file would) and counts what it read. */
const counting = (b: Uint8Array): ByteSource & { read_: number } => {
	const s = {
		size: b.length,
		read_: 0,
		read: (o: number, n: number): Uint8Array => {
			const out = b.slice(o, Math.min(b.length, o + n));
			s.read_ += out.length;
			return out;
		},
	};
	return s;
};

const samples = (): Record<string, Uint8Array> => ({
	plain: textPdf([lines("alpha beta", "gamma"), lines("second page")]),
	noXref: textPdf([lines("rebuilt from objects")], { xref: false }),
	aes: textPdf([lines("locked text")], { security: { kind: "aes-128" } }),
	aes256: textPdf([lines("newer lock")], { security: { kind: "aes-256" } }),
	flate: makePdf({
		objects: {
			1: "<< /Type /Catalog /Pages 2 0 R >>",
			2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
			3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
			4: {
				dict: "",
				data: lines(...Array.from({ length: 300 }, (_, i) => `line ${i} of compressed text`)),
				flate: true,
			},
			6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
		},
	}),
	// a stream whose /Length is wrong: its end is found by searching for endstream
	badLength: makePdf({
		objects: {
			1: "<< /Type /Catalog /Pages 2 0 R >>",
			2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
			3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
			4: "<< /Length 99999 >>\nstream\nBT /F1 12 Tf 72 700 Td (found by searching) Tj ET\nendstream",
			6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
		},
	}),
});

const ctx = (): ReadContext => ({ limits: DEFAULT_LIMITS, deadline: performance.now() + 10_000, ext: "pdf" });

/** Pages of text, each followed by a picture of `image` bytes that the text never needs (a scanned book's layout). */
const illustrated = (pages: number, image: number): Uint8Array => {
	const kids = Array.from({ length: pages }, (_, i) => `${10 + 3 * i} 0 R`).join(" ");
	const objects: Record<number, Obj> = {
		1: "<< /Type /Catalog /Pages 2 0 R >>",
		2: `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`,
		6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
	};
	const picture = new Uint8Array(image).map((_, i) => (i * 131) & 255);
	for (let i = 0; i < pages; i++) {
		// Words of its own on every page (a line repeated with only its number changing is a running header).
		const own = `${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`;
		objects[10 + 3 * i] =
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> /XObject << /Im1 ${12 + 3 * i} 0 R >> >> /Contents ${11 + 3 * i} 0 R >>`;
		objects[11 + 3 * i] = {
			dict: "",
			data: `q 300 0 0 200 150 50 cm /Im1 Do Q ${lines(`walnut atlas ${own}`, `field notes ${own}`)}`,
		};
		objects[12 + 3 * i] = {
			dict: "/Type /XObject /Subtype /Image /Width 500 /Height 400 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode",
			data: picture,
		};
	}
	return makePdf({ objects });
};

describe("pdf reader: reading by ranges", () => {
	it("reads from a byte source, so the pool never holds a large file whole, with the same result", () => {
		expect(pdfReader.readSource).toBeTypeOf("function");
		for (const [name, bytes] of Object.entries({ ...samples(), illustrated: illustrated(6, 50_000) })) {
			const mem = pdfReader.read(bytes, ctx()) as FileReadResult;
			const ranged = pdfReader.readSource?.(counting(bytes), ctx()) as FileReadResult;
			expect(ranged, name).toEqual(mem);
		}
	});

	it("fetches less of a file of pages and pictures than the file holds", () => {
		const bytes = illustrated(40, 240_000);
		let fetched = 0;
		const src = rangeSource(
			(_url, off, len) => {
				const b = bytes.slice(off, Math.min(bytes.length, off + len));
				fetched += b.length;
				return b;
			},
			"u",
			bytes.length,
		);
		const r = readPdf(src, ctx());
		expect(r.units).toHaveLength(40);
		expect(fetched).toBeLessThan(bytes.length * 0.75);
	});

	it("gives the same pages as reading from memory, with tiny windows and scan chunks", () => {
		for (const [name, bytes] of Object.entries(samples())) {
			const mem = extractPages(bytes).pages.map((p) => p.text);
			for (const [w, c] of [
				[64, 256],
				[1000, 300],
				[1 << 18, 1 << 22],
			] as const) {
				const ranged = extractPages(counting(bytes), { rangeWindow: w, rangeChunk: c }).pages.map(
					(p) => p.text,
				);
				expect(ranged, `${name} window ${w} chunk ${c}`).toEqual(mem);
			}
			expect(mem.join("").length, name).toBeGreaterThan(0);
		}
	});

	it("does not read the images of a scan", () => {
		const image = new Uint8Array(3 << 20).map((_, i) => (i * 31) & 255);
		const bytes = makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> /XObject << /Im1 7 0 R >> >> /Contents 4 0 R >>",
				4: { dict: "", data: `q 612 0 0 792 0 0 cm /Im1 Do Q ${lines("text layer of the scan")}` },
				6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
				7: {
					dict: "/Type /XObject /Subtype /Image /Width 1000 /Height 1000 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode",
					data: image,
				},
			},
		});
		const src = counting(bytes);
		const r = readPdf(src, { limits: DEFAULT_LIMITS, deadline: performance.now() + 10_000, ext: "pdf" });
		expect(r.units[0]!.text).toBe("text layer of the scan");
		expect(src.read_).toBeLessThan(bytes.length / 4);
	});
});
