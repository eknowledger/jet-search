/**
 * The files engine at scale: build in batches, merge (all, and four small segments as the worker merges
 * them), size, query speed by class, ranking parity with the notes engine and known-item finds. Pages are
 * cut from a token stream as long PDFs are: files of a log-normal page count (mean 25), pages of about 420
 * tokens.
 *   node scripts/bench.mjs files [tokens] [--verify] [--parity] [--out file.json] [--save index] [--index index]
 * With JET_FILES_CORPUS set to a folder holding tokens.u32 (term ids), vocab.txt (one term per line)
 * and sources.json ([[start, end], ...] per source text), the text is real; without it, invented words
 * with a Zipf-like spread stand in.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import type { Query } from "../src/engine/query";
import { DocEngine } from "../src/files/engine/engine";
import {
	buildDocSegment,
	type DocFileInput,
	DocSegment,
	mergeDocSegments,
	type SegmentBytes,
	UnitKind,
} from "../src/files/engine/segment";
import { loadIndex, saveIndex } from "./saved-index.spec";

const args = process.argv.slice(2);
const target = Number(args.find((a) => /^\d+$/.test(a)) ?? 10_000_000);
const flag = (f: string): boolean => args.includes(f);
const gc = (): void => (globalThis as { gc?: () => void }).gc?.();
const now = (): number => performance.now();
const mib = (b: number): number => +(b / 1048576).toFixed(1);
const rng = (seed: number) => () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pct = (xs: number[], p: number): number => {
	const s = [...xs].sort((a, b) => a - b);
	return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};
const r3 = (x: number): number => +x.toFixed(3);

type Corpus = { tokens: Uint32Array; vocab: string[]; sources: Array<[number, number]> };

const loadCorpus = (dir: string): Corpus => {
	const raw = readFileSync(join(dir, "tokens.u32"));
	const tokens = new Uint32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
	const vocab = readFileSync(join(dir, "vocab.txt"), "utf8").split("\n");
	const sources = (JSON.parse(readFileSync(join(dir, "sources.json"), "utf8")) as Array<[number, number]>).map(
		([a, b]): [number, number] => [a, b],
	);
	return { tokens, vocab, sources };
};

/** Invented words, drawn so a few are very common and most are rare (as in real text). */
const synthetic = (tokens: number): Corpus => {
	const r = rng(5);
	const syl = ["ka", "lo", "mi", "ren", "tu", "sa", "vel", "no", "dri", "pa", "zo", "quin", "ber", "ta", "lu", "ex"];
	const vocab: string[] = [];
	const seen = new Set<string>();
	const V = Math.round(Math.min(1_200_000, 40 * Math.sqrt(tokens) * 5));
	// Words of 1 to 6 syllables: room for 17.9 M different words. With 4 there were only 69,904, so any size
	// past about 120,000 tokens asked for more words than could exist and never finished.
	while (vocab.length < V) {
		let w = "";
		const n = 1 + Math.floor(r() * 6);
		for (let i = 0; i < n; i++) w += syl[Math.floor(r() * syl.length)];
		if (w.length > 1 && !seen.has(w)) {
			seen.add(w);
			vocab.push(w);
		}
	}
	const t = new Uint32Array(tokens);
	for (let i = 0; i < tokens; i++) t[i] = Math.min(V - 1, Math.floor(Math.exp(r() * Math.log(V + 1)) - 1));
	const sources: Array<[number, number]> = [];
	for (let a = 0; a < tokens; a += 50_000) sources.push([a, Math.min(tokens, a + 50_000)]);
	return { tokens: t, vocab, sources };
};

/** Files: sources shuffled, then cut into files of log-normal page counts and pages of about 420 tokens. */
const makeFiles = (c: Corpus, size: number): { T: Uint32Array; files: Int32Array[] } => {
	const r = rng(1);
	const order = c.sources.map((_, i) => i);
	for (let i = order.length - 1; i > 0; i--) {
		const j = Math.floor(r() * (i + 1));
		[order[i], order[j]] = [order[j] as number, order[i] as number];
	}
	const T = new Uint32Array(size + 200_000);
	let n = 0;
	for (const si of order) {
		const [a, b] = c.sources[si] as [number, number];
		if (n + (b - a) > T.length) break;
		T.set(c.tokens.subarray(a, b), n);
		n += b - a;
		if (n >= size) break;
	}
	const gauss = (): number => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
	const mu = Math.log(25) - 0.5;
	const files: Int32Array[] = [];
	let pos = 0;
	while (pos < n) {
		const pages = Math.max(1, Math.min(600, Math.round(Math.exp(mu + gauss()))));
		const starts = [pos];
		for (let p = 0; p < pages && pos < n; p++) {
			pos = Math.min(n, pos + Math.max(40, Math.round(420 + 150 * gauss())));
			starts.push(pos);
		}
		files.push(Int32Array.from(starts));
	}
	return { T: T.subarray(0, n), files };
};

