import { describe, expect, it } from "vitest";
import {
	cutExcerpt,
	cutHitLines,
	excerptCacheStats,
	findHits,
	frontmatterEnd,
	hasPhrase,
} from "../src/excerpt/excerpt";
import type { Excerpt } from "../src/excerpt/excerpt";
import { normalize, tokenize } from "../src/engine/analyzer";
import { budget } from "./budget";

/** A seeded random generator (mulberry32), so failures repeat. */
const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** The highlighted words of an excerpt. */
const marked = (x: Excerpt | null): string[] => (x ? x.marks.map(([a, b]) => x.text.slice(a, b)) : []);

const cut = (text: string, terms: string[], width?: number): Excerpt => {
	const x = cutExcerpt(text, terms, width === undefined ? {} : { width });
	if (!x) throw new Error(`no excerpt for ${terms.join(" ")}`);
	return x;
};

describe("the best hit", () => {
	it("picks the line with the most of the words, the first among equals", () => {
		const text = "The stone path.\nA bridge.\nThe river runs past the stone bridge.\nThe river again.";
		const x = cut(text, ["stone", "river"]);
		expect(x.line).toBe(2);
		expect(marked(x)).toEqual(["river", "stone"]);
		expect(x.more).toBe(3);
		expect(cut("A river.\nAnother river.", ["river"]).line).toBe(0);
	});

	it("counts a word as typed above a word form or a typo of it", () => {
		const text = "It would take words.\nThe world.";
		const x = cutExcerpt(text, ["would", "words", "world"], { exact: ["world"] });
		expect(x?.text).toBe("The world.");
		const y = cutExcerpt("Her studies.\nOne study, done.", ["studies", "study"], { exact: ["study"] });
		expect(y?.line).toBe(1);
	});

	it("picks the first hit in the text when it is as good as any, whichever term it is", () => {
		const text = "Garden notes.\nThe river runs past the stone bridge.\nA stone wall.";
		const x = cut(text, ["stone", "river"]);
		expect(x.offset).toBe(text.indexOf("river"));
		expect(x.line).toBe(1);
		expect(x.text).toBe("The river runs past the stone bridge.");
		expect(marked(x)).toEqual(["river", "stone"]);
		expect(x.more).toBe(2);
	});

	it("is null when no term occurs, or there are no terms", () => {
		expect(cutExcerpt("A quiet garden.", ["river"])).toBeNull();
		expect(cutExcerpt("A quiet garden.", [])).toBeNull();
		expect(cutExcerpt("", ["river"])).toBeNull();
	});

	it("starts hits at word starts only", () => {
		expect(cutExcerpt("concatenate the scatter", ["cat"])).toBeNull();
		expect(marked(cut("concatenate a cat", ["cat"]))).toEqual(["cat"]);
	});

	it("gives the line and offset of the hit in the whole note", () => {
		const text = ["# Title", "", "first line", "second line with a lantern", "lantern again"].join("\n");
		const x = cut(text, ["lantern"]);
		expect([x.line, x.offset]).toEqual([3, text.indexOf("lantern")]);
		expect(x.more).toBe(1);
		const crlf = text.replace(/\n/g, "\r\n");
		const y = cut(crlf, ["lantern"]);
		expect([y.line, y.offset, y.text]).toEqual([3, crlf.indexOf("lantern"), "second line with a lantern"]);
	});
});

