import { describe, expect, it } from "vitest";
import { type Filter, filterLabel, filterText, validFilter } from "../src/filters/filter";
import { notesSearched } from "./searched-notes";

describe("either-or chips as filters", () => {
	const chip: Filter = {
		kind: "either",
		choices: [{ filter: { kind: "tag", tag: "#home" } }, { text: "budget" }, { text: '"floor tiles"' }],
	};

	it("are written as typed in parentheses", () => {
		expect(filterText(chip)).toBe('(#home or budget or "floor tiles")');
	});

	it("are labelled by their choices", () => {
		expect(filterLabel(chip)).toEqual(["", 'tag #home or budget or "floor tiles"']);
	});

	it("are kept only with two choices or more, each one a word or a filter", () => {
		expect(validFilter(chip)).toBe(true);
		expect(validFilter({ kind: "either", choices: [{ text: "a" }] })).toBe(false);
		expect(validFilter({ kind: "either", choices: [{ text: "a" }, { filter: { kind: "nope" } }] })).toBe(false);
		expect(validFilter({ kind: "either", choices: [{ text: "a" }, { filter: { kind: "title" } }] })).toBe(false);
	});
});

describe("the notes an either-or chip of filters keeps", () => {
	it("are the notes any of its filters keeps, and the reason is the one it has", async () => {
		const { App, TFile } = await import("obsidian");
		const { FilterSets } = await import("../src/filters/sets");
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, InstanceType<typeof TFile>> }).files;
		const caches = (app.metadataCache as unknown as { caches: Map<string, unknown> }).caches;
		for (const [path, tags] of [
			["a.md", ["#garden"]],
			["b.md", ["#home"]],
			["c.md", ["#work"]],
		] as const) {
			files.set(path, new TFile(path));
			caches.set(path, { tags: tags.map((tag) => ({ tag })) });
		}
		const sets = new FilterSets(app as never, notesSearched(app as never));
		const chip: Filter = {
			kind: "either",
			choices: [{ filter: { kind: "tag", tag: "#garden" } }, { filter: { kind: "tag", tag: "#home" } }],
		};
		expect([...sets.notes(chip)].sort()).toEqual(["a.md", "b.md"]);
		expect(sets.reason(chip, "b.md")).toBe("#home");
		// A chip with words: only its filters' notes (the words are the index's).
		const mixed: Filter = { kind: "either", choices: [{ filter: { kind: "tag", tag: "#work" } }, { text: "x" }] };
		expect([...sets.notes(mixed)]).toEqual(["c.md"]);
	});
});

describe("a scope as one choice of an either-or chip", () => {
	const health: Filter = { kind: "scope", ids: ["health"], name: "Health" };
	const chip: Filter = { kind: "either", choices: [{ filter: health }, { filter: { kind: "tag", tag: "#home" } }] };

	it("is written as Jet writes a scope, and labelled in its name", () => {
		expect(filterText(health)).toBe("in:Health");
		expect(filterText({ kind: "scope", ids: ["a"], name: "Amber Studio" })).toBe('in:"Amber Studio"');
		expect(filterLabel(health)).toEqual(["in", "Health"]);
		expect(filterLabel(chip)).toEqual(["", "in Health or tag #home"]);
	});

	it("is never kept: it is only ever part of a search as it runs", () => {
		expect(validFilter(health)).toBe(false);
		expect(validFilter(chip)).toBe(false);
	});

	it("keeps the notes in any of its scopes, as the scopes keeper has them", async () => {
		const { App, TFile } = await import("obsidian");
		const { FilterSets } = await import("../src/filters/sets");
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, InstanceType<typeof TFile>> }).files;
		const caches = (app.metadataCache as unknown as { caches: Map<string, unknown> }).caches;
		for (const [path, tags] of [
			["a.md", ["#garden"]],
			["b.md", ["#home"]],
			["c.md", []],
		] as const) {
			files.set(path, new TFile(path));
			caches.set(path, { tags: tags.map((tag) => ({ tag })) });
		}
		const members: Record<string, string[]> = { health: ["a.md"], photo1: ["c.md"], photo2: ["a.md"] };
		let ensured = 0;
		const sets = new FilterSets(app as never, notesSearched(app as never), undefined, {
			ensure: () => ensured++,
			membersOf: (id) => new Set(members[id] ?? []),
		});
		expect([...sets.notes(health)]).toEqual(["a.md"]);
		expect(ensured).toBe(1);
		expect([...sets.notes({ kind: "scope", ids: ["photo1", "photo2"], name: "Photo" })].sort()).toEqual([
			"a.md",
			"c.md",
		]);
		expect([...sets.notes(chip)].sort()).toEqual(["a.md", "b.md"]);
		// Kept up to date by the keeper, not here.
		members.health = ["c.md"];
		expect([...sets.notes(health)]).toEqual(["c.md"]);
		// No keeper given: no notes.
		expect([...new FilterSets(app as never, notesSearched(app as never)).notes(health)]).toEqual([]);
	});

	it("keeps the files under its scopes' folders", async () => {
		const { wantsOf } = await import("../src/files/ui/session");
		const folders = (ids: readonly string[]): string[] => (ids.includes("health") ? ["Health"] : []);
		const w = wantsOf([chip], null, 0, false, 0, folders);
		expect(w.files).toBe(true);
		expect(w.keep("Health/scan.pdf", null)).toBe(true);
		expect(w.keep("Other/scan.pdf", null)).toBe(false);
		// A scope with no folder holds no file.
		const none: Filter = { kind: "scope", ids: ["x"], name: "X" };
		expect(
			wantsOf([{ kind: "either", choices: [{ filter: none }, { filter: none }] }], null, 0, false, 0, folders)
				.files,
		).toBe(false);
	});
});