const corpusDir = process.env.JET_FILES_CORPUS;
const t0 = now();
const corpus = corpusDir ? loadCorpus(corpusDir) : synthetic(target);
const { T, files } = makeFiles(corpus, target);
const { vocab } = corpus;
const units = files.reduce((a, f) => a + f.length - 1, 0);
console.log(
	`text: ${corpusDir ? "corpus" : "synthetic"}, ${T.length} tokens, ${files.length} files, ${units} pages (${(now() - t0).toFixed(0)} ms)`,
);

const fileInput = (f: number): DocFileInput => {
	const starts = files[f] as Int32Array;
	const list: DocFileInput["units"][number][] = [];
	// A meta unit as a title gives: a few words of the first page.
	const a = starts[0] as number;
	list.push({
		n: 0,
		kind: UnitKind.meta,
		terms: Array.from(T.subarray(a, Math.min(a + 4, starts[1] as number)), (t) => vocab[t] as string),
	});
	for (let p = 0; p + 1 < starts.length; p++)
		list.push({
			n: p + 1,
			kind: UnitKind.body,
			terms: Array.from(T.subarray(starts[p] as number, starts[p + 1] as number), (t) => vocab[t] as string),
		});
	return { fileId: f, kind: 1, mtime: f, size: 1000, count: starts.length - 1, units: list };
};

/** Whether two byte arrays hold the same bytes. */
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

const at = (f: string): string | undefined => {
	const i = args.indexOf(f);
	return i >= 0 ? args[i + 1] : undefined;
};
// Build in batches of about a million tokens, as the worker would, then merge (or load a saved index: --index file).
const result: Record<string, unknown> = {
	tokens: T.length,
	files: files.length,
	pages: units,
	corpus: corpusDir ? "corpus" : "synthetic",
};
gc();
const segs: SegmentBytes[] = [];
let batch: DocFileInput[] = [];
let batchTokens = 0;
let buildMs = 0;
for (let f = 0; f < files.length && !at("--index"); f++) {
	const fi = fileInput(f);
	batch.push(fi);
	batchTokens += (files[f]?.at(-1) as number) - (files[f]?.[0] as number);
	if (batchTokens >= 1_000_000 || f === files.length - 1) {
		const s = now();
		segs.push(buildDocSegment(batch));
		buildMs += now() - s;
		batch = [];
		batchTokens = 0;
	}
}
gc();
let s = now();
const saved = at("--index");
const merged = saved ? loadIndex(saved) : mergeDocSegments(segs.map((b) => ({ seg: DocSegment.of(b), dead: null })));
const mergeMs = now() - s;
// The merge the worker does most: its small segments, four at a time.
gc();
s = now();
if (segs.length >= 4) mergeDocSegments(segs.slice(0, 4).map((b) => ({ seg: DocSegment.of(b), dead: null })));
const merge4Ms = segs.length >= 4 ? now() - s : 0;
const saveTo = at("--save");
if (saveTo) saveIndex(saveTo, merged);
const seg = DocSegment.of(merged);
result.build = {
	segments: segs.length,
	buildMs: Math.round(buildMs),
	mergeMs: Math.round(mergeMs),
	merge4Ms: Math.round(merge4Ms),
};
result.size = {
	MiB: mib(merged.head.byteLength + merged.postings.byteLength),
	postingsMiB: mib(seg.postings.byteLength),
	terms: seg.termCount,
	units: seg.unitCount,
};
console.log("build", result.build, "size", result.size);
segs.length = 0;
if (flag("--verify")) {
	gc();
	s = now();
	const whole = buildDocSegment(Array.from({ length: files.length }, (_, f) => fileInput(f)));
	const same =
		sameBytes(new Uint8Array(whole.head), new Uint8Array(merged.head)) &&
		sameBytes(whole.postings, merged.postings);
	result.verify = { mergeIdenticalToBuild: same, wholeBuildMs: Math.round(now() - s) };
	console.log("verify", result.verify);
}