describe("marks", () => {
	it("cover whole words and follow the '…' of a cut line", () => {
		const r = rng(1);
		const words = ["river", "stone", "garden", "window", "paper", "light", "orange", "cloud", "table", "music"];
		const filler = (n: number) => Array.from({ length: n }, () => words[Math.floor(r() * words.length)]).join(" ");
		const text = `${filler(60)} the lantern shines over the lanterns ${filler(60)}`;
		const x = cut(text, ["lantern"]);
		expect(x.text.startsWith("…")).toBe(true);
		expect(x.text.endsWith("…")).toBe(true);
		expect(x.text.length).toBeLessThanOrEqual(160 + 2);
		expect(x.text.length).toBeGreaterThan(120);
		expect(marked(x)).toEqual(["lantern", "lanterns"]);
		// About a third of the width before the hit, starting at a word.
		const at = x.text.indexOf("lantern");
		expect(at).toBeGreaterThan(30);
		expect(at).toBeLessThan(70);
		expect(x.text[1]).not.toBe(" ");
		expect(text.includes(x.text.slice(1, -1))).toBe(true);
	});

	it("follow Markdown simplified for display", () => {
		const x = cut("## The **lantern** and [[Lamps/Old lantern|the lantern page]] or [a lantern](https://x.org/l)", [
			"lantern",
		]);
		expect(x.text).toBe("The lantern and the lantern page or a lantern");
		expect(marked(x)).toEqual(["lantern", "lantern", "lantern"]);
		const y = cut("- [ ] buy a ==lantern== today", ["lantern"]);
		expect(y.text).toBe("buy a lantern today");
		expect(marked(y)).toEqual(["lantern"]);
		const q = cut("> quoted **bold** lantern", ["lantern"]);
		expect([q.text, marked(q)]).toEqual(["quoted bold lantern", ["lantern"]]);
	});

	it("keep a link as written when the hit is in its hidden part", () => {
		const x = cut("see [[Lantern Notes|the page]] here", ["lantern"]);
		expect(x.text).toBe("see [[Lantern Notes|the page]] here");
		expect(marked(x)).toEqual(["Lantern"]);
		const y = cut("see [the page](https://lantern.org) here", ["lantern"]);
		expect(marked(y)).toEqual(["lantern"]);
	});

	it("drop hits hidden by the simplification", () => {
		const x = cut("a lantern and [[Lantern Shop|the shop]]", ["lantern"]);
		expect(x.text).toBe("a lantern and the shop");
		expect(marked(x)).toEqual(["lantern"]);
		expect(x.more).toBe(1);
	});

	it("never split a surrogate pair, an emoji sequence or a combining sequence when cutting", () => {
		const unit = "\u{1f642}\u{1f389}\u{1f469}\u200d\u{1f4bb}";
		const emoji = unit.repeat(40);
		const x = cut(`${emoji}lantern${emoji}`, ["lantern"]);
		expect(marked(x)).toEqual(["lantern"]);
		const [left = "", right = ""] = x.text.slice(1, -1).split("lantern");
		const whole = /^(?:\u{1f642}|\u{1f389}|\u{1f469}\u200d\u{1f4bb})*$/u;
		expect([whole.test(left), whole.test(right)]).toEqual([true, true]);
		const nfd = "e\u0301".repeat(200);
		expect(cutExcerpt(`${nfd}lantern`, ["lantern"])).toBeNull();
		const y = cut(`${nfd}-lantern-${nfd}`, ["lantern"], 40);
		expect(marked(y)).toEqual(["lantern"]);
		expect([y.text.charCodeAt(1), y.text.charCodeAt(y.text.length - 2)]).toEqual([0x65, 0x301]);
	});
});

describe("accents, case and compound parts", () => {
	it("matches accented and upper-case forms of normalized terms", () => {
		const x = cut("My Résumé, the CAFÉ and the Straße.", ["resume", "cafe", "strasse"]);
		expect(marked(x)).toEqual(["Résumé", "CAFÉ", "Straße"]);
		expect(marked(cut("Die GROSSE Straße", ["strasse", "grosse"]))).toEqual(["GROSSE", "Straße"]);
		expect(marked(cut("Ñandú y la Ciudad de México", ["nandu", "mexico"]))).toEqual(["Ñandú", "México"]);
	});

	it("matches decomposed text (combining accents) too", () => {
		const text = "My résumé here";
		const x = cut(text, ["resume"]);
		expect(marked(x)).toEqual(["résumé"]);
		expect(x.offset).toBe(3);
	});

	it("matches a prefix term across a folded pair (stras → Straße)", () => {
		expect(marked(cut("Die Straße", ["stras"]))).toEqual(["Straße"]);
	});

	it("finds camelCase and letter–digit parts", () => {
		expect(marked(cut("Using the NebulaSDK today", ["sdk"]))).toEqual(["SDK"]);
		expect(marked(cut("Using the NebulaSDK today", ["nebula", "sdk"]))).toEqual(["Nebula", "SDK"]);
		expect(marked(cut("the HTMLParser class", ["parser"]))).toEqual(["Parser"]);
		expect(marked(cut("the HTMLParser class", ["html"]))).toEqual(["HTML"]);
		expect(marked(cut("Atlas2026 plans", ["2026"]))).toEqual(["2026"]);
		expect(cutExcerpt("version 12026", ["2026"])).toBeNull();
		expect(cutExcerpt("nebulasdk", ["sdk"])).toBeNull();
	});

	it("highlights a prefix term to the end of its word part", () => {
		expect(marked(cut("The speech was long", ["spee"]))).toEqual(["speech"]);
		expect(marked(cut("SpeechToText and speeches", ["spee"]))).toEqual(["Speech", "speeches"]);
		expect(marked(cut("the SDKs list", ["sdk"]))).toEqual(["SDKs"]);
	});

	it("treats Greek final sigma as sigma", () => {
		expect(marked(cut("ΟΔΟΣ και οδός", ["οδος"]))).toEqual(["ΟΔΟΣ", "οδός"]);
	});
});

