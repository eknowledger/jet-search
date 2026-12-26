/**
 * What the window calls a file: its kind (the `kind:` filter, the Kind menu, the icon), its badge and
 * the words for where a hit is ("page 3 of 12"). Pure: everything is worked out from the extension, so
 * the main thread needs no reader to draw a row.
 */

/** The kinds `kind:` takes and the Kind menu lists, in the menu's order (notes last). */
export const FILE_KINDS = ["pdf", "word", "sheet", "slides", "ebook", "image", "text", "canvas", "mail"] as const;
export type FileKind = (typeof FILE_KINDS)[number];
export type Kind = FileKind | "note";

/** What `kind:` keeps: every file (`files`), one kind, or notes. */
export type KindWant = FileKind | "note" | "files";

const BY_EXT: Readonly<Record<string, FileKind>> = {
	pdf: "pdf",
	docx: "word",
	docm: "word",
	dotx: "word",
	dotm: "word",
	dot: "word",
	ott: "word",
	fodt: "word",
	doc: "word",
	odt: "word",
	rtf: "word",
	pages: "word",
	xlsx: "sheet",
	xlsm: "sheet",
	xltx: "sheet",
	xltm: "sheet",
	xlt: "sheet",
	ots: "sheet",
	fods: "sheet",
	xls: "sheet",
	ods: "sheet",
	numbers: "sheet",
	pptx: "slides",
	pptm: "slides",
	ppsx: "slides",
	ppsm: "slides",
	potx: "slides",
	potm: "slides",
	pps: "slides",
	pot: "slides",
	otp: "slides",
	fodp: "slides",
	ppt: "slides",
	odp: "slides",
	key: "slides",
	epub: "ebook",
	fb2: "ebook",
	mobi: "ebook",
	azw3: "ebook",
	azw: "ebook",
	prc: "ebook",
	html: "ebook",
	htm: "ebook",
	xhtml: "ebook",
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	webp: "image",
	heic: "image",
	tif: "image",
	tiff: "image",
	bmp: "image",
	canvas: "canvas",
	excalidraw: "canvas",
	excalidrawlib: "canvas",
	ipynb: "canvas",
	eml: "mail",
	mbox: "mail",
	mbx: "mail",
	msg: "mail",
};

/** The extension of a path, lower case, without the dot ("" when there is none). */
export const extOf = (path: string): string => {
	const name = path.slice(path.lastIndexOf("/") + 1);
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** The name a file row shows: the file name without its extension. */
export const fileTitle = (path: string): string => {
	const name = path.slice(path.lastIndexOf("/") + 1);
	const ext = extOf(name);
	return ext ? name.slice(0, -(ext.length + 1)) : name;
};

/** A file's kind by its extension: notes are `md`; any other file the readers take is text and code. */
export const kindOf = (path: string): Kind => {
	const ext = extOf(path);
	if (ext === "md") return "note";
	return BY_EXT[ext] ?? "text";
};

/** Whether a file of this path is kept by `kind:` (several are kept when any keeps it). */
export const kindKeeps = (want: KindWant, path: string): boolean => {
	const k = kindOf(path);
	return want === "files" ? k !== "note" : k === want;
};

/** `kind:` values as typed (a plural, a short name) to the kind they mean; null when it is not one. */
export const parseKind = (value: string): KindWant | null => {
	const v = value.trim().toLowerCase().replace(/s$/u, "");
	const alias: Record<string, KindWant> = {
		file: "files",
		pdf: "pdf",
		word: "word",
		doc: "word",
		document: "word",
		sheet: "sheet",
		spreadsheet: "sheet",
		excel: "sheet",
		slide: "slides",
		presentation: "slides",
		powerpoint: "slides",
		ebook: "ebook",
		book: "ebook",
		image: "image",
		picture: "image",
		photo: "image",
		text: "text",
		code: "text",
		canva: "canvas",
		canvas: "canvas",
		mail: "mail",
		email: "mail",
		note: "note",
	};
	return alias[v] ?? null;
};

/** `ext:` values: letters and digits, a leading dot dropped (`ext:.docx`); null when it is not one. */
export const parseExt = (value: string): string | null => {
	const v = value.trim().toLowerCase().replace(/^\./u, "");
	return /^[a-z0-9]{1,10}$/u.test(v) ? v : null;
};

/** The Kind menu's names, with the plural the counts read with. */
export const KIND_LABEL: Readonly<Record<Kind, string>> = {
	pdf: "PDF",
	word: "Word",
	sheet: "Sheets",
	slides: "Slides",
	ebook: "Ebooks",
	image: "Images",
	text: "Text and code",
	canvas: "Canvas",
	mail: "Mail",
	note: "Notes",
};

/** A row of the Kind menu (and of `kind:`'s list): what picking it keeps, its name and how many it holds. */
export type KindRow = { want: KindWant; label: string; count: number };

/** The Kind menu's rows for these files and this many notes: every file, then each kind, then notes. */
export const kindRows = (paths: Iterable<string>, notes: number): KindRow[] => {
	const n = new Map<Kind, number>();
	let files = 0;
	for (const p of paths) {
		const k = kindOf(p);
		if (k === "note") continue;
		files++;
		n.set(k, (n.get(k) ?? 0) + 1);
	}
	return [
		{ want: "files", label: "Files", count: files },
		...FILE_KINDS.map((k) => ({ want: k, label: KIND_LABEL[k], count: n.get(k) ?? 0 })),
		{ want: "note", label: "Notes", count: notes },
	];
};

/** A row's icon by kind (Lucide names, as Obsidian draws them). */
export const KIND_ICON: Readonly<Record<Kind, string>> = {
	pdf: "file-text",
	word: "file-text",
	sheet: "file-spreadsheet",
	slides: "presentation",
	ebook: "book-open",
	image: "image",
	text: "file-code",
	canvas: "layout-dashboard",
	mail: "mail",
	note: "file-text",
};

/** The badge beside a file's name: its extension in capitals; a picture says Image. */
export const badgeOf = (path: string): string => (kindOf(path) === "image" ? "Image" : extOf(path).toUpperCase());

/**
 * Where a hit is, in words: the reader's own label when it has one ("sheet Plan · rows 1–24", "lines
 * 10–40"), else the page of a paged file ("page 3 of 12"), the slide of a deck. Unit 0 is the name, folders
 * and title ("name only"), or with `props` the author, subject and keywords ("properties").
 */
export const unitLabel = (path: string, n: number, pages: number, label = "", props?: boolean): string => {
	if (n === 0) return props ? "properties" : "name only";
	const k = kindOf(path);
	if (k === "pdf" || /^page\b/iu.test(label)) return pages > 1 ? `page ${n} of ${pages}` : `page ${n}`;
	if (label) return label;
	if (k === "slides") return `slide ${n}`;
	if (k === "image") return "image text";
	return pages > 1 ? `part ${n} of ${pages}` : "";
};

/** What "+2 more pages" counts: slides in a deck, pages elsewhere. */
export const moreLabel = (path: string, more: number): string =>
	`+${more} more ${kindOf(path) === "slides" ? "slide" : "page"}${more === 1 ? "" : "s"}`;