const engine = new DocEngine();
engine.load({ segments: [{ head: seg.buffer, postings: seg.postings }], dead: [[]] });
const q = (words: string[], lastIsPrefix = false): Query => ({ words, excluded: [], phrases: [], lastIsPrefix });
s = now();
engine.query(q([vocab[corpus.tokens[0] as number] as string]));
result.firstQueryMs = Math.round(now() - s);

// Query classes. Every class's queries run once untimed first (else the first class timed pays for the
// engine's warm-up), then each query is timed 5 times: its own cost is the best run; all runs also count.
const r = rng(7);
// The terms as strings, to pick queries from (the engine reads them from the bytes).
const terms = Array.from({ length: seg.termCount }, (_, t) => seg.table.term(t));
const df = Uint32Array.from(terms, (_, t) => seg.table.df(t));
const byDf = Array.from({ length: terms.length }, (_, i) => i).sort((a, b) => (df[b] as number) - (df[a] as number));
const U = seg.unitCount;
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
const mid = byDf.filter((t) => (df[t] as number) >= 0.03 * U && (df[t] as number) <= 0.3 * U);
const rare = byDf.filter((t) => (df[t] as number) >= 1 && (df[t] as number) <= 3 && (terms[t] as string).length >= 5);
const common = byDf.slice(0, 50);
const word = (t: number): string => terms[t] as string;
const pageWords = (n: number): string[] => {
	const f = Math.floor(r() * files.length);
	const st = files[f] as Int32Array;
	const p = Math.floor(r() * (st.length - 1));
	const out: string[] = [];
	for (let k = 0; k < 50 && out.length < n; k++) {
		const w = vocab[
			T[(st[p] as number) + Math.floor(r() * ((st[p + 1] as number) - (st[p] as number)))] as number
		] as string;
		if (w.length >= 3 && !out.includes(w)) out.push(w);
	}
	return out;
};
const typo = (w: string): string => {
	const i = 1 + Math.floor(r() * (w.length - 1));
	return w.slice(0, i) + (w[i] === "x" ? "q" : "x") + w.slice(i + 1);
};
const N = 60;
const classes: Record<string, () => Query> = {
	"one word, df 3 to 30%": () => q([word(pick(mid))]),
	"the of and": () => q(byDf.slice(0, 3).map(word)),
	"one rare word": () => q([word(pick(rare))]),
	"two words from one page": () => q(pageWords(2)),
	"three words from one page": () => q(pageWords(3)),
	"common + mid + rare": () => q([word(pick(common)), word(pick(mid)), word(pick(rare))]),
	"prefix of the last word (3 letters)": () => {
		const [a, b] = pageWords(2);
		return q([a as string, (b as string).slice(0, 3)], true);
	},
	"word + 2-letter prefix": () => q([pageWords(1)[0] as string, word(pick(common)).slice(0, 2)], true),
	"typo (word absent)": () => {
		let w = "";
		for (let k = 0; k < 20; k++) {
			w = typo(word(pick(mid)));
			if (terms.indexOf(w) < 0) break;
		}
		return q([w]);
	},
	"absent word": () => q([`zq${Math.floor(r() * 1e9).toString(36)}x`]),
};
const speed: Record<string, { p50: number; p95: number; allP95: number }> = {};
let worst = 0;
const sets = Object.entries(classes).map(([name, make]) => [name, Array.from({ length: N }, make)] as const);
for (const [, queries] of sets) for (const query of queries) engine.query(query, { limit: 50 });
for (const [name, queries] of sets) {
	const best: number[] = [];
	const all: number[] = [];
	for (const query of queries) {
		let b = Infinity;
		for (let rep = 0; rep < 5; rep++) {
			const a = now();
			engine.query(query, { limit: 50 });
			const ms = now() - a;
			all.push(ms);
			b = Math.min(b, ms);
		}
		best.push(b);
	}
	speed[name] = { p50: r3(pct(best, 50)), p95: r3(pct(best, 95)), allP95: r3(pct(all, 95)) };
	worst = Math.max(worst, pct(best, 95));
	console.log(name.padEnd(38), speed[name]);
}
result.speed = speed;
result.worstP95 = r3(worst);