describe("scripts", () => {
	it("matches Chinese and Japanese pairs anywhere in a run", () => {
		const x = cut("这是一个语音模型的例子", ["语音"]);
		expect(marked(x)).toEqual(["语音"]);
		expect(x.offset).toBe(4);
		expect(marked(cut("这是一个语音模型的例子", ["语音", "模型"]))).toEqual(["语音", "模型"]);
		expect(marked(cut("日本語のテキスト", ["テキ"]))).toEqual(["テキ"]);
	});

	it("matches Arabic with short vowels, letter variants and the article", () => {
		expect(marked(cut("مُحَمَّد رسول", ["محمد"]))).toEqual(["مُحَمَّد"]);
		expect(marked(cut("قال أحمد", ["احمد"]))).toEqual(["أحمد"]);
		// A word with the article is marked whole.
		const x = cut("هذا هو الْكِتَابُ الجديد", ["كتاب"]);
		expect(marked(x)).toEqual(["الْكِتَابُ"]);
		expect(marked(cut("قرأت والكتاب", ["كتاب"]))).toEqual(["والكتاب"]);
		expect(marked(cut("بشأن البيئة والتنمية", ["بيئه"]))).toEqual(["البيئة"]);
		expect(cutExcerpt("زكتاب", ["كتاب"])).toBeNull();
		// A hamza before و on a ي seat or on the line: the analyzer writes it on a و seat.
		expect(marked(cut("تقع المسئولية على", ["المسووليه"]))).toEqual(["المسئولية"]);
	});

	it("matches a number written in the digits of another script", () => {
		expect(marked(cut("صدر في ٢٠٢٢ م", ["2022"]))).toEqual(["٢٠٢٢"]);
		expect(marked(cut("۱۸ حمل ۱۴۰۰", ["1400"]))).toEqual(["۱۴۰۰"]);
		expect(marked(cut("वर्ष २०२० में", ["2020"]))).toEqual(["२०२०"]);
		expect(marked(cut("plain 2020 here", ["2020"]))).toEqual(["2020"]);
	});

	it("matches a Chinese word written in traditional or Japanese forms", () => {
		expect(marked(cut("第一章日露經濟關係", ["经济"]))).toEqual(["經濟"]);
		expect(marked(cut("日本の経済", ["经济"]))).toEqual(["経済"]);
	});

	it("matches Hebrew words with the letters joined before them, marked whole", () => {
		expect(marked(cut("מבוא למדעי המחשב", ["מחשב"]))).toEqual(["המחשב"]);
		expect(marked(cut("והבית גדול", ["בית"]))).toEqual(["והבית"]);
		expect(cutExcerpt("ממחשב", ["מחשב"])).toBeNull();
	});

	it("marks a German word typed with ae, oe or ue where the text writes ä, ö or ü", () => {
		expect(marked(cut("Die Mängel wurden behoben", ["maengel"]))).toEqual(["Mängel"]);
	});

	it("reads only a real elision or contraction with an apostrophe, not every word that starts like one", () => {
		expect(marked(cut("Il dit qu’il viendra, l’eau est là", ["quil", "leau"]))).toEqual(["qu’il", "l’eau"]);
		expect(marked(cut("We can't, you won't", ["cant", "wont"]))).toEqual(["can't", "won't"]);
		// Not an elision: a long word after one letter, or a word that merely ends in nt.
		expect(cutExcerpt("t'abacaria is not a word", ["tabacaria"])).toBeNull();
		expect(cutExcerpt("I wan't it", ["want"])).toBeNull();
	});

	it("marks an elided or contracted word indexed joined (qu'il, don't)", () => {
		expect(marked(cut("Il dit qu’il viendra", ["quil"]))).toEqual(["qu’il"]);
		expect(marked(cut("I don't know", ["dont"]))).toEqual(["don't"]);
		expect(marked(cut("Well, it’s late", ["it's"]))).toEqual(["it’s"]);
		expect(marked(cut("about 1.7% more", ["1.7"]))).toEqual(["1.7"]);
	});

	it("marks a whole word that a shorter term begins, and finds a phrase with a joined Persian word", () => {
		expect(findHits("مستشرقین و مستشرق", ["مستشرقين", "مستشرق"], { whole: true })).toEqual([
			[0, 8],
			[11, 17],
		]);
		expect(hasPhrase("این متن تاکرسافت بازی‌های زیادی دارد", "تاکرسافت بازی‌های")).toBe(true);
		expect(hasPhrase("اسناد می‌تواند کمک کند", "اسناد می تواند")).toBe(true);
	});

	it("marks a Hindi word spelt with a half nasal, and a Hebrew abbreviation with its quote", () => {
		expect(marked(cut("हिन्दुत्व का इतिहास", [normalize("हिन्दुत्व")]))).toEqual(["हिन्दुत्व"]);
		expect(marked(cut('הגשת דו"ח שנתי', ["דוח"]))).toEqual(['דו"ח']);
		expect(marked(cut("बच्चे हँसते हुए गाँव गए", [normalize("गाँव")]))).toEqual(["गाँव"]);
	});

	it("marks a word with a zero-width non-joiner inside as the word whole", () => {
		expect(marked(cut("این کار انجام می‌پذیرد", ["ميپذيرد"]))).toEqual(["می‌پذیرد"]);
	});

	it("marks words spelled with a letter the analyzer writes another way", () => {
		expect(marked(cut("ערך השלום", ["ערכ", "שלומ"]))).toEqual(["ערך", "השלום"]);
		expect(marked(cut("در سرفھ و تب", ["سرفه"]))).toEqual(["سرفھ"]);
		expect(marked(cut("Война и мир", ["война"]))).toEqual(["Война"]);
		expect(cutExcerpt("воина", ["война"])).toBeNull();
		expect(marked(cut("chaque l'environnement compte", ["environnement"]))).toEqual(["environnement"]);
	});

	it("with whole words, marks a word only when it ends there too, but for the word being typed", () => {
		const whole = (text: string, terms: string[], typing?: string) =>
			marked(cutExcerpt(text, terms, { whole: true, ...(typing ? { typing } : {}) }) as Excerpt);
		expect(cutExcerpt("בלבד לבקר לבנות", ["לב"], { whole: true })).toBeNull();
		expect(whole("בלבד יש לב", ["לב"])).toEqual(["לב"]);
		expect(cutExcerpt("subsistence", ["su"], { whole: true })).toBeNull();
		// A part of a word is a word (NebulaSDK, COVID19), and the word being typed may grow.
		expect(whole("the NebulaSDK docs", ["nebula"])).toEqual(["Nebula"]);
		expect(whole("a lantern here", ["lan"], "lan")).toEqual(["lantern"]);
		expect(whole("المكتبة كبيرة", ["مكتبه"])).toEqual(["المكتبة"]);
	});

	it("matches Thai words from the segmenter inside a run", () => {
		expect(marked(cut("ภาษาไทยง่าย", ["ไทย"]))).toEqual(["ไทย"]);
	});
});

