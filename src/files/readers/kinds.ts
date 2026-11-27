/**
 * The stable code of each reader's kind, as the index stores it. Its own module so the doc worker can name
 * kinds without loading any reader. Pure.
 */

/**
 * Kind codes as the index stores them (a byte per file). Never renumbered: a code is in every saved
 * index. New readers take a new number; an id not listed here is "other" (0).
 */
export const KIND_CODES: Readonly<Record<string, number>> = {
	other: 0,
	text: 1,
	code: 2,
	csv: 3,
	json: 4,
	canvas: 5,
	excalidraw: 6,
	pdf: 10,
	docx: 11,
	xlsx: 12,
	pptx: 13,
	odf: 14,
	epub: 15,
	fb2: 16,
	rtf: 17,
	html: 18,
	eml: 19,
	mbox: 20,
	subtitles: 21,
	ipynb: 22,
	bib: 23,
	tex: 24,
	doc: 30,
	xls: 31,
	ppt: 32,
	msg: 33,
	mobi: 34,
	iwork: 35,
	image: 40,
};

export const kindCode = (id: string): number => KIND_CODES[id] ?? 0;
export const kindName = (code: number): string =>
	Object.entries(KIND_CODES).find(([, c]) => c === code)?.[0] ?? "other";
