import { describe, expect, it } from "vitest";
import { parseQuery } from "../../src/engine/query";
import { DocEngine, type DocEngineState } from "../../src/files/engine/engine";
import {
	buildDocSegment,
	type DocFileInput,
	type DocMergePart,
	DocSegment,
	mergeDocSegments,
	mergeSteps,
} from "../../src/files/engine/segment";
import { defaultRegistry } from "../../src/files/readers/registry";
import { DocRouter } from "../../src/files/worker/router";
import { memoryDocStore } from "../../src/files/worker/store";
import { bytes } from "./segment-bytes";
import { corpus, rng } from "./corpus";

type Stored = DocEngineState["segments"][number];

/**
 * Work that gives way between its steps (a merge, the languages walk) while queries read the same
 * segments: what it writes is what it writes alone.
 */

const file = (fileId: number, terms: string[]): DocFileInput => ({
	fileId,
	kind: 1,
	mtime: 0,
	size: 0,
	count: 1,
	units: [{ n: 1, kind: 1, terms }],
});

/** A query's reads of a segment: terms at random, counts, lookups by key and by ending. */
const readAround = (seg: DocSegment, r: () => number): void => {
	if (!seg.termCount) return;
	const t = Math.floor(r() * seg.termCount);
	const term = seg.table.term(t);
	seg.table.df(t);
	seg.table.postingEnd(Math.floor(r() * seg.termCount));
	seg.table.lowerBound(term.slice(0, 2));
	for (const _ of seg.table.endingWith(term.slice(-1))) if (r() < 0.2) break;
};

describe("a merge between queries", () => {
	it("writes the bytes it writes alone when its parts are read between every step", () => {
		const a = DocSegment.of(buildDocSegment([file(1, ["a00", "b00", "c00", "d00"])]));
		const b = DocSegment.of(
			buildDocSegment([
				file(
					2,
					Array.from({ length: 40 }, (_, i) => `b${String(i + 1).padStart(2, "0")}`),
				),
			]),
		);
		const parts = (): DocMergePart[] => [
			{ seg: a, dead: null },
			{ seg: b, dead: null },
		];
		const alone = mergeDocSegments(parts());
		const g = mergeSteps(parts(), 1);
		let s = g.next();
		for (; !s.done; s = g.next()) b.table.term(39);
		expect(bytes(s.value)).toEqual(bytes(alone));
	});

	it("does so for two to five parts, some with dead files, read at random between steps", () => {
		const c = corpus(41, 200);
		for (const k of [2, 3, 4, 5]) {
			const per = Math.ceil(c.files.length / k);
			const segs = Array.from({ length: k }, (_, i) =>
				DocSegment.of(buildDocSegment(c.files.slice(i * per, (i + 1) * per))),
			);
			const parts = (): DocMergePart[] =>
				segs.map((seg, i) => ({
					seg,
					dead: i % 2 ? Uint8Array.from({ length: seg.fileCount }, (_, f) => f % 3) : null,
				}));
			const alone = mergeDocSegments(parts());
			const r = rng(k);
			const g = mergeSteps(parts(), 7);
			let s = g.next();
			for (; !s.done; s = g.next()) for (const seg of segs) readAround(seg, r);
			expect(bytes(s.value)).toEqual(bytes(alone));
		}
	});

	it("leaves an engine merged between keystrokes as one merged alone", () => {
		const c = corpus(42, 160);
		const make = (): DocEngine => {
			const e = new DocEngine();
			for (let i = 0; i < c.files.length; i += 40) e.add(c.files.slice(i, i + 40));
			return e;
		};
		const alone = make();
		alone.merge(true);
		const busy = make();
		const g = busy.mergeSteps(true, 3);
		const words = c.lex.latin.slice(0, 50);
		for (let n = 0; !g.next().done; n++) busy.query(parseQuery(words[n % words.length] as string), { limit: 5 });
		const [x] = busy.save().segments as [Stored];
		const [y] = alone.save().segments as [Stored];
		expect(bytes(x)).toEqual(bytes(y));
	});
});

describe("a router's merges between queries and the languages walk", () => {
	it("store the segments a quiet router stores", async () => {
		const enc = new TextEncoder();
		const vault = new Map<string, Uint8Array>();
		const r0 = rng(43);
		const letters = "αβγδεζηθικλμνξοπρστυφχψω";
		for (let i = 0; i < 60; i++) {
			const words = Array.from(
				{ length: 80 },
				() =>
					`${letters[Math.floor(r0() * 24)]}${letters[Math.floor(r0() * 24)]}${letters[Math.floor(r0() * 24)]}ω kiosk${Math.floor(r0() * 500)}`,
			);
			vault.set(`Docs/f${i}.txt`, enc.encode(words.join(" ")));
		}
		const items = () =>
			[...vault].map(([path, b], i) => ({ path, size: b.length, mtime: 1000 + i, url: `vault://${path}` }));
		const fetch = (url: string): Promise<Uint8Array> =>
			Promise.resolve((vault.get(url.slice("vault://".length)) as Uint8Array).slice());
		const run = async (busy: boolean): Promise<Uint8Array[]> => {
			const store = memoryDocStore();
			let r: DocRouter | null = null;
			let n = 0;
			let walking = false;
			r = new DocRouter({
				store,
				registry: defaultRegistry(),
				fetch,
				batchFiles: 4,
				chunk: 5,
				budgetMs: 0,
				yieldNow: () => {
					if (busy && r) {
						r.query(`kiosk${n++ % 500}`);
						// A walk at a time: the walk gives way through here too.
						if (!walking) {
							walking = true;
							void r.langs().finally(() => (walking = false));
						}
					}
					return Promise.resolve();
				},
			});
			await r.diff(items(), true);
			await r.idle();
			return r.engine.save().segments.map(bytes);
		};
		const quiet = await run(false);
		const busy = await run(true);
		expect(busy.length).toBeGreaterThan(0);
		expect(busy).toEqual(quiet);
	});
});
