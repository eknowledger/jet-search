import { describe, expect, it } from "vitest";
import { MemoryOcrCache } from "../../../src/files/ocr/cache";
import { type Decoded, type Lanes, OcrCore, type PictureImage } from "../../../src/files/ocr/core";
import { langPlan } from "../../../src/files/ocr/langs";
import { pdfPages } from "../../../src/files/ocr/pdfpage";
import { route } from "../../../src/files/ocr/route";
import { openPdfImages } from "../../../src/files/readers/pdf/images";
import { makePdf, type Obj } from "../pdf/make-pdf";

const img = (dict: string, data: Uint8Array | string): Obj => ({
	dict: `/Type /XObject /Subtype /Image ${dict}`,
	data,
});

/** Two pages: a layered scan (a colour background and a foreground whose 1-bit soft mask is the text), and a text page. */
const layered = (): Uint8Array =>
	makePdf({
		objects: {
			1: "<< /Type /Catalog /Pages 2 0 R >>",
			2: "<< /Type /Pages /Kids [3 0 R 10 0 R] /Count 2 >>",
			3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /XObject << /Bg 7 0 R /Fg 8 0 R >> >> /Contents 4 0 R >>",
			4: { dict: "", data: "q 600 0 0 800 0 0 cm /Bg Do Q q 600 0 0 800 0 0 cm /Fg Do Q" },
			7: img("/Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode", "background"),
			8: img(
				"/Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode /SMask 9 0 R",
				"ink colour",
			),
			9: img("/Width 8 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 1", Uint8Array.from([0b11000000])),
			10: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> /Contents 11 0 R >>",
			11: { dict: "", data: "BT ET" },
		},
	});

describe("OCR of scanned PDF pages in the OCR worker", () => {
	it("reads the page's text layer first, through the byte source, and keeps the file open for its next pages", async () => {
		const pdf = layered();
		let opened = 0;
		const page = pdfPages(
			() => pdf,
			(src) => {
				opened++;
				return openPdfImages(src);
			},
		);
		const a = await page({ type: "pdf", url: "app://x/scan.pdf", size: pdf.length, page: 1 }, 0);
		expect(a).toMatchObject({ type: "page", kind: "raw", bpc: 1, width: 8, height: 1 });
		expect(Array.from(new Uint8Array((a as Extract<PictureImage, { type: "page" }>).bytes))).toEqual([0b00111111]);
		await expect(page({ type: "pdf", url: "app://x/scan.pdf", size: pdf.length, page: 2 }, 0)).rejects.toThrow(
			/no image/,
		);
		expect(opened).toBe(1);
		await page({ type: "pdf", url: "app://x/other.pdf", size: pdf.length, page: 1 }, 0);
		expect(opened).toBe(2);
	});

	it("the core reads a PDF page asked for by number, caches it by its image, and fails a page without one", async () => {
		const pdf = layered();
		const seen: number[] = [];
		const lanes: Lanes = {
			tesseract: async (d) => {
				seen.push(d.width);
				return { text: "page words", conf: 0.9, engine: "tesseract:eng" };
			},
			gate: async () => true,
			ppocr: async () => ({ text: "", conf: 0, engine: "ppocr:v6" }),
			has: () => true,
		};
		const decoded = (w: number): Decoded => ({
			width: w,
			height: 1,
			rgb: () => new Uint8Array(w * 3),
			rgba: () => ({ data: new Uint8ClampedArray(w * 4), width: w, height: 1 }),
			scaled: async (x, y) => new Uint8Array(x * y * 3),
			close: () => undefined,
		});
		const cache = new MemoryOcrCache();
		const core = new OcrCore(
			lanes,
			async (i) => decoded(i.type === "page" ? i.width : 1),
			cache,
			() => performance.now(),
			pdfPages(() => pdf),
		);
		const job = (page: number) => ({
			id: page,
			source: "pdf-page" as const,
			image: { type: "pdf" as const, url: "app://x/scan.pdf", size: pdf.length, page },
			route: route("pdf-page", langPlan(["en"])),
			timeMs: 10_000,
		});
		expect(await core.run(job(1))).toMatchObject({ ok: true, text: "page words", cached: false });
		expect(await core.run(job(1))).toMatchObject({ ok: true, text: "page words", cached: true });
		expect(seen).toEqual([8]);
		expect(await core.run(job(2))).toMatchObject({ ok: false, reason: "bad-image" });
		// Without a PDF reader the worker says so.
		const bare = new OcrCore(lanes, async () => decoded(1), null);
		expect(await bare.run(job(1))).toMatchObject({ ok: false, reason: "bad-image" });
	});
});
