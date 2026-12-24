import { describe, expect, it } from "vitest";
import { type Filter, filterLabel, filterText, validFilter } from "../src/filters/filter";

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
		const sets = new FilterSets(app as never);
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
