/**
 * The Office, OpenDocument, ebook, rtf, html, mail, subtitle, notebook, bibliography, csv and plain-text
 * readers. `ALL_OFFICE_READERS` are on by default; `LEGACY_READERS` (Word, Excel and PowerPoint 97 to 2003,
 * Outlook messages, Mobipocket books, Apple iWork) are built in but off by default.
 */

import type { FileReader } from "../types";
import { bibReader } from "./bib";
import { csvReader } from "./csv";
import { docxReader } from "./docx";
import { epubReader } from "./epub";
import { fb2Reader } from "./fb2";
import { htmlReader } from "./html";
import { ipynbReader } from "./ipynb";
import { docReader } from "./legacy/doc";
import { iworkReader } from "./legacy/iwork";
import { mobiReader } from "./legacy/mobi";
import { msgReader } from "./legacy/msg";
import { pptReader } from "./legacy/ppt";
import { xlsReader } from "./legacy/xls";
import { emlReader, mboxReader } from "./mail";
import { flatOdfReader, odfReader } from "./odf";
import { pptxReader } from "./pptx";
import { rtfReader } from "./rtf";
import { subsReader } from "./subs";
import { texReader, textReader } from "./text";
import { xlsxReader } from "./xlsx";
import { setEmbeddedLegacyReaders } from "./zipkind";

/**
 * Plain text and csv files are read by the text family's readers (src/files/readers/text), which the registry
 * lists first; `textReader` and `csvReader` here stay for the helpers and tests they share with the others.
 * Flat OpenDocument files (fodt, fods, fodp) go through `odfReader`, so one reader has the id "odf".
 */
export const ALL_OFFICE_READERS: readonly FileReader[] = [
	docxReader,
	xlsxReader,
	pptxReader,
	odfReader,
	epubReader,
	fb2Reader,
	rtfReader,
	htmlReader,
	texReader,
	emlReader,
	mboxReader,
	subsReader,
	ipynbReader,
	bibReader,
];

export const LEGACY_READERS: readonly FileReader[] = [
	docReader,
	xlsReader,
	pptReader,
	msgReader,
	mobiReader,
	iworkReader,
];

/**
 * Lets Word, Excel and PowerPoint files read the legacy documents embedded in them (OLE objects, .doc, .xls,
 * .ppt). Call it with true when the legacy formats are turned on, so both follow one setting; off by default.
 */
export const useLegacyForEmbedded = (on: boolean): void => {
	setEmbeddedLegacyReaders(on ? [docReader, xlsReader, pptReader] : []);
};

export {
	bibReader,
	csvReader,
	docReader,
	docxReader,
	emlReader,
	epubReader,
	fb2Reader,
	flatOdfReader,
	htmlReader,
	ipynbReader,
	iworkReader,
	mboxReader,
	mobiReader,
	msgReader,
	odfReader,
	pptReader,
	pptxReader,
	rtfReader,
	subsReader,
	texReader,
	textReader,
	xlsReader,
	xlsxReader,
};