describe("frontmatter, counts and the scan cap", () => {
	it("skips the frontmatter but keeps lines and offsets of the whole note", () => {
		const text = "---\ntitle: lantern\ntags: [lantern]\n---\n# Notes\nA lantern here.";
		const x = cut(text, ["lantern"]);
		expect([x.line, x.offset, x.text]).toEqual([5, text.indexOf("A lantern") + 2, "A lantern here."]);
		expect(x.more).toBe(0);
		expect(cutExcerpt("---\ntitle: lantern\n---\nnothing", ["lantern"])).toBeNull();
		expect(frontmatterEnd("---\na: 1\n---\nbody")).toBe(13);
		expect(frontmatterEnd("---\n---\nbody")).toBe(8);
		expect(frontmatterEnd("---\nnot closed")).toBe(0);
		expect(frontmatterEnd("text\n---\n")).toBe(0);
	});

	it("counts further hits up to 99", () => {
		expect(cut("lantern ".repeat(5), ["lantern"]).more).toBe(4);
		expect(cut("lantern ".repeat(150), ["lantern"]).more).toBe(99);
	});

	it("counts a Chinese or Japanese word once wherever it appears, however many pairs it is", () => {
		// A search reads the word as overlapping pairs; the row counts the places, as the preview does.
		const row = (text: string, word: string): Excerpt | null => {
			const terms = tokenize(word);
			return cutExcerpt(text, terms, { exact: terms, whole: true });
		};
		for (const word of ["インスタント", "電磁調理器", "全然違う"]) {
			const once = `朝はいつも${word}で始まる。\nThe second line.`;
			expect(row(once, word)?.more).toBe(0);
			const twice = `${word}の話。\nThe second line.\nまた${word}だ。`;
			expect(row(twice, word)?.more).toBe(1);
		}
		// The cap counts places too, not pairs.
		expect(row("インスタント ".repeat(150), "インスタント")?.more).toBe(99);
	});

	it("stops reading a run that keeps spelling the word after a thousand hits", () => {
		// 哈 written 200,000 times is one place for 哈哈, made of a pair at every character: the scan stops
		// after the first thousand, so a word after the run is not reached.
		const terms = ["哈哈", "lantern"];
		const after = (n: number): number | undefined =>
			cutExcerpt(`${"哈".repeat(n)} lantern`, terms, { exact: terms, whole: true })?.more;
		expect(after(500)).toBe(1);
		expect(after(200_000)).toBe(0);
	});

	it("counts the other places the preview marks", () => {
		const cases: Array<[string, string]> = [
			["The lantern and the lanterns, then a lantern again.", "lantern"],
			["Moonbridge notes: the bridge, the moon, the moonbridge.", "moon bridge"],
			["东京和大阪。东京的夜晚。大阪的早晨。", "东京 大阪"],
			["東京大阪の旅。", "東京 大阪"],
			["データの話。データベース。デー", "データ"],
		];
		for (const [text, q] of cases) {
			const terms = q.split(" ").flatMap(tokenize);
			const x = cutExcerpt(text, terms, { exact: terms, whole: true });
			expect(x?.more, `${q} in ${text}`).toBe(findHits(text, terms, { whole: true }).length - 1);
		}
		// The row skips the frontmatter: a word there and once in the body is no other place.
		expect(cutExcerpt("---\ntags: [lantern]\n---\nA lantern here.", ["lantern"], { whole: true })?.more).toBe(0);
	});

	it("never reads past the scan limit", () => {
		const text = `${"plain words here ".repeat(2000)}lantern`;
		expect(cutExcerpt(text, ["lantern"], { scanLimit: 10_000 })).toBeNull();
		expect(cut(text, ["lantern"]).offset).toBe(text.length - 7);
		expect(findHits(text, ["lantern"], { scanLimit: 10_000 })).toEqual([]);
		expect(hasPhrase(text, "lantern", { scanLimit: 10_000 })).toBe(false);
		expect(hasPhrase(text, "here lantern")).toBe(true);
	});
});

