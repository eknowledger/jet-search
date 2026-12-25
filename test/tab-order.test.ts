import { describe, expect, it } from "vitest";
import { TAB_ORDER, type TabFacts, type TabRow, tabRow } from "../src/modal/tab-order";

const NONE: TabFacts = {
	values: false,
	explain: false,
	dateFix: false,
	names: false,
	brackets: false,
	keyFix: false,
	pages: false,
	cycle: false,
	here: false,
};
const FACT: Record<TabRow, keyof TabFacts> = {
	value: "values",
	explain: "explain",
	"date-fix": "dateFix",
	names: "names",
	brackets: "brackets",
	"key-fix": "keyFix",
	pages: "pages",
	cycle: "cycle",
	here: "here",
};
/** Every fact from `row` on is true: the row itself must win over all that come after it. */
const from = (row: TabRow): TabFacts => {
	const i = TAB_ORDER.findIndex(([r]) => r === row);
	const f = { ...NONE };
	for (const [r] of TAB_ORDER.slice(i)) f[FACT[r]] = true;
	return f;
};

describe("the ⇥ order", () => {
	it("nothing to do: null", () => expect(tabRow(NONE)).toBeNull());

	it("is the list in order", () =>
		expect(TAB_ORDER.map(([r]) => r)).toEqual([
			"value",
			"explain",
			"pages",
			"date-fix",
			"names",
			"brackets",
			"key-fix",
			"cycle",
			"here",
		]));

	it.each(["value", "explain", "date-fix", "names", "brackets", "key-fix", "cycle", "here"] as const)(
		"%s wins over every row after it",
		(row) => expect(tabRow(from(row))).toBe(row),
	);

	it("the value list is accepted before the explain pane cycles", () =>
		expect(tabRow({ ...NONE, values: true, explain: true })).toBe("value"));

	it("a near-miss date's fix before the names, the brackets and a key's fix", () =>
		expect(tabRow({ ...NONE, dateFix: true, names: true, brackets: true, keyFix: true })).toBe("date-fix"));

	it("a scope's name before the brackets: `atlas or amber studio` makes two scopes joined by or", () =>
		expect(tabRow({ ...NONE, names: true, brackets: true })).toBe("names"));

	it("a file's other pages, a dotted joiner's brackets and a key's fix, unless a scope's name is offered", () => {
		expect(tabRow({ ...NONE, pages: true, names: true })).toBe("names");
		expect(tabRow({ ...NONE, brackets: true, names: true })).toBe("names");
		expect(tabRow({ ...NONE, keyFix: true, names: true })).toBe("names");
		expect(tabRow({ ...NONE, pages: true, dateFix: true, brackets: true, keyFix: true, cycle: true })).toBe(
			"pages",
		);
	});

	it("the next scope of a shared name, after the fixes and the brackets", () => {
		expect(tabRow({ ...NONE, cycle: true, here: true })).toBe("cycle");
		expect(tabRow({ ...NONE, cycle: true, keyFix: true })).toBe("key-fix");
		expect(tabRow({ ...NONE, cycle: true, brackets: true })).toBe("brackets");
	});

	it("the here scope with nothing typed", () => expect(tabRow({ ...NONE, here: true })).toBe("here"));
});
