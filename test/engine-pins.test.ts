import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { parseQuery } from "../src/engine/query";
import { Ranks } from "../src/pins/ranks";

const note = (path: string, text: string, mtime = 0): NoteInput => ({ path, mtime, ...fieldsFromMarkdown(path, text) });

/**
 * 100 notes about a house (the more often the word comes, the better they rank), an archive of 40 that
 * rank above them all, a note that only mentions it, and notes about other things.
 */
const vault = (): NoteInput[] => [
	...Array.from({ length: 100 }, (_, i) =>
		note(`Areas/Note ${String(i).padStart(3, "0")}.md`, `${"house ".repeat(100 - i)}${"garden ".repeat(i + 1)}`),
	),
	...Array.from({ length: 40 }, (_, i) =>
		note(`Archive/Old ${i}.md`, `${"house ".repeat(140 + i)}${"cellar ".repeat(2)}`),
	),
	...Array.from({ length: 300 }, (_, i) => note(`Other/Note ${i}.md`, `Tea, a walk and a bus ${i}.`)),
	note("Areas/Home/Things to fix.md", `The boiler, and the house roof. ${"Tiles and paint. ".repeat(80)}`),
];
const engine = (notes = vault()): JetEngine => {
	const e = new JetEngine();
	e.build(notes);
	return e;
};
const ranks = (lists: { pinned?: string[]; notes?: string[]; folders?: string[] }): Ranks =>
	Ranks.of({ pinned: [], notes: [], folders: [], ...lists }) as Ranks;
const rankOf = (r: Ranks) => (p: string) => r.group(p);
const paths = (e: JetEngine, q: string, opts: { limit?: number; rank?: (p: string) => number } = {}): string[] =>
	e
		.query(parseQuery(q), { now: 0, limit: opts.limit ?? 50, ...(opts.rank ? { rank: opts.rank } : {}) })
		.hits.map((h) => h.path);

describe("pins and lower ranks in the engine", () => {
	it("lists a pinned note first even when it ranks far below the cut", () => {
		const e = engine();
		const plain = paths(e, "house", { limit: 200 });
		const far = "Areas/Home/Things to fix.md";
		expect(plain.indexOf(far)).toBeGreaterThan(50);
		const r = rankOf(ranks({ pinned: [far] }));
		expect(paths(e, "house", { rank: r })[0]).toBe(far);
	});

	it("never adds a pinned note that does not hold the words", () => {
		const e = engine();
		const r = rankOf(ranks({ pinned: ["Areas/Note 000.md"] }));
		expect(paths(e, "boiler", { rank: r })).toEqual(["Areas/Home/Things to fix.md"]);
	});

	it("keeps a big lowered folder from pushing the other notes out, in their order among themselves", () => {
		const e = engine();
		const plain = paths(e, "house", { limit: 200 });
		const r = rankOf(ranks({ folders: ["Archive"] }));
		const low = paths(e, "house", { rank: r, limit: 200 });
		const archive = plain.filter((p) => p.startsWith("Archive/"));
		const rest = plain.filter((p) => !p.startsWith("Archive/"));
		expect(low).toEqual([...rest, ...archive]);
		// The first 50: none of the archive's notes, which plainly come first.
		expect(plain.slice(0, 40).every((p) => p.startsWith("Archive/"))).toBe(true);
		expect(paths(e, "house", { rank: r }).some((p) => p.startsWith("Archive/"))).toBe(false);
	});

	it("puts a pinned note in a lowered folder first, and a note lowered by itself last", () => {
		const e = engine();
		const r = rankOf(ranks({ pinned: ["Archive/Old 7.md"], notes: ["Areas/Note 000.md"], folders: ["Archive"] }));
		const got = paths(e, "house", { rank: r, limit: 200 });
		expect(got[0]).toBe("Archive/Old 7.md");
		expect(got.indexOf("Areas/Note 000.md")).toBeGreaterThan(got.indexOf("Areas/Note 099.md"));
	});

	it("gives today's order, hit for hit, with nothing pinned or lowered", () => {
		const e = engine();
		const a = e.query(parseQuery("house garden"), { now: 0, limit: 30 });
		const b = e.query(parseQuery("house garden"), { now: 0, limit: 30, rank: () => 1 });
		expect(b).toEqual(a);
	});

	it("explains a pinned note's place as the search lists it", () => {
		const e = engine();
		const far = "Areas/Home/Things to fix.md";
		const r = rankOf(ranks({ pinned: [far] }));
		expect(e.explain(parseQuery("house"), far, { limit: 50, now: 0, rank: r }).note?.rank).toBe(1);
	});
});