describe("phrases", () => {
	it("finds consecutive words with any punctuation or space between them", () => {
		expect(hasPhrase("an event-driven, text-to-image model", "text to image")).toBe(true);
		expect(hasPhrase("text\nto   image", "text to image")).toBe(true);
		expect(hasPhrase("text_to_image", "text to image")).toBe(true);
		expect(hasPhrase("the **old** [[lantern]]", "old lantern")).toBe(true);
	});

	it("ignores case and accents", () => {
		expect(hasPhrase("My RÉSUMÉ — writing tips", "resume writing")).toBe(true);
		expect(hasPhrase("Die Straße frei", "strasse frei")).toBe(true);
		expect(hasPhrase("Using NebulaSDK docs", "nebula sdk docs")).toBe(true);
	});

	it("needs the order and whole words", () => {
		expect(hasPhrase("speech to text", "text to speech")).toBe(false);
		expect(hasPhrase("concatenate", "cat")).toBe(false);
		expect(hasPhrase("a black category", "black cat")).toBe(false);
		expect(hasPhrase("the cats ate", "cat ate")).toBe(false);
		expect(hasPhrase("a black cat!", "black cat")).toBe(true);
		expect(hasPhrase("speech, to", "speech to")).toBe(true);
		expect(hasPhrase("speech then to", "speech to")).toBe(false);
	});

	it("keeps one-letter words and handles other scripts", () => {
		expect(hasPhrase("Plan B works", "plan b")).toBe(true);
		expect(hasPhrase("plan c works", "plan b")).toBe(false);
		expect(hasPhrase("这是一个语音模型的例子", "语音模型")).toBe(true);
		expect(hasPhrase("这是一个语音的模型", "语音模型")).toBe(false);
		expect(hasPhrase("Python编程入门", "python 编程")).toBe(true);
		expect(hasPhrase("قال مُحَمَّد اليوم", "محمد اليوم")).toBe(true);
	});

	it("asks nothing of a phrase without words", () => {
		expect(hasPhrase("anything", "!!!")).toBe(true);
	});

	it("reads text with a lone Hangul letter that cannot compose", () => {
		// A leading consonant with no vowel after it stays itself when composed; the text must still be read.
		for (const text of ["old ᄀ lantern", "ᄀ", "old lantern ᆨ", "ﬁle ㄱ lantern"]) {
			expect(() => hasPhrase(text, "old lantern")).not.toThrow();
			expect(() => cutExcerpt(text, ["lantern"])).not.toThrow();
			expect(() => findHits(text, ["lantern"])).not.toThrow();
		}
		expect(hasPhrase("old lantern ᄀ", "old lantern")).toBe(true);
		expect(hasPhrase("old ᄀ lantern", "old lantern")).toBe(false);
		expect(marked(cut("a ᄀ lantern", ["lantern"]))).toEqual(["lantern"]);
		expect(findHits("a ᄀ lantern", ["lantern"])).toEqual([[4, 11]]);
	});
});

describe("hit list", () => {
	it("lists every hit with word-part ends, frontmatter included", () => {
		const text = "---\nt: lantern\n---\nLantern, lanterns; LANTERN";
		expect(findHits(text, ["lantern"])).toEqual([
			[7, 14],
			[19, 26],
			[28, 36],
			[38, 45],
		]);
	});

	it("stops at the limit", () => {
		const text = "lantern ".repeat(50);
		expect(findHits(text, ["lantern"], { limit: 3 })).toEqual([
			[0, 7],
			[8, 15],
			[16, 23],
		]);
		expect(findHits(text, ["lantern"])).toHaveLength(50);
		expect(findHits(text, ["lantern"], { limit: 0 })).toEqual([]);
	});
});

