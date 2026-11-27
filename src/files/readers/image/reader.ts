import { imageSize } from "../../ocr/headers";
import { IMAGE_EXTENSIONS } from "../exts";
import { type FileReader, ReadError } from "../types";

/**
 * Pictures (screenshots, photos, scans saved as images): no text of their own. The reader only checks that the
 * bytes are a picture of a format OCR decodes and gives the file one unit for OCR to fill ("image", unit 1). The
 * file's name is searchable from the start; its text once OCR has read it. Pure.
 */
export const imageReader: FileReader = {
	id: "image",
	version: 1,
	exts: [...IMAGE_EXTENSIONS],
	read(bytes) {
		const size = imageSize(bytes);
		if (!size) throw new ReadError("unsupported", "not a JPEG, PNG, GIF, BMP or WebP picture");
		return { kind: "image", meta: { count: 1 }, units: [], flags: ["needs-ocr"], ocrPages: [1] };
	},
};
