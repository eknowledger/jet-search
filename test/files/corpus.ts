import { createHash } from "node:crypto";
import type { Query } from "../../src/engine/query";
import { parseQuery } from "../../src/engine/query";
import { docInput } from "../../src/files/engine/input";
import { type DocFileInput, UnitKind } from "../../src/files/engine/segment";

/**
 * Generated files in many scripts, and searches over them of every kind the engine answers, for tests that
 * pin what searches find. Invented words only. Thai is given as the terms the segmenter would cut (the
 * segmenter's dictionary changes with the runtime); every other script goes through the analyzer.
 */

/** A seeded random generator (mulberry32), so a corpus is the same on every run. */
export const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type Rand = () => number;
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
/** Mostly the first items: a few words are common, most are rare. */
const skewed = <T>(r: Rand, xs: readonly T[]): T => xs[Math.min(xs.length - 1, Math.floor(xs.length * r() ** 3))] as T;

const fromSyllables = (r: Rand, syl: readonly string[], min: number, max: number): string => {
	let w = "";
	const n = min + Math.floor(r() * (max - min + 1));
	for (let i = 0; i < n; i++) w += pick(r, syl);
	return w;
};
const distinct = (n: number, make: () => string): string[] => {
	const out = new Set<string>();
	for (let tries = 0; out.size < n && tries < n * 50; tries++) out.add(make());
	return [...out];
};

const LATIN = [
	"ka",
	"lo",
	"mi",
	"ren",
	"tu",
	"sa",
	"vel",
	"no",
	"dri",
	"pa",
	"zo",
	"quin",
	"ber",
	"ta",
	"lu",
	"ex",
	"or",
];
const ACCENTED = ["é", "è", "ü", "ö", "ä", "ñ", "ç", "å"];
const ARABIC = ["كت", "ب", "مد", "رس", "سل", "عل", "م", "حر", "قل", "نو", "ر", "ف", "ج", "ه"];
const AR_PREFIXES = ["", "", "", "ال", "وال", "بال", "لل", "و", "فال"];
const CYRILLIC = ["ка", "ло", "ми", "рен", "ту", "са", "вел", "но", "дри"];
const GREEK = ["κα", "λο", "μι", "ρε", "τυ", "σα", "βε", "νο"];
const HEBREW = ["של", "ום", "בר", "כה", "מי", "דל", "את"];
const HAN = [
	..."的一是不了人我在有他这中大来上国个到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事",
];
/** Chinese characters above U+FFFF (CJK extension B): each two code units. */
const HAN_B = ["\u{20000}", "\u{20001}", "\u{20002}", "\u{20003}", "\u{2000b}", "\u{20021}"];
const KANA = [..."るっりたてしかなのにをがはでと"];
const KATAKANA = ["コン", "ピュ", "ータ", "テス", "ト", "サー", "バー", "デー"];
const HANGUL = [..."한국어사전학교도서관문화예술"];
const THAI = ["กร", "ุง", "เทพ", "มหา", "นคร", "ประ", "เทศ", "ไทย", "ภาพ", "สุข", "คุณ", "ภา", "ษา", "ง่าย"];
/** Gothic letters: a script above U+FFFF that is not Chinese. */
const GOTHIC = ["\u{10330}\u{10331}", "\u{10332}", "\u{10333}\u{10334}", "\u{10335}", "\u{10336}\u{10337}"];

/** The words of each script a corpus draws from. */
type Lexicon = {
	latin: string[];
	/** Compounds of two words of the index, and the two words. */
	compounds: string[];
	parts: Array<[string, string]>;
	arabic: string[];
	cyrillic: string[];
	greek: string[];
	hebrew: string[];
	han: string[];
	japanese: string[];
	hangul: string[];
	thai: string[];
	gothic: string[];
};

const lexicon = (r: Rand, size: number): Lexicon => {
	const latin = distinct(size, () => {
		let w = fromSyllables(r, LATIN, 1, 4);
		if (r() < 0.1) w += pick(r, ACCENTED);
		// English-like word forms, for word forms in English.
		if (r() < 0.25) w += pick(r, ["s", "ing", "ed", "er", "es"]);
		return w;
	});
	const long = latin.filter((w) => w.length >= 5);
	// German-like compounds of two words of the index, with the linking letters between them.
	const parts = new Map<string, [string, string]>();
	while (parts.size < size / 8) {
		const pair: [string, string] = [pick(r, long), pick(r, long)];
		parts.set(pair[0] + pick(r, ["", "s", "en", "e"]) + pair[1], pair);
	}
	return {
		latin,
		compounds: [...parts.keys()],
		parts: [...parts.values()],
		arabic: distinct(size / 2, () => pick(r, AR_PREFIXES) + fromSyllables(r, ARABIC, 2, 4)),
		cyrillic: distinct(size / 4, () => fromSyllables(r, CYRILLIC, 1, 4)),
		greek: distinct(size / 6, () => fromSyllables(r, GREEK, 1, 3)),
		hebrew: distinct(size / 6, () => fromSyllables(r, HEBREW, 1, 3)),
		han: distinct(size / 2, () => {
			let w = "";
			for (let i = 0, n = 2 + Math.floor(r() * 4); i < n; i++) w += r() < 0.08 ? pick(r, HAN_B) : pick(r, HAN);
			return w;
		}),
		japanese: distinct(size / 4, () =>
			r() < 0.5
				? pick(r, HAN) + pick(r, KANA) + (r() < 0.5 ? pick(r, KANA) : "")
				: fromSyllables(r, KATAKANA, 2, 4),
		),
		hangul: distinct(size / 4, () => fromSyllables(r, HANGUL, 2, 4)),
		thai: distinct(size / 4, () => fromSyllables(r, THAI, 1, 4)),
		gothic: distinct(size / 8, () => fromSyllables(r, GOTHIC, 2, 4)),
	};
};

