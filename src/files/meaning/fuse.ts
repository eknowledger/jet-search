/**
 * Words and meaning, fused by score: each route's score is turned into how far it stands above its
 * whole population (z = (score - mean) / spread), over every file, then the two are added. Ranks are
 * not fused (a weak meaning list would outvote a strong words list). Words: every file the words reach
 * has its score from the words it has (a page that misses a word of the question is not cut further:
 * a question in other words misses some), the others 0; meaning: every file with vectors has its
 * closest block, a file without vectors yet stands at the mean. Pure.
 */
import type { Scan } from "./plane";

/** Meaning's share of the fused score. */
export const MEANING_WEIGHT = 1;

/** How a fused hit was found: words only, meaning only (no word of the search), or both. */
export type FoundBy = "words" | "meaning" | "both";

export type Fused = {
	fileId: number;
	score: number;
	/** The words' score (0: no word of the search) and z. */
	words: number;
	wordsZ: number;
	/** The meaning's closeness (cosine) and z, and where; null: the file has no vectors yet. */
	meaning: { score: number; z: number; page: number; block: number; ofBlocks: number } | null;
	by: FoundBy;
};

export type WordScores = {
	/** Files in the index (the words' population). */
	files: number;
	/** Each reached file's score. */
	scores: ReadonlyMap<number, number>;
};

export const fuse = (
	words: WordScores,
	scan: Scan,
	limit: number,
	/**
	 * `group`: a file's group by the pins and lower ranks (0 pinned, 1 the rest, 2 lower), ranked first. A
	 * pin counts only for a file the words found: every file is near a question in some measure, so a pin
	 * never adds one by meaning alone.
	 */
	opts: { weight?: number; allow?: (fileId: number) => boolean; group?: (fileId: number) => number } = {},
): Fused[] => {
	const w = opts.weight ?? MEANING_WEIGHT;
	const N = Math.max(1, words.files, words.scores.size);
	let sum = 0;
	let sum2 = 0;
	for (const s of words.scores.values()) {
		sum += s;
		sum2 += s * s;
	}
	const mw = sum / N;
	const sw = Math.sqrt(Math.max(0, sum2 / N - mw * mw)) || 1;
	const sm = scan.sd || 1;
	const closeness = scan.scoreOf ?? ((id: number) => scan.of(id)?.score);
	// The best `limit`, kept sorted (worst last); only they are looked at in full.
	const top: Array<{ id: number; score: number; g: number }> = [];
	const seen = new Set<number>();
	const group = opts.group;
	const consider = (id: number): void => {
		if (seen.has(id)) return;
		seen.add(id);
		const ws = words.scores.get(id) ?? 0;
		const c = closeness(id);
		const score = (ws - mw) / sw + (c === undefined ? 0 : (w * (c - scan.mean)) / sm);
		const g0 = group ? group(id) : 1;
		const g = g0 === 0 && !words.scores.has(id) ? 1 : g0;
		const worst = top[top.length - 1];
		if (
			top.length >= limit &&
			worst &&
			(g !== worst.g ? g > worst.g : score < worst.score || (score === worst.score && id > worst.id))
		)
			return;
		if (opts.allow && !opts.allow(id)) return;
		let i = top.length;
		while (i > 0) {
			const x = top[i - 1] as { id: number; score: number; g: number };
			if (x.g !== g ? x.g < g : x.score > score || (x.score === score && x.id < id)) break;
			i--;
		}
		top.splice(i, 0, { id, score, g });
		if (top.length > limit) top.pop();
	};
	for (const id of words.scores.keys()) consider(id);
	// A file the words do not reach scores (0 - mean) / spread + its meaning: the closest ones are enough.
	for (const c of scan.top) consider(c.fileId);
	return top.map(({ id, score }): Fused => {
		const ws = words.scores.get(id) ?? 0;
		const c = scan.of(id);
		const mz = c ? (c.score - scan.mean) / sm : 0;
		return {
			fileId: id,
			score,
			words: ws,
			wordsZ: (ws - mw) / sw,
			meaning: c ? { score: c.score, z: mz, page: c.page, block: c.block, ofBlocks: c.ofBlocks } : null,
			by: ws > 0 ? (c && mz > 0 ? "both" : "words") : "meaning",
		};
	});
};