describe("a line for each place", () => {
	const page =
		"A short heading\nThe lantern stood by the door.\nNothing here.\nShe lit the lantern twice.\nThe end.\nA lantern and a lantern again.";

	it("gives a line for each line that holds the words, in order, each marked", () => {
		const x = cutHitLines(page, ["lantern"], { width: 1600, whole: true });
		expect(x?.text.split("\n")).toEqual([
			"The lantern stood by the door.",
			"She lit the lantern twice.",
			"A lantern and a lantern again.",
		]);
		expect(x ? x.marks.map(([a, b]) => x.text.slice(a, b)) : []).toEqual([
			"lantern",
			"lantern",
			"lantern",
			"lantern",
		]);
	});

	it("is the one line cutExcerpt gives when one line holds the words", () => {
		const text = "A short heading\nThe lantern stood by the door.\nNothing here.";
		const one = cutExcerpt(text, ["lantern"], { width: 1600, whole: true });
		expect(cutHitLines(text, ["lantern"], { width: 1600, whole: true })).toEqual({
			text: one?.text,
			marks: one?.marks,
		});
	});

	it("keeps to a line for each 160 characters of the width asked", () => {
		const text = Array.from({ length: 40 }, (_, i) => `Row ${i} keeps a lantern.`).join("\n");
		const x = cutHitLines(text, ["lantern"], { width: 1600, whole: true });
		expect(x?.text.split("\n")).toHaveLength(10);
		expect(x?.text.split("\n")[9]).toBe("Row 9 keeps a lantern.");
		expect(x?.text.length).toBeLessThanOrEqual(1600);
	});

	it("is null when no word is there", () => {
		expect(cutHitLines(page, ["harbor"], { width: 1600 })).toBeNull();
	});

	it("skips a frontmatter block at the top, as cutExcerpt does", () => {
		const opts = { width: 1600, whole: true };
		const one = cutExcerpt("---\nlantern\n---\nbody lantern", ["lantern"], opts);
		expect(one?.text).toBe("body lantern");
		expect(cutHitLines("---\nlantern\n---\nbody lantern", ["lantern"], opts)).toEqual({
			text: one?.text,
			marks: one?.marks,
		});
		expect(cutHitLines("---\r\nlantern: yes\r\n---\r\nNothing here.", ["lantern"], opts)).toBeNull();
	});

	it("shares the width between long lines, each cut around its hit as cutExcerpt cuts it", () => {
		const long = (w: string): string => `${"field ".repeat(250)}${w} ${"stone ".repeat(250)}`.trim();
		const [first, second] = [long("lantern"), long("lantern lit")];
		const x = cutHitLines(`${first}\nNothing here.\n${second}`, ["lantern"], { width: 1600, whole: true });
		const each = (line: string): string => cutExcerpt(line, ["lantern"], { width: 799, whole: true })?.text ?? "";
		expect(x?.text.split("\n")).toEqual([each(first), each(second)]);
		expect(each(first).length).toBeGreaterThan(600);
		// About the width in all: each line as cutExcerpt cuts it to its share.
		expect(x?.text.length).toBeLessThanOrEqual(1610);
		expect(x ? x.marks.map(([a, b]) => x.text.slice(a, b)) : []).toEqual(["lantern", "lantern"]);
	});

	it("finds the lines in composed and decomposed text and marks the words in the lines it gives", () => {
		// A ligature and decomposed Hangul change the text's length when composed: the lines must still be the ones
		// that hold the words, and each mark must cover its word in the line given.
		const search = "검색".normalize("NFD");
		const page = [
			`${"o\ufb03ce ".repeat(30)}first lantern`,
			"Nothing here.",
			"The re\u0301sume\u0301 lantern",
			`${search} has no light.`,
			`A last lantern ${search}`,
		].join("\n");
		const x = cutHitLines(page, ["lantern", "검색"], { width: 1600, whole: true });
		const lines = x?.text.split("\n") ?? [];
		expect(lines).toHaveLength(4);
		expect(lines[0]?.endsWith("office first lantern")).toBe(true);
		expect(lines.slice(1)).toEqual(["The re\u0301sume\u0301 lantern", "검색 has no light.", "A last lantern 검색"]);
		expect(x ? x.marks.map(([a, b]) => x.text.slice(a, b)) : []).toEqual([
			"lantern",
			"lantern",
			"검색",
			"lantern",
			"검색",
		]);
		const y = cutHitLines(page, ["resume", "office"], { width: 1600, whole: true });
		expect(y?.text.split("\n")).toHaveLength(2);
		expect(y ? new Set(y.marks.map(([a, b]) => y.text.slice(a, b))) : []).toEqual(
			new Set(["office", "re\u0301sume\u0301"]),
		);
	});

	it("costs about what cutExcerpt does on a 230 KB page that is one line with 1000 hits", () => {
		const big = Array.from({ length: 1000 }, (_, i) => `${"word ".repeat(45)}lantern${i}`).join(" ");
		expect(big.length).toBeGreaterThan(230_000);
		const opts = { width: 1600, typing: "lantern", whole: true };
		const p25 = (f: () => unknown): number => {
			const times: number[] = [];
			for (let round = 0; round < 12; round++) {
				const t0 = performance.now();
				f();
				if (round >= 2) times.push(performance.now() - t0);
			}
			return p50(times);
		};
		const one = p25(() => cutExcerpt(big, ["lantern"], opts));
		const lines = p25(() => cutHitLines(big, ["lantern"], opts));
		expect(cutHitLines(big, ["lantern"], opts)?.text.split("\n")).toHaveLength(1);
		const msg = `cutHitLines ${lines.toFixed(2)} ms, cutExcerpt ${one.toFixed(2)} ms`;
		expect(lines, msg).toBeLessThanOrEqual(10 * one + budget(5));
	});
});

