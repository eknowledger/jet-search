/**
 * What reading text needs from fonts: the CID tables of Chinese, Japanese and Korean fonts, glyph names,
 * standard encodings and widths, and the font file parsers. Kept apart from the document (doc.ts) so code that
 * only takes images out of pages (the OCR worker) carries none of these tables; the text reader (extract.ts)
 * hands them to the document.
 */
import { cidTable } from "./cid";
import { parseCMap, parseEncCMap } from "./cmap";
import { aglLookup, baseEnc, LEGACY_FONT_RE, legacyLabel, stdWidthsFor } from "./encodings";
import { isSfnt, parseCFF, parseTrueTypeGidToUni, parseType1Encoding, unwrapCFF } from "./fontfile";

export const PDF_FONTS = {
	cidTable,
	parseCMap,
	parseEncCMap,
	aglLookup,
	baseEnc,
	LEGACY_FONT_RE,
	legacyLabel,
	stdWidthsFor,
	isSfnt,
	parseCFF,
	parseTrueTypeGidToUni,
	parseType1Encoding,
	unwrapCFF,
};

export type PdfFonts = typeof PDF_FONTS;
