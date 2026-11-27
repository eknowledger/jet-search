/**
 * Which OCR models a vault needs, from its languages. A language picks a script; the script picks the
 * models: a Tesseract language file for scanned PDF pages, a PP-OCR recogniser for images. The vault's
 * languages come from what Jet knows of it, else from the user's pick; the default is English.
 */

export type Script =
	| "latin"
	| "cyrillic"
	| "greek"
	| "arabic"
	| "hebrew"
	| "devanagari"
	| "bengali"
	| "tamil"
	| "malayalam"
	| "thai"
	| "syriac"
	| "chinese"
	| "japanese"
	| "korean";

/** PP-OCR recognisers: the v6-small one (Latin, Chinese, Japanese) or a v5-mobile one per script. */
export type RecModel = "v6" | "arabic" | "devanagari" | "cyrillic" | "greek" | "tamil" | "thai" | "korean";

type Lang = { script: Script; /** tessdata_fast file name; none: no Tesseract model in the packs. */ tess?: string };

/** BCP 47 primary subtags Jet knows. Portuguese and the other Latin languages without a file read with English. */
const LANGS: Readonly<Record<string, Lang>> = {
	en: { script: "latin", tess: "eng" },
	fr: { script: "latin", tess: "fra" },
	de: { script: "latin", tess: "deu" },
	es: { script: "latin", tess: "spa" },
	it: { script: "latin", tess: "ita" },
	nl: { script: "latin", tess: "nld" },
	ca: { script: "latin", tess: "cat" },
	cs: { script: "latin", tess: "ces" },
	da: { script: "latin", tess: "dan" },
	et: { script: "latin", tess: "est" },
	id: { script: "latin", tess: "ind" },
	ms: { script: "latin", tess: "msa" },
	no: { script: "latin", tess: "nor" },
	nb: { script: "latin", tess: "nor" },
	sv: { script: "latin", tess: "swe" },
	vi: { script: "latin", tess: "vie" },
	la: { script: "latin", tess: "lat" },
	pt: { script: "latin", tess: "eng" },
	ar: { script: "arabic", tess: "ara" },
	fa: { script: "arabic", tess: "fas" },
	ur: { script: "arabic", tess: "urd" },
	he: { script: "hebrew", tess: "heb" },
	el: { script: "greek", tess: "ell" },
	ru: { script: "cyrillic", tess: "rus" },
	uk: { script: "cyrillic", tess: "ukr" },
	hi: { script: "devanagari", tess: "hin" },
	mr: { script: "devanagari", tess: "mar" },
	bn: { script: "bengali", tess: "ben" },
	ta: { script: "tamil", tess: "tam" },
	ml: { script: "malayalam", tess: "mal" },
	th: { script: "thai", tess: "tha" },
	syr: { script: "syriac", tess: "syr" },
	zh: { script: "chinese" },
	ja: { script: "japanese" },
	ko: { script: "korean" },
};

/** The PP-OCR recogniser for a script; none for Hebrew, Bengali, Malayalam and Syriac (no model exists). */
const REC: Readonly<Partial<Record<Script, RecModel>>> = {
	latin: "v6",
	chinese: "v6",
	japanese: "v6",
	arabic: "arabic",
	devanagari: "devanagari",
	cyrillic: "cyrillic",
	greek: "greek",
	tamil: "tamil",
	thai: "thai",
	korean: "korean",
};

/** Scripts whose scanned pages go to PP-OCR: Tesseract reads Chinese and Korean at 0 and Japanese far below PP-OCR. */
export const CJK: ReadonlySet<Script> = new Set<Script>(["chinese", "japanese", "korean"]);

export type LangPlan = {
	/** The languages, known ones only, most important first. */
	langs: string[];
	/** Their scripts, in the same order, each once. */
	scripts: Script[];
	/** Tesseract language files for scanned pages, most important first ("eng" when nothing else). */
	tess: string[];
	/** PP-OCR recognisers for images, most important first. */
	rec: RecModel[];
};

export const DEFAULT_LANGS: readonly string[] = ["en"];

const primary = (tag: string): string => tag.trim().toLowerCase().split(/[-_]/)[0] ?? "";

/** The models for a list of BCP 47 tags. Unknown tags are dropped; none known: English. */
export const langPlan = (tags: readonly string[] = DEFAULT_LANGS): LangPlan => {
	const langs: string[] = [];
	for (const t of tags) {
		const p = primary(t);
		if (LANGS[p] && !langs.includes(p)) langs.push(p);
	}
	if (!langs.length) langs.push("en");
	const scripts: Script[] = [];
	const tess: string[] = [];
	const rec: RecModel[] = [];
	for (const l of langs) {
		const info = LANGS[l]!;
		if (!scripts.includes(info.script)) scripts.push(info.script);
		if (info.tess && !tess.includes(info.tess)) tess.push(info.tess);
		const r = REC[info.script];
		if (r && !rec.includes(r)) rec.push(r);
	}
	if (!tess.length) tess.push("eng");
	return { langs, scripts, tess, rec };
};

/** Whether Jet knows a language tag. */
export const knownLang = (tag: string): boolean => !!LANGS[primary(tag)];

/** The language tags Jet knows, in its own order (Latin first). */
export const LANG_TAGS: readonly string[] = Object.keys(LANGS);

/** A known language's script and Tesseract file (none for Chinese, Japanese and Korean). */
export const langInfo = (tag: string): { script: Script; tess?: string; rec?: RecModel } | null => {
	const l = LANGS[primary(tag)];
	return l ? { ...l, ...(REC[l.script] ? { rec: REC[l.script] } : {}) } : null;
};
