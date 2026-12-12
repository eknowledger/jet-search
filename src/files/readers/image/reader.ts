import { imageSize } from "../../ocr/headers";
import { isTiff, tiffPages } from "../../ocr/tiff-pages";
import { IMAGE_EXTENSIONS } from "../exts";
import { type FileReader, ReadError } from "../types";

/**
 * Pictures (screenshots, photos, scans saved as images): no text of their own. The reader only checks that the
 * bytes are a picture of a format OCR decodes and gives the file one unit for OCR to fill ("image", unit 1). The
 * file's name is searchable from the start; its text once OCR has read it. A TIFF (a scan, a fax) gives one
 * unit per page. Pure.
 */
export const imageReader: FileReader = {
	id: "image",
	version: 2,
	exts: [...IMAGE_EXTENSIONS],
	read(bytes) {
		if (isTiff(bytes)) {
			const pages = tiffPages(bytes);
			if (!pages) throw new ReadError("unsupported", "a TIFF file whose pages do not parse");
			const ocrPages = pages.map((_, i) => i + 1);
			return { kind: "image", meta: { count: pages.length }, units: [], flags: ["needs-ocr"], ocrPages };
		}
		const size = imageSize(bytes);
		if (!size) throw new ReadError("unsupported", "not a JPEG, PNG, GIF, BMP, WebP or TIFF picture");
		return { kind: "image", meta: { count: 1 }, units: [], flags: ["needs-ocr"], ocrPages: [1] };
	},
};