/** A page of text: mostly Latin words, with runs of the other scripts, numbers and a checksum now and then. */
const pageText = (r: Rand, lex: Lexicon, words: number): { text: string; thai: string[] } => {
	const out: string[] = [];
	const thai: string[] = [];
	for (let i = 0; i < words; i++) {
		const x = r();
		if (x < 0.5) out.push(skewed(r, lex.latin));
		else if (x < 0.55) out.push(skewed(r, lex.compounds));
		else if (x < 0.65) out.push(skewed(r, lex.arabic));
		else if (x < 0.7) out.push(skewed(r, lex.cyrillic));
		else if (x < 0.73) out.push(skewed(r, lex.greek));
		else if (x < 0.76) out.push(skewed(r, lex.hebrew));
		else if (x < 0.84) out.push(skewed(r, lex.han) + skewed(r, lex.han));
		else if (x < 0.87) out.push(skewed(r, lex.japanese));
		else if (x < 0.9) out.push(skewed(r, lex.hangul));
		else if (x < 0.95) thai.push(skewed(r, lex.thai));
		else if (x < 0.97) out.push(skewed(r, lex.gothic));
		else if (x < 0.99) out.push(String(Math.floor(r() * 3000)));
		else out.push(Math.floor(r() * 2 ** 32).toString(16) + Math.floor(r() * 2 ** 32).toString(16));
	}
	return { text: out.join(" "), thai };
};

/** A file of a few pages; Thai terms join its pages as the segmenter would have cut them. */
const file = (r: Rand, lex: Lexicon, fileId: number, name: string, kind: number): DocFileInput => {
	const pages = Array.from({ length: 1 + Math.floor(r() * 5) }, () => pageText(r, lex, 5 + Math.floor(r() * 80)));
	const f = docInput(
		{ fileId, path: `Docs/${name}.pdf`, kind, mtime: fileId, size: 1000 + fileId },
		{
			kind: "pdf",
			meta:
				r() < 0.3
					? { author: skewed(r, lex.latin), title: `${skewed(r, lex.latin)} ${skewed(r, lex.arabic)}` }
					: {},
			flags: [],
			units: pages.map((p, i) => ({ n: i + 1, label: `page ${i + 1}`, text: p.text })),
		},
	);
	const body = f.units.filter((u) => u.kind === UnitKind.body);
	pages.forEach((p, i) => {
		const u = body[i];
		if (u && p.thai.length) (u.terms as string[]).push(...p.thai);
	});
	return f;
};

export type Corpus = { files: DocFileInput[]; lex: Lexicon };

/** `count` files; one in ten has a twin of the same name and text (a tie), under the next id. */
export const corpus = (seed: number, count: number): Corpus => {
	const r = rng(seed);
	const lex = lexicon(r, 1200);
	const files: DocFileInput[] = [];
	for (let id = 1; files.length < count; id++) {
		const name = `${skewed(r, lex.latin)} ${skewed(r, lex.latin)} ${id}`;
		const f = file(r, lex, id, name, 1 + (id % 4));
		files.push(f);
		if (id % 10 === 0) files.push({ ...f, fileId: ++id });
	}
	return { files, lex };
};

export type Search = { label: string; q: Query };

const typed = (text: string): Query => parseQuery(text);
/** A query of whole words: typed with a space after, so no word is a prefix. */
const words = (text: string): Query => parseQuery(`${text} `);

/** One letter changed, left out, added or swapped with the next, past the first letter. */
const typo = (r: Rand, w: string): string => {
	const cs = [...w];
	const i = 1 + Math.floor(r() * (cs.length - 1));
	const k = Math.floor(r() * 4);
	if (k === 0) cs[i] = cs[i] === "x" ? "q" : "x";
	else if (k === 1) cs.splice(i, 1);
	else if (k === 2) cs.splice(i, 0, "e");
	else if (i + 1 < cs.length) [cs[i], cs[i + 1]] = [cs[i + 1] as string, cs[i] as string];
	return cs.join("");
};

