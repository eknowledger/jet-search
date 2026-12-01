// Searches for the files test, made from words that are really in each file.
// A files set is a folder with `files/` (copied into the vault as it is) and `truth.jsonl`, one line per file:
//   { "path": "Files/PDF/a1.pdf", "kind": "Text PDF", "score": true, "units": ["text of page 1", "text of page 2"] }
// `units` is the file's text as a reader outside the tools under test gives it (or as people transcribed it),
// one entry per page (a sheet, or the whole file, when there are no pages). `score: false` files are in the vault
// only as load: they are never searched for.
// For each kind, up to `perKind` files are picked with a fixed seed, and one search is made from one unit of each:
// 1, 2 or 3 words in turn, each a whole word of 4 to 24 letters in one of the Latin, Cyrillic or Greek alphabets, held by
// at most 3 files of the set and by no note. The right answer is any file whose text holds all the words.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const rng = (seed) => () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const shuffle = (xs, r) => {
	const a = [...xs];
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(r() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
};
const notes = (d) =>
	readdirSync(d, { withFileTypes: true }).flatMap((e) =>
		e.name.startsWith(".")
			? []
			: e.isDirectory()
				? notes(join(d, e.name))
				: e.name.endsWith(".md")
					? [join(d, e.name)]
					: [],
	);
// Words as a person would type them: letters only, lower case, in one normal form.
const WORD = /[\p{L}\p{M}]+/gu;
// One alphabet per word, and in Latin mostly plain letters: a word that mixes alphabets, or is mostly accented
// letters, is a font's codes read wrongly by the reader that made the truth, and nobody would type it.
const ALPHABETS = [/^\p{Script=Latin}+$/u, /^\p{Script=Cyrillic}+$/u, /^\p{Script=Greek}+$/u];
const plain = (w) => !/^\p{Script=Latin}+$/u.test(w) || (w.match(/[a-z]/g) ?? []).length * 2 > w.length;
export const wordsOf = (text) => (text.normalize("NFC").toLowerCase().match(WORD) ?? []).map((w) => w.normalize("NFC"));
const typable = (w, min) => w.length >= min && w.length <= 24 && ALPHABETS.some((a) => a.test(w)) && plain(w);

export const readTruth = (file) =>
	readFileSync(file, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((l) => JSON.parse(l));

export const fileQueries = (truth, vaultDir, { perKind = 60, seed = 5 } = {}) => {
	const words = truth.map((t) => new Set(t.units.flatMap(wordsOf)));
	const df = new Map();
	for (const ws of words) for (const w of ws) df.set(w, (df.get(w) ?? 0) + 1);
	const inNotes = new Set(notes(vaultDir).flatMap((p) => wordsOf(readFileSync(p, "utf8"))));
	const rare = (w, min) => typable(w, min) && (df.get(w) ?? 0) <= 3 && !inNotes.has(w);
	const r = rng(seed);
	const kinds = [...new Set(truth.filter((t) => t.score).map((t) => t.kind))];
	const out = [];
	for (const kind of kinds) {
		let made = 0;
		for (const i of shuffle(
			truth.flatMap((t, i) => (t.score && t.kind === kind ? [i] : [])),
			r,
		)) {
			if (made >= perKind) break;
			const want = 1 + (made % 3);
			// The unit with the most usable words, among a few picked at random (an empty page cannot be searched for).
			const units = shuffle(
				truth[i].units.map((u, n) => ({
					n,
					ws: [...new Set(wordsOf(u))].filter((w) => rare(w, want === 1 ? 5 : 4)),
				})),
				r,
			)
				.slice(0, 6)
				.sort((a, b) => b.ws.length - a.ws.length);
			const unit = units[0];
			if (!unit || unit.ws.length < want) continue;
			const q = shuffle(unit.ws, r).slice(0, want);
			const right = truth.flatMap((t, j) => (q.every((w) => words[j].has(w)) ? [t.path] : []));
			out.push({
				id: `${kind}:${made}`,
				kind,
				q: q.join(" "),
				words: want,
				unit: unit.n,
				path: truth[i].path,
				want: right,
			});
			made++;
		}
	}
	return out;
};
