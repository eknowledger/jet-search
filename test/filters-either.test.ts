import { describe, expect, it } from "vitest";
import { type Filter, filterLabel, filterText, findFilters, validFilter } from "../src/filters/filter";
import { chipsIn, findOr, type OrOffer } from "../src/filters/either";

const known = (k: string): boolean => ["status", "type"].includes(k.toLowerCase());
const offer = (text: string, last: Filter | null = null): OrOffer | null =>
	findOr(text, findFilters(text, known), last);
/** Each group's choices as typed, for short assertions. */
const groups = (text: string, last: Filter | null = null): string[][] =>
	(offer(text, last)?.groups ?? []).map((g) => g.choices.map((c) => ("text" in c ? c.text : filterText(c.filter))));

describe("finding or between two terms", () => {
	it("offers the two words around or, in any case, once the next one starts", () => {
		expect(groups("kitchen invoice or rec")).toEqual([["invoice", "rec"]]);
		expect(groups("kitchen invoice OR receipt")).toEqual([["invoice", "receipt"]]);
		expect(groups("invoice Or receipt ")).toEqual([["invoice", "receipt"]]);
	});

	it("tints only the or of a group", () => {
		expect(offer("kitchen invoice or rec")?.tints).toEqual([[16, 18]]);
		expect(offer("invoice or")).toBeNull();
		expect(offer("invoice or ")).toBeNull();
	});

	it("takes phrases and finished filters as choices, mixed freely", () => {
		expect(groups('"floor tiles" or countertop')).toEqual([['"floor tiles"', "countertop"]]);
		expect(groups("#garden or #home budget")).toEqual([["#garden", "#home"]]);
		expect(groups("status:draft or status:review")).toEqual([["status:draft", "status:review"]]);
		expect(groups("#home or budget")).toEqual([["#home", "budget"]]);
	});

	it("makes one group of three or more, and one per run of ors", () => {
		expect(groups("a or b or c")).toEqual([["a", "b", "c"]]);
		expect(groups("invoice or receipt kitchen or bathroom")).toEqual([
			["invoice", "receipt"],
			["kitchen", "bathroom"],
		]);
	});

	it("takes no term without a letter or a digit as a choice", () => {
		expect(offer("??? or invoice")).toBeNull();
		expect(groups("??? or invoice or receipt")).toEqual([["invoice", "receipt"]]);
	});

	it("counts a doubled or as one", () => {
		expect(groups("invoice or or receipt")).toEqual([["invoice", "receipt"]]);
	});

	it("makes no offer when one side is missing, the same, left out or a phrase's word", () => {
		expect(offer("or kitchen")).toBeNull();
		expect(offer("or")).toBeNull();
		expect(offer("or or")).toBeNull();
		expect(offer("tiles or tiles")).toBeNull();
		expect(offer("-draft or old")).toBeNull();
		expect(offer('"this or that"')).toBeNull();
		expect(offer("kitchen and tiles")).toBeNull();
	});

	it("says where each group is, so it can leave the text whole", () => {
		const g = offer("kitchen invoice or receipt tiles")?.groups[0];
		expect(g && [g.from, g.to]).toEqual([8, 26]);
	});

	it("leaves two scope names joined by a word to the scopes: no choice is made of their words", () => {
		const pair = (text: string, from: number, to: number): string[][] =>
			(findOr(text, findFilters(text, known), null, [from, to])?.groups ?? []).map((g) =>
				g.choices.map((c) => ("text" in c ? c.text : filterText(c.filter))),
			);
		expect(pair("Health or Half Marathon", 0, 23)).toEqual([]);
		expect(findOr("Health or Half Marathon", [], null, [0, 23])).toBeNull();
		expect(pair("pace Health OR Half Marathon", 5, 28)).toEqual([]);
		// The words around the names still make their own offers.
		expect(pair("invoice or receipt Health or Half Marathon", 19, 42)).toEqual([["invoice", "receipt"]]);
		expect(pair("Health or Half Marathon kitchen or bathroom", 0, 23)).toEqual([["kitchen", "bathroom"]]);
		// Never joined to a word beside them by another or.
		expect(pair("pace or Health or Half Marathon", 8, 31)).toEqual([]);
		expect(pair("Health or Half Marathon or pace", 0, 23)).toEqual([]);
	});

	it("adds the words after a leading or to the last chip", () => {
		const chip: Filter = { kind: "either", choices: [{ text: "invoice" }, { text: "receipt" }] };
		const o = offer("or tax kitchen", chip);
		expect(o?.groups).toEqual([]);
		expect(o?.extend?.choices).toEqual([{ text: "tax" }]);
		expect(o?.tints).toEqual([[0, 2]]);
		// A plain filter chip becomes the first choice of a new chip.
		expect(offer("or #home", { kind: "tag", tag: "#garden" })?.extend?.choices).toEqual([
			{ filter: { kind: "tag", tag: "#home" } },
		]);
		// A choice the chip has already is not offered again.
		expect(offer("or receipt", chip)).toBeNull();
	});
});

describe("either-or chips as filters", () => {
	const chip: Filter = {
		kind: "either",
		choices: [{ filter: { kind: "tag", tag: "#home" } }, { text: "budget" }, { text: '"floor tiles"' }],
	};

	it("are written as typed in parentheses, and read back so", () => {
		expect(filterText(chip)).toBe('(#home or budget or "floor tiles")');
		const back = chipsIn('(#home or budget or "floor tiles") kitchen', (t) => findFilters(t, known));
		expect(back.chips).toEqual([chip]);
		expect(back.text).toBe("kitchen");
		expect(chipsIn("(kitchen) tiles", (t) => findFilters(t, known)).chips).toEqual([]);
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
