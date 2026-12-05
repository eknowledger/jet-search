import { describe, expect, it } from "vitest";
import { reverse } from "../../src/engine/terms";
import { mergeSortedSteps, reversedKeySteps, run, sortedOrder, unitKeySteps } from "../../src/files/engine/steps";
import { unitKeys } from "./keys";

/** A seeded random generator (mulberry32), so failures repeat. */
const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Letters whose code units differ in the high byte, the low byte or both, and pairs above U+FFFF. */
const LETTERS = ["a", "b", "ā", "ő", "ب", "ก", "中", "丁", "￿", "\u{20000}", "\u{1f600}", "\ud800", "\udc00"];
const words = (seed: number, n: number, max: number): string[] => {
	const r = rng(seed);
	const out = new Set<string>([""]);
	// Long shared beginnings, as a vocabulary has.
	const stems = Array.from({ length: 30 }, () => "stem".repeat(1 + Math.floor(r() * 4)));
	while (out.size < n) {
		let w = r() < 0.5 ? (stems[Math.floor(r() * stems.length)] as string) : "";
		for (let i = 0, k = Math.floor(r() * max); i < k; i++) w += LETTERS[Math.floor(r() * LETTERS.length)];
		out.add(w);
	}
	return [...out];
};
const byUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

describe("sorting by code units", () => {
	it("gives the order strings compare in, at once or in small steps", () => {
		for (const [seed, n, max] of [
			[1, 50, 3],
			[2, 3000, 6],
			[3, 20_000, 12],
		] as const) {
			const list = words(seed, n, max);
			const want = [...list].sort(byUnit);
			const once = run(sortedOrder(unitKeys(list), Number.MAX_SAFE_INTEGER));
			expect(Array.from(once, (i) => list[i])).toEqual(want);
			let steps = 0;
			const g = sortedOrder(unitKeys(list), 500);
			let x = g.next();
			for (; !x.done; x = g.next()) steps++;
			expect(Array.from(x.value, (i) => list[i])).toEqual(want);
			if (n > 1000) expect(steps).toBeGreaterThan(5);
		}
	});

	it("reverses keys as reversed strings, and sorts them as those", () => {
		const list = words(4, 5000, 8);
		const ids = Array.from(list, (_, i) => i);
		const keys = run(reversedKeySteps(unitKeys(list), ids, 1000));
		expect(run(reversedKeySteps(unitKeys(list), ids, 7))).toEqual(keys);
		expect(run(unitKeySteps(list, 7))).toEqual(unitKeys(list));
		list.forEach((w, i) => {
			const got = String.fromCharCode(...keys.units.subarray(keys.starts[i], keys.ends[i]));
			expect(got).toBe(reverse(w));
		});
		const order = run(sortedOrder(keys, 1000));
		expect(Array.from(order, (i) => reverse(list[i] as string))).toEqual(list.map(reverse).sort(byUnit));
	});

	it("merges sorted lists into the order of all their keys, each key once", () => {
		const list = words(5, 4000, 8);
		const keys = unitKeys(list);
		const all = Array.from(run(sortedOrder(keys, 1000)));
		const r = rng(6);
		for (const k of [0, 1, 2, 3, 4, 5, 7]) {
			// Each key in one list or more, or none; each list in key order.
			const lists = Array.from({ length: k }, () => all.filter(() => r() < 0.4));
			const want = all.filter((i) => lists.some((l) => l.includes(i)));
			const parts = lists.map((l) => Int32Array.from(l));
			expect(Array.from(run(mergeSortedSteps(keys, parts, 1 << 20)))).toEqual(want);
			expect(Array.from(run(mergeSortedSteps(keys, parts, 3)))).toEqual(want);
		}
	});
});
