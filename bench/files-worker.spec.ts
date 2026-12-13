/**
 * How long a files query waits while the doc worker builds: the router reads and indexes a vault of
 * generated text files (in steps of at most 2 ms), and a query arrives every 7 ms on the same thread.
 * A query's latency is from when it was due to when its answer is ready: the step it waited behind,
 * plus its own run.
 *   node scripts/bench.mjs files-worker [files] [--index index.bin] [--out file.json]
 * `--index` loads a saved files index first (bench/files.spec.ts --save), so queries run on a large index.
 */
import { writeFileSync } from "node:fs";
import { DocSegment } from "../src/files/engine/segment";
import { defaultRegistry } from "../src/files/readers/registry";
import { DOC_INDEX_VERSION, DocRouter } from "../src/files/worker/router";
import { memoryDocStore } from "../src/files/worker/store";
import { loadIndex } from "./saved-index.spec";

const args = process.argv.slice(2);
const at = (f: string): string | undefined => {
	const i = args.indexOf(f);
	return i >= 0 ? args[i + 1] : undefined;
};
const count = Number(args.find((a) => /^\d+$/.test(a)) ?? 2000);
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
const r = rng(3);
const syl = ["ka", "lo", "mi", "ren", "tu", "sa", "vel", "no", "dri", "pa", "zo", "quin", "ber", "ta", "lu"];
const vocab = Array.from({ length: 20_000 }, () => {
	let w = "";
	for (let i = 0, n = 2 + Math.floor(r() * 3); i < n; i++) w += syl[Math.floor(r() * syl.length)];
	return w;
});
const word = (): string => vocab[Math.floor(vocab.length * r() ** 2)] as string;
const enc = new TextEncoder();
const files = new Map<string, Uint8Array>();
let bytes = 0;
for (let i = 0; i < count; i++) {
	const words = 500 + Math.floor(r() * 6000);
	const kind = i % 5;
	const text = Array.from({ length: words }, word).join(kind === 2 ? "," : " ");
	const body =
		kind === 3
			? JSON.stringify({ title: word(), body: text })
			: kind === 2
				? `a,b,c\n${text.replace(/((?:[^,]*,){6})/g, "$1\n")}`
				: text;
	const ext =
		["txt", "md2", "csv", "json", "ts"][kind] === "md2"
			? "log"
			: (["txt", "log", "csv", "json", "ts"][kind] as string);
	const b = enc.encode(body);
	bytes += b.length;
	files.set(`Files/f${i}.${ext}`, b);
}
const store = memoryDocStore();
const saved = at("--index");
if (saved) {
	const index = loadIndex(saved);
	store.segments.set(1, index.head);
	store.postings.set(1, index.postings);
	store.manifest = { version: DOC_INDEX_VERSION, segments: [1], dead: [[]], nextFile: 10_000_000, nextSegment: 2 };
	// Rows for the loaded files, as a real index has (else they count as orphans and are dropped).
	const seg = DocSegment.of(index);
	for (let f = 0; f < seg.fileCount; f++) {
		const id = seg.fileId[f] as number;
		store.files.set(id, {
			id,
			path: `Loaded/${id}.txt`,
			size: 1,
			mtime: 1,
			state: "indexed",
			attempts: 0,
			signature: "x",
			kind: 1,
		});
	}
}
const router = new DocRouter({
	store,
	registry: defaultRegistry(),
	fetch: (url) => Promise.resolve(files.get(url) as Uint8Array),
	yieldNow: () => new Promise((res) => setTimeout(res, 0)),
});
await router.open();
const items = [...files].map(([path, b], i) => ({ path, size: b.length, mtime: i, url: path }));
// The loaded files are still in the vault, unchanged.
for (const row of store.files.values()) items.push({ path: row.path, size: row.size, mtime: row.mtime, url: row.path });
const queries = Array.from({ length: 200 }, (_, i) =>
	i % 3 === 0 ? `${word()} ${word().slice(0, 3)}` : `${word()} ${word()} `,
);
const latencies: number[] = [];
const own: number[] = [];
let k = 0;
let building = true;
const t0 = performance.now();
const tick = (): void => {
	if (!building) return;
	const due = performance.now();
	setTimeout(() => {
		const start = performance.now();
		router.query(queries[k++ % queries.length] as string, { limit: 20 });
		const end = performance.now();
		latencies.push(end - due - 7);
		own.push(end - start);
		tick();
	}, 7);
};
tick();
await router.diff(items, true);
await router.idle();
building = false;
const buildMs = performance.now() - t0;
const stats = router.stats();
const result = {
	files: count,
	MB: +(bytes / 1048576).toFixed(1),
	preloadedIndex: !!saved,
	buildMs: Math.round(buildMs),
	indexed: stats.indexed,
	segments: stats.segments,
	queries: latencies.length,
	waitPlusQuery: {
		p50: +pct(latencies, 50).toFixed(2),
		p95: +pct(latencies, 95).toFixed(2),
		max: +Math.max(...latencies).toFixed(2),
	},
	queryOnly: { p50: +pct(own, 50).toFixed(2), p95: +pct(own, 95).toFixed(2) },
};
console.log(JSON.stringify(result, null, 2));
const out = at("--out");
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
