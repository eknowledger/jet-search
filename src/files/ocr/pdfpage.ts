import { openPdfImages, type PdfImages, type ScanImage } from "../readers/pdf/images";
import type { ByteSource } from "../readers/types";
import { fromScanImage } from "./pageimage";
import type { PdfPageImage } from "./core";

/**
 * Scanned PDF pages in the OCR worker: the file is opened through a byte source (ranged reads, so a large scan
 * is never held whole) and kept open for its next pages (pages of one file come one after another); the page
 * image is the first layer the PDF reader hands out, which ranks 1-bit text layers first, then gray, then colour.
 */

export type PdfPageSource = (url: string, size: number) => ByteSource | Uint8Array;

/** The page image of one PDF page, for OCR; throws when the page has no image that can be read. */
export const pdfPages = (
	source: PdfPageSource,
	open: (src: ByteSource | Uint8Array) => PdfImages = (src) => openPdfImages(src),
): PdfPageImage => {
	let last: { key: string; doc: PdfImages } | null = null;
	return async (img, deadline) => {
		const key = `${img.size}\u0000${img.url}`;
		if (last?.key !== key) {
			last = null;
			last = { key, doc: open(source(img.url, img.size)) };
		}
		const layers: ScanImage[] = last.doc.pageImages(img.page, { deadline });
		const first = layers.find((l) => l.kind !== "none");
		const page = first ? fromScanImage(first) : null;
		if (!page) {
			const why = layers[0]?.reason;
			throw new Error(why ? `the page's image was not handed out (${why})` : "the page has no image to read");
		}
		return page;
	};
};
