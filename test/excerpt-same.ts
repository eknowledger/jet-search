import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { normalize, tokenize } from "../src/engine/analyzer";
import { cutExcerpt, hasPhrase, markedRanges } from "../src/excerpt/excerpt";

/**
 * A broad set of excerpt cases, for a check that a change to how patterns are built leaves every excerpt,
 * mark and phrase answer as it was: the multilingual notes of the benchmark fixture, and invented notes in
 * many scripts, accents, ligatures, letter pairs (ß, ä written ae) and decomposed marks; term sets of single
 * words, a few words as typed, and dozens of completions of a word being typed (as a search's terms are).
 */

/** A seeded random generator (mulberry32), so the cases repeat. */
const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const walk = (d: string): string[] =>
	readdirSync(d, { withFileTypes: true })
		.sort((a, b) => (a.name < b.name ? -1 : 1))
		.flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".md") ? [join(d, e.name)] : []));

/** Invented words in many spellings: accents from several blocks, pairs, ligatures, marks, other scripts. */
const INVENTED = [
	"Cobalt Préparé présente le problème du pressoir à Moonbridge; la prière, le prêt, la procédure.",
	"Amber Studio: Straße, Maße und Größe; die Prüfung im Büro, Übung und Änderung, Maengel und Mängel.",
	"Hazel ate crème brûlée and a piña colada; façade, naïve, coöperate, résumé, Ångström, Øresund.",
	"Atlas notes: Tōkyō, Kyōto, Ōsaka and Hokkaidō; the Ōhashi bridge, ryūkan and sūtra readings.",
	"Przegląd: łódź, źródło, żółw, gęś, Kraków, Świnoujście; prześwit i przędza, proszę.",
	"İstanbul, çağrı, şehir, ğ, ı and Iğdır; the Prağue print with the şapka.",
	"Tiếng Việt: người, được, những, trường, phở and bánh mì; Hà Nội, Đà Nẵng, the prêt-à-porter.",
	"The ﬁrst ﬂoor of the oﬃce has an ﬁle cabinet; ﬁnal ﬁgures for the ﬂow.",
	"Æsir and Œuvre: æther, cœur, œil, encyclopædia and the Ĳssel river; ĳs.",
	"Decomposed: Cafe\u0301, re\u0301sume\u0301, nai\u0308ve, pra\u0303ca and pre\u0301sent prices.",
	"Ελληνικά: το πρόβλημα, η πρόοδος, άνθρωπος, ήλιος, Ήλιος, ΐ, ϋ, προσοχή και πρωί.",
	"Русский: ёлка, Ёж, приём, проект, прошлое, привет, пример и прогресс в работе.",
	"עברית: הבית, המחשב, לבנות, ולב, בבית הספר; פרויקט ופרטים.",
	"العربية: البيئة، المستشرقين، مستشرق، والمدرسة، بالقلم، فالكتاب، ﻻ، ﷲ.",
	"日本語: インスタント、データベース、ﾃﾞｰﾀ、テ\u3099ータ、検索と東京の旅行。",
	"中文：知识库搜索项目，經濟和经济，哈哈哈哈哈，成都旅行。",
	"한국어: 검색, 데이터베이스와 \u1100\u1161\u11a8 프로젝트.",
	"---\ntitle: Pressure test\ntags: [prism, primer]\n---\nThe body holds price, prices, prism and prep; Prism again.",
	"CamelCase words: NebulaSDK, COVID19, iPhone15, XMLHttpRequest, preProcess and PrintQueue.",
	"Contractions: it's, it’s, don't, don’t, l'eau, l’arbre, qu'il, aujourd'hui, can't.",
];

const vocabulary = (texts: readonly string[]): string[] => {
	const seen = new Set<string>();
	for (const t of texts) for (const w of tokenize(t)) if (w.length >= 2 && w.length <= 18) seen.add(w);
	return [...seen].sort();
};

export type Case = { terms: string[]; opts: NonNullable<Parameters<typeof cutExcerpt>[2]>; phrase?: string };

export const sameTexts = (root: string): string[] => [
	...walk(join(root, "bench/fixtures/multilingual")).map((p) => readFileSync(p, "utf8")),
	...INVENTED,
	// The invented notes joined, so one text holds every spelling at once.
	INVENTED.join("\n"),
];

export const sameCases = (texts: readonly string[]): Case[] => {
	const r = rng(193);
	const vocab = vocabulary(texts);
	const pick = (): string => vocab[Math.floor(r() * vocab.length)] ?? "";
	const out: Case[] = [];
	// Completions of a word being typed, with and without the typed word among them.
	const prefixes = ["pr", "p", "ta", "ca", "de", "be", "re", "ma", "st", "a", "s", "fi", "ae", "ss", "ue"];
	const more = ["πρ", "пр", "ال", "مس", "ה", "ב", "デ", "検", "经", "검", "ng", "oe", "za", "ij"];
	for (const p of [...prefixes, ...more].map(normalize)) {
		const completions = vocab.filter((w) => w.startsWith(p) && w !== p).slice(0, 64);
		const other = [pick(), pick()];
		out.push({ terms: [...other, ...completions], opts: { exact: [other[0] ?? "", p], typing: p, whole: true } });
		out.push({ terms: [p, ...completions], opts: { exact: [p], typing: p, whole: true } });
		out.push({ terms: completions, opts: { exact: [p], typing: p } });
	}
	// A few words as typed, whole or not, at other widths.
	for (let i = 0; i < 60; i++) {
		const words = Array.from({ length: 1 + Math.floor(r() * 3) }, pick);
		const width = [undefined, 60, 160, 400][Math.floor(r() * 4)];
		out.push({
			terms: words,
			opts: {
				exact: words.slice(0, 1 + Math.floor(r() * words.length)),
				whole: r() < 0.5,
				...(width ? { width } : {}),
			},
		});
	}
	// Phrases: two neighbouring words of a text.
	for (let i = 0; i < 40; i++) {
		const t = texts[Math.floor(r() * texts.length)] ?? "";
		const words = tokenize(t);
		const at = Math.floor(r() * Math.max(1, words.length - 1));
		const phrase = words.slice(at, at + 2).join(" ");
		if (phrase) out.push({ terms: [], opts: {}, phrase });
	}
	return out;
};

/** Every answer for every case and text, in one order: excerpts, marked ranges and phrase answers. */
export const sameAnswers = (texts: readonly string[], cases: readonly Case[]): string[] => {
	const out: string[] = [];
	cases.forEach((c, i) => {
		texts.forEach((t, j) => {
			if (c.phrase !== undefined) {
				if (hasPhrase(t, c.phrase)) out.push(`${i}:${j}:phrase`);
				return;
			}
			const x = cutExcerpt(t, c.terms, c.opts);
			if (x) out.push(`${i}:${j}:x:${JSON.stringify(x)}`);
			const m = markedRanges(t, c.terms, {
				...(c.opts.whole ? { whole: true } : {}),
				...(c.opts.typing ? { typing: c.opts.typing } : {}),
			});
			if (m.length) out.push(`${i}:${j}:m:${JSON.stringify(m)}`);
		});
	});
	return out;
};
