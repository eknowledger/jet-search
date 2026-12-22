/**
 * A word with a wrong first letter inside an either-or choice or brackets, read from the box and run through
 * full boolean search: only that word is tried with another first letter, and pins and lower ranks order its
 * notes as they order any others.
 */
import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine, type QueryResult } from "../src/engine/jet-engine";
import { parseQuery, withEitherPaths } from "../src/engine/query";
import { chipWire, type NoteLookups } from "../src/query/chip-notes";
import { hostPlan } from "../src/query/host-query";
import { read } from "./query-fixture";

const note = (path: string, text: string, mtime = 0): NoteInput => ({ path, mtime, ...fieldsFromMarkdown(path, text) });

const NOTES: NoteInput[] = [
	note("Kitchen Renovation.md", "# Kitchen Renovation\nA kitchen we can cook in.", 10),
	note("Floor tiles.md", "The kitchen floor keeps its terracotta tiles.", 20),
	note("Budget.md", "Budget for the whole kitchen, tiles included.", 30),
	note("Bathroom.md", "New tiles for the bathroom wall.", 40),
	note("Garden.md", "Seeds and soil, and garden tiles for the path.", 50),
	note("Sharpen a kitchen knife.md", "A whetstone and patience.", 60),
];

const engine = (): JetEngine => {
	const e = new JetEngine();
	e.build(NOTES);
	return e;
};

const look: NoteLookups = { notes: () => new Set<string>(), members: () => new Set<string>() };

/** The box's text read, planned and run as the window runs it. */
const run = (e: JetEngine, text: string, rank?: (path: string) => number): QueryResult => {
	const p = hostPlan(read(text));
	if (p.t !== "query") throw new Error(`${text}: ${p.t}`);
	const { either } = chipWire(p.query.chips, look);
	const { q, sets } = withEitherPaths(parseQuery(p.query.text), either);
	return e.query(q, { limit: 50, now: 0, sets, ...(rank ? { rank } : {}) });
};
const paths = (r: QueryResult): string[] => r.hits.map((h) => h.path).sort();

describe("a wrong first letter in an either-or choice or in brackets", () => {
	it("corrects only the choice word that finds nothing, and keeps the other choices as typed", () => {
		const e = engine();
		const r = run(e, "(bitchen or garden) tiles");
		expect(r.fixes).toEqual([{ word: "bitchen", to: ["kitchen"] }]);
		expect(paths(r)).toEqual(["Budget.md", "Floor tiles.md", "Garden.md"]);
	});

	it("corrects the word on its side of an or alone", () => {
		const e = engine();
		const r = run(e, "bitchen or bathroom");
		expect(r.fixes).toEqual([{ word: "bitchen", to: ["kitchen"] }]);
		expect(paths(r)).toEqual([
			"Bathroom.md",
			"Budget.md",
			"Floor tiles.md",
			"Kitchen Renovation.md",
			"Sharpen a kitchen knife.md",
		]);
	});

	it("corrects a ranked word beside brackets, the choices searched as typed", () => {
		const e = engine();
		const r = run(e, "bitchen (tiles or knife)");
		expect(r.fixes).toEqual([{ word: "bitchen", to: ["kitchen"] }]);
		expect(paths(r)).toEqual(["Budget.md", "Floor tiles.md", "Sharpen a kitchen knife.md"]);
	});

	it("corrects each word of a choice that finds nothing, and no word that finds something", () => {
		const e = engine();
		const r = run(e, "(bitchen biles) or garden");
		expect(r.fixes).toEqual([
			{ word: "bitchen", to: ["kitchen"] },
			{ word: "biles", to: ["tiles"] },
		]);
		expect(paths(r)).toEqual(["Budget.md", "Floor tiles.md", "Garden.md"]);
		expect(run(e, "(kitchen or garden) tiles").fixes).toBeUndefined();
	});

	it("says no correction for a choice word no word is near, and lists the others as typed", () => {
		const e = engine();
		const r = run(e, "(zqxwv or garden) tiles");
		expect(r.fixes).toBeUndefined();
		expect(paths(r)).toEqual(["Garden.md"]);
	});
});

describe("a corrected word with pins and lower ranks", () => {
	// Sharpen a kitchen knife pinned, Kitchen Renovation ranked lower.
	const rank = (p: string): number =>
		p === "Sharpen a kitchen knife.md" ? 0 : p === "Kitchen Renovation.md" ? 2 : 1;

	it("lists the pinned note first and the lowered note last, as for the word typed right", () => {
		const e = engine();
		const typo = run(e, "bitchen", rank);
		const right = run(e, "kitchen", rank);
		expect(typo.fixes).toEqual([{ word: "bitchen", to: ["kitchen"] }]);
		expect(typo.hits[0]?.path).toBe("Sharpen a kitchen knife.md");
		expect(typo.hits.at(-1)?.path).toBe("Kitchen Renovation.md");
		expect(typo.hits.map((h) => h.path)).toEqual(right.hits.map((h) => h.path));
	});

	it("keeps them in their groups inside a choice too", () => {
		const e = engine();
		const r = run(e, "bitchen or garden", rank);
		expect(r.fixes).toEqual([{ word: "bitchen", to: ["kitchen"] }]);
		expect(r.hits[0]?.path).toBe("Sharpen a kitchen knife.md");
		expect(r.hits.at(-1)?.path).toBe("Kitchen Renovation.md");
	});
});
