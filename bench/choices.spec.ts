/**
 * What either-or choices cost the engine per search, on vaults made from the demo vault's lines (recombined with a
 * fixed seed): plain words, today's chips (a word or a word, a filter or a word), and the choices full boolean
 * search adds (words with a filter's or a scope's notes, an or spread over a choice). `--today` runs only the
 * shapes the engine took before full boolean search, so the same file times an older build.
 *   npm run bench:choices -- demo-vault [sizes=1000,10000] [--today]
 */
import { performance } from "node:perf_hooks";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { parseQuery, withEitherPaths } from "../src/engine/query";
import { readNotes } from "./notes.spec";

const [dir, ...rest] = process.argv.slice(2);
if (!dir) throw new Error("usage: npm run bench:choices -- <demo-vault-dir> [sizes] [--today]");
const todayOnly = rest.includes("--today");
const sizesArg = rest.find((a) => !a.startsWith("--"));
const sizes = (sizesArg ?? "1000,10000").split(",").map(Number);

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

const seed = readNotes(dir);
const pool: string[] = [];
for (const n of seed)
	for (const line of n.text.split("\n")) if (line.trim().length > 25 && !line.startsWith("---")) pool.push(line);

const makeVault = (n: number): NoteInput[] => {
	const r = rng(n * 7919 + 1);
	const now = Date.now();
	return Array.from({ length: n }, (_, i) => {
		const body = Array.from({ length: 6 + Math.floor(r() * 20) }, () => pool[Math.floor(r() * pool.length)]);
		const path = `Notes/Note ${i}.md`;
		return {
			path,
			mtime: now - Math.floor(r() * 3e10),
			...fieldsFromMarkdown(path, `# Note ${i}\n\n${body.join("\n")}\n`),
		};
	});
};

/** Words in between 2 % and 20 % of the lines, so a choice keeps some notes and leaves many out. */
const words = (() => {
	const df = new Map<string, number>();
	for (const l of pool)
		for (const w of new Set(l.toLowerCase().match(/[a-z]{5,12}/g) ?? [])) df.set(w, (df.get(w) ?? 0) + 1);
	const lo = pool.length * 0.02;
	const hi = pool.length * 0.2;
	return [...df.entries()]
		.filter(([, c]) => c >= lo && c <= hi)
		.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
		.map(([w]) => w);
})();
const w = (i: number): string => words[i % words.length] as string;

type Choice = { text?: string; paths?: string[] };
type Shape = { name: string; today: boolean; make: (k: number) => { text: string; chips: Choice[][] } };

const run = (size: number): void => {
	const notes = makeVault(size);
	const e = new JetEngine();
	e.build(notes);
	const r = rng(size);
	/** A set of about this share of the notes, as a filter or a scope would keep. */
	const share = (s: number): string[] => notes.filter(() => r() < s).map((n) => n.path);
	const tagged = share(0.1);
	const scope = share(0.4);
	const shapes: Shape[] = [
		{ name: "words", today: true, make: (k) => ({ text: `${w(k)} ${w(k + 1)} `, chips: [] }) },
		{
			name: "a word or a word",
			today: true,
			make: (k) => ({ text: `${w(k)} `, chips: [[{ text: w(k + 1) }, { text: w(k + 2) }]] }),
		},
		{
			name: "a filter or a word",
			today: true,
			make: (k) => ({ text: `${w(k)} `, chips: [[{ paths: tagged }, { text: w(k + 1) }]] }),
		},
		{
			name: "words and a filter, or a word",
			today: false,
			make: (k) => ({ text: `${w(k)} `, chips: [[{ text: w(k + 1), paths: tagged }, { text: w(k + 2) }]] }),
		},
		{
			name: "words in a scope, or words",
			today: false,
			make: (k) => ({
				text: `${w(k)} `,
				chips: [[{ text: `${w(k + 1)} ${w(k + 2)}`, paths: scope }, { text: `${w(k + 3)} ${w(k + 4)}` }]],
			}),
		},
		{
			name: "x or (a (b or c)), spread",
			today: false,
			make: (k) => ({
				text: "",
				chips: [[{ text: w(k) }, { text: `${w(k + 1)} ${w(k + 2)}` }, { text: `${w(k + 1)} ${w(k + 3)}` }]],
			}),
		},
	];
	const N = 200;
	for (const shape of shapes) {
		if (todayOnly && !shape.today) continue;
		const qs = Array.from({ length: N }, (_, k) => shape.make(k * 5));
		const ask = (x: { text: string; chips: Choice[][] }): number => {
			const { q, sets } = withEitherPaths(parseQuery(x.text), x.chips);
			return e.query(q, { limit: 50, sets }).hits.length;
		};
		for (const x of qs.slice(0, 50)) ask(x);
		const times: number[] = [];
		let hits = 0;
		for (let round = 0; round < 3; round++)
			for (const x of qs) {
				const t = performance.now();
				hits += ask(x);
				times.push(performance.now() - t);
			}
		console.log(
			`${String(size).padStart(6)}  ${shape.name.padEnd(32)} ${pct(times, 50).toFixed(3).padStart(7)} ${pct(times, 95).toFixed(3).padStart(7)}  ${(hits / times.length).toFixed(1).padStart(5)}`,
		);
	}
};

console.log(" notes  shape                            p50 ms  p95 ms   hits");
for (const n of sizes) run(n);
