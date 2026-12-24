import { describe, expect, it } from "vitest";
import { TAB_ORDER, type TabFacts, type TabRow, tabRow } from "../src/modal/tab-order";

const NONE: TabFacts = {
	values: false,
	explain: false,
	dateFix: false,
	pair: false,
	brackets: false,
	keyFix: false,
	pages: false,
	scopeOn: false,
	suggest: false,
	hint: false,
	here: false,
};
const FACT: Record<TabRow, keyof TabFacts> = {
	value: "values",
	explain: "explain",
	"date-fix": "dateFix",
	"scope-pair": "pair",
	brackets: "brackets",
	"key-fix": "keyFix",
	pages: "pages",
	"cycle-scope": "scopeOn",
	here: "here",
	suggest: "suggest",
	hint: "hint",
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
			"scope-pair",
			"brackets",
			"key-fix",
			"cycle-scope",
			"here",
			"suggest",
			"hint",
		]));

	it.each(["value", "explain", "date-fix", "scope-pair"] as const)("%s wins over every row after it", (row) =>
		expect(tabRow(from(row))).toBe(row),
	);

	it("the value list is accepted before the explain pane cycles", () =>
		expect(tabRow({ ...NONE, values: true, explain: true })).toBe("value"));

	it("a near-miss date's fix before the brackets and a key's fix", () =>
		expect(tabRow({ ...NONE, dateFix: true, brackets: true, keyFix: true })).toBe("date-fix"));

	it("a scope pair before the brackets: its joining word is the pair's", () =>
		expect(tabRow({ ...NONE, pair: true, brackets: true })).toBe("scope-pair"));

	it("brackets for a dotted joiner, unless a scope's name is offered or hinted", () => {
		expect(tabRow({ ...NONE, brackets: true, keyFix: true, scopeOn: true })).toBe("brackets");
		expect(tabRow({ ...NONE, brackets: true, suggest: true })).toBe("suggest");
		expect(tabRow({ ...NONE, brackets: true, hint: true })).toBe("hint");
	});

	it("a key's fix, unless a scope's name is offered", () => {
		expect(tabRow({ ...NONE, keyFix: true, scopeOn: true, hint: true })).toBe("key-fix");
		expect(tabRow({ ...NONE, keyFix: true, suggest: true })).toBe("suggest");
	});

	it("a file's other pages, before a fix or the brackets, unless a scope's name is offered or hinted", () => {
		expect(tabRow({ ...NONE, pages: true, dateFix: true, brackets: true, keyFix: true, scopeOn: true })).toBe(
			"pages",
		);
		expect(tabRow({ ...NONE, pages: true, suggest: true })).toBe("suggest");
		expect(tabRow({ ...NONE, pages: true, hint: true })).toBe("hint");
	});

	it("cycling the scope on, unless a scope's name is offered or hinted", () => {
		expect(tabRow({ ...NONE, scopeOn: true, here: true })).toBe("cycle-scope");
		expect(tabRow({ ...NONE, scopeOn: true, suggest: true })).toBe("suggest");
		expect(tabRow({ ...NONE, scopeOn: true, hint: true })).toBe("hint");
	});

	it("the here scope with nothing typed", () => expect(tabRow({ ...NONE, here: true })).toBe("here"));

	it("a scope offered, then a scope hinted", () => {
		expect(tabRow({ ...NONE, suggest: true, hint: true })).toBe("suggest");
		expect(tabRow({ ...NONE, hint: true })).toBe("hint");
	});
});