/** Searches of every kind over a corpus's words: whole words, prefixes, typos, exclusions, each script. */
export const searches = (c: Corpus, seed: number): Search[] => {
	const r = rng(seed);
	const { lex } = c;
	const out: Search[] = [];
	const add = (label: string, q: Query): void => {
		out.push({ label, q });
	};
	const latinLong = lex.latin.filter((w) => w.length >= 5);
	for (let i = 0; i < 6; i++) add("word", words(skewed(r, lex.latin)));
	for (let i = 0; i < 4; i++) add("two words", words(`${skewed(r, lex.latin)} ${skewed(r, lex.latin)}`));
	for (let i = 0; i < 3; i++)
		add("three words", words(`${skewed(r, lex.latin)} ${pick(r, lex.latin)} ${skewed(r, lex.arabic)}`));
	add("rare word", words(lex.latin.at(-1) as string));
	for (const n of [1, 2, 3, 4]) {
		const w = pick(r, latinLong);
		add(`prefix of ${n}`, typed(`${skewed(r, lex.latin)} ${w.slice(0, n)}`));
		add(`prefix of ${n} alone`, typed(w.slice(0, n)));
	}
	for (let i = 0; i < 8; i++) add("typo", words(typo(r, pick(r, latinLong))));
	for (let i = 0; i < 3; i++) add("typo being typed", typed(typo(r, pick(r, latinLong))));
	add("long typo", words(typo(r, typo(r, pick(r, lex.compounds)))));
	add("absent word", words("zqxvonwaltrex"));
	add("excluded word", words(`${skewed(r, lex.latin)} -${skewed(r, lex.latin)}`));
	add("excluded group", words(`${skewed(r, lex.latin)} -${skewed(r, lex.han)}`));
	add("accented", words(lex.latin.find((w) => /[éèüöäñçå]/u.test(w)) ?? "café"));
	for (let i = 0; i < 3; i++) add("compound", words(pick(r, lex.compounds)));
	for (let i = 0; i < 3; i++) {
		const [head, tail] = pick(r, lex.parts);
		add("compound's first part", words(head));
		add("compound's last part", words(tail));
	}
	for (let i = 0; i < 4; i++) add("arabic", words(pick(r, lex.arabic)));
	add("arabic with the article", words(`ال${pick(r, lex.arabic).replace(/^(?:وال|بال|فال|ال|لل|و)/u, "")}`));
	add("arabic prefix", typed(pick(r, lex.arabic).slice(0, 3)));
	add("arabic article being typed", typed(`${pick(r, lex.arabic)} ال`));
	add(
		"arabic typo",
		words(
			typo(
				r,
				pick(
					r,
					lex.arabic.filter((w) => [...w].length >= 6),
				),
			),
		),
	);
	add("cyrillic", words(pick(r, lex.cyrillic)));
	add("cyrillic prefix", typed(pick(r, lex.cyrillic).slice(0, 2)));
	add("greek", words(pick(r, lex.greek)));
	add("hebrew", words(pick(r, lex.hebrew)));
	for (let i = 0; i < 3; i++) add("chinese character", words(pick(r, HAN)));
	add("chinese character above U+FFFF", words(pick(r, HAN_B)));
	for (let i = 0; i < 3; i++) add("chinese pair", words([...pick(r, lex.han)].slice(0, 2).join("")));
	add("chinese run", words(pick(r, lex.han)));
	add("chinese character being typed", typed(pick(r, HAN)));
	add("japanese", words(pick(r, lex.japanese)));
	add("japanese verb", words(`${pick(r, HAN)}る`));
	add("katakana prefix", typed(pick(r, KATAKANA)));
	add("korean", words(pick(r, lex.hangul)));
	add("korean prefix", typed([...pick(r, lex.hangul)][0] as string));
	// Thai as the segmenter gives it: a word, a compound's last part, one being typed.
	for (let i = 0; i < 3; i++)
		add("thai", { words: [pick(r, lex.thai)], excluded: [], phrases: [], lastIsPrefix: false });
	for (const part of ["ไทย", "นคร", "ภาพ", "เทศ"])
		add("thai ending", { words: [part], excluded: [], phrases: [], lastIsPrefix: false });
	// The end of a compound, often held by no unit alone.
	for (const w of lex.thai.filter((t) => t.length >= 8).slice(0, 4))
		for (const n of [3, 5])
			add("thai compound's end", { words: [w.slice(-n)], excluded: [], phrases: [], lastIsPrefix: false });
	add("thai being typed", { words: [pick(r, THAI) + pick(r, THAI)], excluded: [], phrases: [], lastIsPrefix: true });
	add("gothic", words(pick(r, lex.gothic)));
	add(
		"gothic typo",
		words(
			typo(
				r,
				pick(
					r,
					lex.gothic.filter((w) => [...w].length >= 5),
				),
			),
		),
	);
	add("gothic prefix", typed([...pick(r, lex.gothic)].slice(0, 2).join("")));
	add("number", words(String(Math.floor(r() * 3000))));
	add("number prefix", typed(String(1 + Math.floor(r() * 9))));
	add("mixed scripts", words(`${skewed(r, lex.latin)} ${pick(r, lex.arabic)} ${pick(r, lex.han)}`));
	add("mixed scripts being typed", typed(`${pick(r, lex.cyrillic)} ${pick(r, lex.latin).slice(0, 3)}`));
	return out;
};

/** A short digest of a value as JSON: two runs agree exactly or not at all. */
export const digest = (x: unknown): string => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 12);