describe("pattern cache", () => {
	it("leaves the typed word's completions out of the pattern: they find nothing it does not", () => {
		const text = "Tâmara took the tablet to the table, then a taxi";
		const completions = ["tablet", "table", "taxi", "tamara", "take", "taken", "tag", "tap", "tape", "tail"];
		const all = cutExcerpt(text, ["ta", ...completions], { typing: "ta", whole: true });
		expect(all?.marks).toEqual(cutExcerpt(text, ["ta"], { typing: "ta", whole: true })?.marks);
		expect(marked(all as Excerpt)).toEqual(["Tâmara", "tablet", "table", "taxi"]);
		// The same pattern as for the typed word alone, so no new one for each note's accented letters.
		const before = excerptCacheStats().builds;
		for (let i = 0; i < 20; i++)
			cutExcerpt(`Tâmara ${"éàçõ"[i % 4]} table ${i}`, ["ta", ...completions], { typing: "ta" });
		cutExcerpt(text, ["ta"], { typing: "ta" });
		expect(excerptCacheStats().builds - before).toBeLessThanOrEqual(1);
		// Not the word being typed: each term is its own (a whole word only).
		expect(marked(cutExcerpt("the table and the tab", ["ta", "table"], { whole: true }) as Excerpt)).toEqual([
			"table",
		]);
	});

	it("compiles a term set once for all rows, and keeps at most 16 sets", () => {
		const notes = Array.from({ length: 20 }, (_, i) => `note ${i} about the beacon and the harbor`);
		const terms = ["beacon", "harbor", `n${Math.random()}`];
		cutExcerpt(notes[0] ?? "", terms);
		const before = excerptCacheStats().builds;
		for (const n of notes) cutExcerpt(n, terms);
		for (const n of notes) findHits(n, terms);
		expect(excerptCacheStats().builds).toBe(before);
		cutExcerpt(notes[0] ?? "", ["beacon"]);
		expect(excerptCacheStats().builds).toBe(before + 1);
		for (let i = 0; i < 40; i++) cutExcerpt("x", [`t${i}`]);
		expect(excerptCacheStats().size).toBeLessThanOrEqual(16);
	});

	it("shares one pattern between the rows of a search whose notes hold different accents", () => {
		// A prefix's completions without the prefix itself (as a search sends them), and rows that each hold
		// another mix of accents: one pattern per row held a keystroke for 55–74 ms at 15,000 notes.
		const stems = ["pres", "prim", "prob", "proj", "prov", "pric", "prep", "prat", "prin", "prot", "prou", "prax"];
		const completions = stems.flatMap((s) => [`${s}ent`, `${s}ate`, `${s}ing`, `${s}ise`, `${s}a`]);
		const terms = ["baking", "being", ...completions, `p${Math.random()}`];
		const accents = "àáâãäåçèéêëìíîïñòóôõöùúûüýÿÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝ";
		const r = rng(15000);
		const rows = Array.from({ length: 24 }, (_, i) => {
			const mix = Array.from({ length: 2 + (i % 6) }, () => accents[Math.floor(r() * accents.length)]).join(" ");
			return `Cobalt ${i}: ${mix} being present at the primate provinces of Moonbridge, baking ${i}`;
		});
		const opts = { exact: ["being", "pr"], typing: "pr", whole: true };
		const before = excerptCacheStats().builds;
		for (const row of rows) cutExcerpt(row, terms, opts);
		expect(excerptCacheStats().builds - before).toBeLessThanOrEqual(3);
		expect(marked(cutExcerpt(rows[5] ?? "", terms, opts))).toEqual(["being", "present", "primate", "baking"]);
		// A letter of another block (ō) adds that block once, not one pattern per note.
		const more = excerptCacheStats().builds;
		for (const row of rows) cutExcerpt(`${row} Tōkyō ō`, terms, opts);
		expect(excerptCacheStats().builds - more).toBeLessThanOrEqual(2);
	});

	it("compiles one more pattern for a note with accents, then reuses it", () => {
		const terms = ["resume", `r${Math.random()}`];
		cutExcerpt("plain resume", terms);
		const before = excerptCacheStats().builds;
		expect(marked(cut("a Résumé", terms))).toEqual(["Résumé"]);
		expect(excerptCacheStats().builds).toBe(before + 1);
		expect(marked(cut("another résumé, Résumé", terms))).toEqual(["résumé", "Résumé"]);
		expect(marked(cut("plain resume", terms))).toEqual(["resume"]);
		expect(excerptCacheStats().builds).toBe(before + 1);
	});
});

