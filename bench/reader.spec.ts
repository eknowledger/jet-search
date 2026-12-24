/**
 * What reading the search box's text costs, once per change of the text: searches of about 200 characters of each
 * shape, against 0, 12 and 100 scopes and 40 property keys, the context made once as the box would. The reader
 * alone, and with the line under the box and the query for today's engine.
 *   npm run bench:reader
 */
import { performance } from "node:perf_hooks";
import { hostPlan } from "../src/query/host-query";
import { readerContext, readSearch } from "../src/query/read";
import { sentence } from "../src/query/readout";
import type { ScopeName } from "../src/query/scopes";

const NAMES = ["Cobalt", "Amber Studio", "Moonbridge", "Hazel", "Atlas", "Nebula", "Kiosk", "Walnut"];
const MODES: ScopeName["mode"][] = ["auto", "suggest", "in-only"];
const scopesOf = (count: number): ScopeName[] =>
	Array.from({ length: count }, (_, i) => ({
		id: `s${i}`,
		name: i < NAMES.length ? (NAMES[i] as string) : `${NAMES[i % NAMES.length] as string} Project ${i}`,
		aliases: i % 5 === 0 ? [`alias-${i}`] : [],
		kind: i % 2 ? "Projects" : "Areas",
		mode: MODES[i % MODES.length] as ScopeName["mode"],
	}));
const keys = new Set(Array.from({ length: 40 }, (_, i) => (i === 0 ? "status" : `key${i}`)));

const fill = (s: string): string => {
	let out = s;
	while (out.length < 200) out = `${out} ${s}`;
	return out.slice(0, 200).replace(/\s+\S*$/u, "");
};
const SEARCHES: Array<[string, string]> = [
	["words", fill("kitchen invoice receipt floor tiles budget plan meeting notes summary")],
	[
		"pieces",
		fill(
			'kitchen #home status:draft edited:last week in:atlas tiles date after 2024 "floor tiles" -draft created:between 2026-01 and 2026-03 hazel budget',
		),
	],
	[
		"groups",
		fill(
			"(#home and kitchen) or (#cobalt status:draft) (invoice or receipt or bill) report (draft notes and summary)",
		),
	],
	["natural", fill("to be or not to be that is the question whether tis nobler in the mind to suffer")],
	[
		"names",
		fill(
			"cobalt plan amber studio tiles in:hazel budget atlas notes @moonbridge kiosk walnut report nebula invoice",
		),
	],
];

const med = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
/** Microseconds per call: the median of rounds of `n` calls each. */
const time = (fn: () => unknown, n = 2_000, rounds = 15): number => {
	for (let i = 0; i < n; i++) fn();
	const out: number[] = [];
	for (let r = 0; r < rounds; r++) {
		const t0 = performance.now();
		for (let i = 0; i < n; i++) fn();
		out.push(((performance.now() - t0) * 1000) / n);
	}
	return med(out);
};

for (const count of [0, 12, 100]) {
	const scopes = scopesOf(count);
	const ctx = readerContext({ known: (k) => keys.has(k.toLowerCase()), scopes, scopeJoin: "any" });
	console.log(`\n${count} scopes\nsearch    chars  tokens  read µs  +line+query µs`);
	for (const [name, text] of SEARCHES) {
		const r = readSearch(text, ctx);
		const read = time(() => readSearch(text, ctx));
		const all = time(() => {
			const x = readSearch(text, ctx);
			sentence(x);
			return hostPlan(x);
		});
		console.log(
			`${name.padEnd(9)} ${String(text.length).padStart(5)}  ${String(r.tokens.length).padStart(6)}  ${read.toFixed(1).padStart(7)}  ${all.toFixed(1).padStart(14)}`,
		);
	}
	const made = time(() => readerContext({ known: (k) => keys.has(k), scopes, scopeJoin: "any" }), 200);
	console.log(`context for ${count} scopes, made once: ${made.toFixed(1)} µs`);
}
