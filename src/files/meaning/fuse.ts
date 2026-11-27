/**
 * Words and meaning, fused by score: each route's score is turned into how far it stands above its
 * whole population (z = (score - mean) / spread), over every file, then the two are added. Ranks are
 * not fused (a weak meaning list would outvote a strong words list). Words: every file the words reach
 * has its score, the others 0; meaning: every file with vectors has its closest block, a file without
 * vectors yet stands at the mean. Pure.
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
	meaning: { score: number; z: number; page: number; block: number } | null;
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
	opts: { weight?: number; allow?: (fileId: number) => boolean } = {},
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
	const out = new Map<number, Fused>();
	const add = (fileId: number): void => {
		if (out.has(fileId) || (opts.allow && !opts.allow(fileId))) return;
		const ws = words.scores.get(fileId) ?? 0;
		const c = scan.of(fileId);
		const wz = (ws - mw) / sw;
		const mz = c ? (c.score - scan.mean) / sm : 0;
		out.set(fileId, {
			fileId,
			score: wz + w * mz,
			words: ws,
			wordsZ: wz,
			meaning: c ? { score: c.score, z: mz, page: c.page, block: c.block } : null,
			by: ws > 0 ? (c && mz > 0 ? "both" : "words") : "meaning",
		});
	};
	for (const id of words.scores.keys()) add(id);
	// A file the words do not reach scores (0 - mean) / spread + its meaning: the closest ones are enough.
	for (const c of scan.top) add(c.fileId);
	return [...out.values()].sort((a, b) => b.score - a.score || a.fileId - b.fileId).slice(0, limit);
};
