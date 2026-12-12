import { describe, expect, it } from "vitest";
import type { StemLanguage } from "../../src/engine/stem";
import { DocEngine, type DocQueryOptions } from "../../src/files/engine/engine";
import type { DocFileInput } from "../../src/files/engine/segment";
import { corpus, digest, searches } from "./corpus";

/**
 * What searches find, pinned: generated files in many scripts, searched in every way the engine answers,
 * each answer (files, scores, pages, terms) kept as a digest. A change to how the index is stored must
 * leave every digest as it is; a change to ranking updates them on purpose.
 */

const c = corpus(11, 260);
const list = searches(c, 12);

/** Other options on some searches: any word, kinds, an allow list, one page, every file reached. */
const variants: Array<[string, (q: number) => DocQueryOptions]> = [
	["", () => ({ limit: 20 })],
	["any word", () => ({ limit: 20, anyWord: true })],
	["kinds", () => ({ limit: 20, kinds: new Set([1, 3]) })],
	["allowed", () => ({ limit: 20, allow: (id: number) => id % 3 !== 0, pages: 1 })],
];

const answers = (e: DocEngine): Record<string, string> => {
	const out: Record<string, string> = {};
	list.forEach((s, i) => {
		const [name, opts] = variants[i % 7 === 0 ? 1 + ((i / 7) % 3) : 0] as [string, (q: number) => DocQueryOptions];
		const each: Array<[number, number, number]> = [];
		const r = e.query(s.q, { ...opts(i), ...(i % 5 === 0 ? { each: (f, sc, m) => each.push([f, sc, m]) } : {}) });
		out[`${i} ${s.label}${name ? `, ${name}` : ""}`] = digest([r, each]);
	});
	return out;
};

/** A file of another file's pages under its id: a file read again. */
const reread = (f: DocFileInput, from: DocFileInput): DocFileInput => ({
	...from,
	fileId: f.fileId,
	mtime: f.mtime + 1,
});

/** The corpus in batches of 40, then some files read again and some deleted: segments with dead files. */
const batched = (stemming: readonly StemLanguage[]): DocEngine => {
	const e = new DocEngine();
	e.configure({ stemming });
	for (let i = 0; i < c.files.length; i += 40) e.add(c.files.slice(i, i + 40));
	const again = c.files.filter((_, i) => i % 17 === 3);
	e.add(again.map((f, i) => reread(f, c.files[(i * 31) % c.files.length] as DocFileInput)));
	for (const f of c.files.filter((_, i) => i % 23 === 5)) e.delete(f.fileId);
	return e;
};

describe("files search results", () => {
	it("are the same for one segment", () => {
		const e = new DocEngine();
		e.add(c.files);
		expect(answers(e)).toMatchSnapshot();
	});

	for (const stemming of [[], ["en"], ["en", "de", "ar", "fr"]] as StemLanguage[][]) {
		const config = stemming.length ? stemming.join(" ") : "no word forms";
		it(`are the same over segments with dead files (${config})`, () => {
			expect(answers(batched(stemming))).toMatchSnapshot();
		});

		it(`are the same once every segment is merged (${config})`, () => {
			const e = batched(stemming);
			e.merge(true);
			expect(e.shape.segments).toBe(1);
			expect(answers(e)).toMatchSnapshot();
		});
	}

	it("are the same once the small segments are merged, and after a save and load", () => {
		const e = batched([]);
		e.merge();
		const loaded = new DocEngine();
		loaded.load(e.save());
		const a = answers(e);
		expect(answers(loaded)).toEqual(a);
		expect(a).toMatchSnapshot();
	});
});
