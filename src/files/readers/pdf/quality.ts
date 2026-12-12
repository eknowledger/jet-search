// Page text quality signal: model free, no dictionary. It says how likely the extracted text of one page is readable text,
// so the app can send pages that look garbled or empty-but-image-heavy to OCR.
// Inputs: the page text and glyph counters from the interpreter. Output: { q: 0..1 (1 = clean), flags: [...] }.

const scriptOf = (cp: number): number => {
	if (cp < 0x250) return 1; // Latin (ASCII, Latin-1, Latin Extended-A/B)
	if ((cp >= 0x370 && cp < 0x400) || (cp >= 0x1f00 && cp < 0x2000)) return 2; // Greek
	if (cp >= 0x400 && cp < 0x530) return 3; // Cyrillic
	if (cp >= 0x590 && cp < 0x600) return 4; // Hebrew
	if ((cp >= 0x600 && cp < 0x780) || (cp >= 0xfb50 && cp < 0x10000 && !(cp >= 0xff00))) return 5; // Arabic and forms
	if (cp >= 0x900 && cp < 0xe00) return 6 + ((cp - 0x900) >> 7); // Indic blocks 6..12 (each 128 code points)
	if (cp >= 0xe00 && cp < 0x1100) return 20; // Thai, Lao, Tibetan, Myanmar
	if (cp >= 0x1780 && cp < 0x1800) return 20;
	if (
		(cp >= 0x3040 && cp < 0xa000) ||
		(cp >= 0xac00 && cp < 0xd7b0) ||
		(cp >= 0x20000 && cp < 0x30000) ||
		(cp >= 0xff66 && cp < 0xffe0)
	)
		return 21; // CJK family
	return 0;
};
const ISLETTER = /\p{L}/u,
	ISMARK = /\p{M}/u;

export type QualityCounters = { glyphs?: number; emptyGlyphs?: number; guessed?: number; legacyFonts?: boolean };
export type PageQuality = { q: number; flags: string[] };

export const pageQuality = (text: string, c: QualityCounters = {}): PageQuality => {
	const flags: string[] = [];
	let pen = 0;
	const glyphs = c.glyphs || 0,
		empty = c.emptyGlyphs || 0;
	let letters = 0,
		bad = 0,
		latin1 = 0,
		nonLatin = 0,
		mixedLetters = 0,
		doubled = 0,
		repeat = 0;
	for (const tok of text.split(/\s+/)) {
		if (!tok) continue;
		let sc = 0,
			mixed = false,
			tl = 0,
			prev = -1,
			run = 1,
			dbl = false,
			rep = false;
		for (const ch of tok) {
			const cp = ch.codePointAt(0)!;
			if (cp === 0xfffd || (cp >= 0xe000 && cp < 0xf900) || cp < 32 || cp >= 0xf0000) {
				bad++;
				continue;
			}
			if (!ISLETTER.test(ch)) {
				if (ISMARK.test(ch)) {
					if (cp === prev) dbl = true;
					prev = cp;
				} else prev = cp;
				run = 1;
				continue;
			}
			letters++;
			tl++;
			const s = scriptOf(cp);
			// plain ASCII letters are neutral (acronyms, units, product names glued to a word); accented Latin counts as Latin
			if (s === 1 && cp < 0x80) {
				prev = cp;
				run = 1;
				continue;
			}
			if (s) {
				if (sc && sc !== s) mixed = true;
				if (!sc) sc = s;
			}
			if (s === 1) latin1++;
			else if (s) nonLatin++;
			if (cp === prev && cp !== 0x640) {
				if (++run >= 6) rep = true;
			} else run = 1;
			prev = cp;
		}
		if (mixed) mixedLetters += tl;
		if (dbl) doubled += tl;
		if (rep) repeat += tl;
	}
	const total = letters + bad;
	if (glyphs >= 20 && empty / glyphs > 0.25) {
		flags.push("unmapped");
		pen += Math.min(1, (empty / glyphs) * 1.2);
	}
	if (total >= 20) {
		if (bad >= 5 && bad / total > 0.15) {
			flags.push("private-or-replacement");
			pen += Math.min(1, (bad / total) * 2.5);
		}
		if (mixedLetters / Math.max(1, letters) > 0.2) {
			flags.push("mixed-script");
			pen += Math.min(1, (mixedLetters / letters) * 1.5);
		}
		if (doubled / Math.max(1, letters) > 0.15) {
			flags.push("doubled-marks");
			pen += Math.min(1, doubled / letters);
		}
		if (repeat / Math.max(1, letters) > 0.1) {
			flags.push("repeated-runs");
			pen += Math.min(1, (repeat / letters) * 2);
		}
		if (nonLatin < latin1 * 0.1 && latin1 / Math.max(1, letters) > 0.35) {
			flags.push("accent-soup");
			pen += Math.min(1, latin1 / letters);
		}
	}
	// glyph codes taken as Unicode: right for some producers, soup for others
	if (glyphs >= 20 && (c.guessed || 0) / glyphs > 0.5) {
		flags.push("guessed-mapping");
		pen += 0.25;
	}
	if (c.legacyFonts) {
		flags.push("legacy-font");
		pen += 0.6;
	}
	return { q: Math.max(0, +(1 - Math.min(1, pen)).toFixed(2)), flags };
};