// Known items: three words from one page of a file (same page), or one from each of three pages (spread).
const known = (spread: boolean): { top1: number; top3: number; n: number } => {
	let top1 = 0;
	let top3 = 0;
	let n = 0;
	for (let k = 0; k < 300; k++) {
		const f = Math.floor(r() * files.length);
		const st = files[f] as Int32Array;
		if (spread && st.length < 4) continue;
		const pages = spread
			? [0, 1, 2].map(() => Math.floor(r() * (st.length - 1)))
			: [Math.floor(r() * (st.length - 1))];
		const words: string[] = [];
		for (let i = 0; i < 3; i++) {
			const p = pages[spread ? i : 0] as number;
			for (let tries = 0; tries < 40; tries++) {
				const t = T[
					(st[p] as number) + Math.floor(r() * ((st[p + 1] as number) - (st[p] as number)))
				] as number;
				const w = vocab[t] as string;
				const at = terms.indexOf(w);
				// A word fairly rare across pages, as a person remembers one.
				if (w.length >= 4 && at >= 0 && (df[at] as number) < 0.01 * U && !words.includes(w)) {
					words.push(w);
					break;
				}
			}
		}
		if (words.length < 3) continue;
		n++;
		const hits = engine.query(q(words), { limit: 3 }).hits.map((h) => h.fileId);
		if (hits[0] === f) top1++;
		if (hits.includes(f)) top3++;
	}
	return { top1: r3(top1 / Math.max(1, n)), top3: r3(top3 / Math.max(1, n)), n };
};
result.knownItem = { samePage: known(false), spread: known(true) };
console.log("known item", result.knownItem);

if (flag("--parity")) {
	// Pages as notes in Jet's engine against pages as one-page files here: the same body ranking.
	const P = Math.min(units, 25_000);
	const pageTerms: string[][] = [];
	for (const st of files) {
		for (let p = 0; p + 1 < st.length && pageTerms.length < P; p++)
			pageTerms.push(Array.from(T.subarray(st[p] as number, st[p + 1] as number), (t) => vocab[t] as string));
		if (pageTerms.length >= P) break;
	}
	const empty = fieldsFromMarkdown("x.md", "").fields;
	const notes: NoteInput[] = pageTerms.map((body, i) => ({
		path: `p/${i}.md`,
		mtime: 0,
		fields: { ...empty, body },
		linkTargets: [],
	}));
	const jet = new JetEngine();
	jet.configure({ stemming: [] });
	jet.build(notes);
	const docs = new DocEngine();
	docs.add(
		pageTerms.map((t, i) => ({
			fileId: i,
			kind: 1,
			mtime: 0,
			size: 0,
			count: 1,
			units: [{ n: 1, kind: UnitKind.body, terms: t }],
		})),
	);
	const overlap: Record<string, number> = {};
	for (const n of [2, 3]) {
		let same = 0;
		let total = 0;
		for (let k = 0; k < 150; k++) {
			const body = pageTerms[Math.floor(r() * pageTerms.length)] as string[];
			const words = [...new Set(Array.from({ length: n }, () => body[Math.floor(r() * body.length)] as string))];
			const a = jet.query(q(words), { limit: 10, now: 0 }).hits.map((h) => Number(h.path.slice(2, -3)));
			const b = new Set(docs.query(q(words), { limit: 10 }).hits.map((h) => h.fileId));
			same += a.filter((x) => b.has(x)).length;
			total += a.length;
		}
		overlap[`${n} words`] = r3(same / Math.max(1, total));
	}
	result.parity = { pages: P, top10Overlap: overlap };
	console.log("parity", result.parity);
}

result.gates = {
	sizeUnder70MiB: (result.size as { MiB: number }).MiB <= 70,
	p95Under10ms: worst < 10,
	...(result.verify
		? { mergeIdenticalToBuild: (result.verify as { mergeIdenticalToBuild: boolean }).mergeIdenticalToBuild }
		: {}),
};
console.log("gates", result.gates);
const out = at("--out");
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
