/**
 * Page images for OCR: the public entry. `openPdfImages` keeps one parsed document for many pages; `pageImages` is the
 * one-page form. Pure: bytes or a ranged source in, images out.
 */
import { decodeCCITT } from "./ccitt";
import { PdfDoc } from "./doc";
import { decodeJBIG2 } from "./jbig2";
import type { PdfDict } from "./lexer";
import { scanImages, type BilevelDecoders, type ScanImage, type ScanImageOptions } from "./scan-images";
import type { ByteSource } from "./source";

export type { ScanImage, ScanImageOptions } from "./scan-images";
export { decodeJpxImage, jpxSize, openJpegDecoder, type JpxDecoder, type OpenJpegModule } from "./jpx";

const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);

const DECODERS: BilevelDecoders = {
	ccitt: (data, p: PdfDict, limits) =>
		decodeCCITT(
			data,
			{
				K: num(p.K),
				Columns: num(p.Columns),
				Rows: num(p.Rows),
				BlackIs1: bool(p.BlackIs1),
				EncodedByteAlign: bool(p.EncodedByteAlign),
				EndOfLine: bool(p.EndOfLine),
				EndOfBlock: bool(p.EndOfBlock),
			},
			limits,
		),
	jbig2: (data, globals, limits) => decodeJBIG2(data, globals, limits),
};

export type PdfImages = {
	pageCount: number;
	/** The images that cover most of page `pageNo` (1-based), decoded for OCR; empty when the page is not a scan. */
	pageImages(pageNo: number, opts?: ScanImageOptions): ScanImage[];
};

/** Opens a PDF once for reading the images of several pages (image data is read only for the pages asked for). */
export const openPdfImages = (src: Uint8Array | ByteSource, opts: { deadline?: number } = {}): PdfImages => {
	const doc = new PdfDoc(src, { deadline: opts.deadline ?? 0 });
	if (doc.enc && !doc.enc.ok) return { pageCount: 0, pageImages: () => [] };
	return {
		pageCount: doc.pageList().length,
		pageImages: (pageNo, o = {}) => scanImages(doc, pageNo, { deadline: opts.deadline, ...o }, DECODERS),
	};
};

/** The images of one page, for OCR. */
export const pageImages = (src: Uint8Array | ByteSource, pageNo: number, opts: ScanImageOptions = {}): ScanImage[] =>
	openPdfImages(src, { deadline: opts.deadline }).pageImages(pageNo, opts);