const WORDS = [
	"river",
	"stone",
	"garden",
	"window",
	"paper",
	"light",
	"orange",
	"cloud",
	"table",
	"music",
	"planet",
	"silver",
	"forest",
	"market",
	"bridge",
	"summer",
	"letter",
	"engine",
	"harbor",
	"pencil",
	"to",
	"the",
	"and",
	"of",
	"in",
	"with",
	"over",
	"under",
	"plan",
	"model",
];

/** Generated Markdown notes of 5–20 KB: headings, lists, bold, links, dashes; a few accented words in some. */
const notes = (seed: number, count: number, plant: readonly string[]): string[] => {
	const r = rng(seed);
	const word = () => WORDS[Math.floor(r() * WORDS.length)] as string;
	return Array.from({ length: count }, (_, n) => {
		const size = 5000 + Math.floor(r() * 15_000);
		const lines = ["---", "tags: [notes, plan]", "---"];
		let length = 0;
		for (let i = 0; length < size; i++) {
			const ws = Array.from({ length: 8 + Math.floor(r() * 30) }, () => {
				const w = word();
				const p = r();
				if (p < 0.02) return `**${w}**`;
				if (p < 0.03) return `[[${w}|${word()}]]`;
				if (p < 0.04) return `${w[0]?.toUpperCase()}${w.slice(1)}`;
				if (n % 5 === 0 && p < 0.042) return "café";
				return w;
			});
			const line = (i % 9 === 0 ? "## " : i % 4 === 0 ? "- " : "") + ws.join(" ") + (r() < 0.3 ? " — ok." : ".");
			lines.push(line);
			length += line.length + 1;
		}
		for (const p of plant) {
			const at = 3 + Math.floor(r() * (lines.length - 3));
			lines[at] = `${lines[at]} ${p}`;
		}
		return lines.join("\n");
	});
};

/**
 * The fastest quarter's bound (p25): these run while the suite's other files share the CPU, which
 * inflates a median at random; a real slowdown moves p25 as well.
 */
const p50 = (times: number[]): number => [...times].sort((a, b) => a - b)[Math.floor(times.length / 4)] ?? 0;

describe("performance (20 rows ≤ 2 ms in Obsidian)", () => {
	const rows = notes(11, 20, ["speech", "text to image", "the Speechless voice"]);
	const queries = [["speech"], ["speech", "to"], ["speech", "voice"], ["spee"], ["voice", "model", "planet"]];

	it("cuts 20 excerpts from 5–20 KB notes in ≤ 1 ms p25, a new query each round", () => {
		const times: number[] = [];
		for (let round = 0; round < 60; round++) {
			// A fresh term set per round: the pattern is compiled within the timed 20 rows, as on a keystroke.
			const terms = [...(queries[round % queries.length] ?? []), `zq${round}`];
			const t0 = performance.now();
			for (const text of rows) cutExcerpt(text, terms);
			if (round >= 10) times.push(performance.now() - t0);
		}
		expect(p50(times), `p25 ${p50(times).toFixed(3)} ms`).toBeLessThanOrEqual(budget(1));
		for (const text of rows) expect(cutExcerpt(text, ["speech"])).not.toBeNull();
	});

	it("checks a phrase in 20 notes in ≤ 1 ms p25", () => {
		const times: number[] = [];
		for (let round = 0; round < 40; round++) {
			const t0 = performance.now();
			for (const text of rows) hasPhrase(text, "text to image");
			if (round >= 10) times.push(performance.now() - t0);
		}
		expect(p50(times), `p25 ${p50(times).toFixed(3)} ms`).toBeLessThanOrEqual(budget(1));
		expect(rows.every((text) => hasPhrase(text, "text to image"))).toBe(true);
	});

	it("gives up on a 750 KB note at the scan cap in ≤ 2 ms", () => {
		const r = rng(5);
		const parts: string[] = [];
		for (let n = 0; n < 750 * 1024;) {
			const w = WORDS[Math.floor(r() * WORDS.length)] as string;
			parts.push(w);
			n += w.length + 1;
		}
		const big = `${parts.join(" ")} lantern`;
		const times: number[] = [];
		for (let round = 0; round < 15; round++) {
			const t0 = performance.now();
			expect(cutExcerpt(big, ["lantern", "beacon"])).toBeNull();
			times.push(performance.now() - t0);
		}
		expect(p50(times), `p25 ${p50(times).toFixed(3)} ms`).toBeLessThanOrEqual(budget(2));
		expect(cutExcerpt(big, ["lantern"], { scanLimit: big.length })?.offset).toBe(big.length - 7);
	});
});
