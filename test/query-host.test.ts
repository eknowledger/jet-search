import { describe, expect, it } from "vitest";
import { choiceText, filterText } from "../src/filters/filter";
import { hostPlan } from "../src/query/host-query";
import { ALL, read } from "./query-fixture";

/** The plan, short: the text, the scopes (`any`/`all`), and each filter as typed. */
const plan = (text: string, ctx = undefined as Parameters<typeof read>[1]): string => {
	const p = hostPlan(read(text, ctx));
	if (p.t !== "query") return p.t === "boolean" ? `boolean: ${p.why}` : p.t;
	const q = p.query;
	const scopes = q.scopes.map((s) => s.map((x) => x.name).join("|"));
	const filters = q.filters.map((f) =>
		f.kind === "either" ? `either(${f.choices.map(choiceText).join(" | ")})` : filterText(f),
	);
	return [
		`text ${JSON.stringify(q.text)}`,
		...(scopes.length ? [`${q.scopeAll ? "all" : "any"} ${scopes.join(", ")}`] : []),
		...filters,
	].join(" · ");
};

describe("the search today's engine runs", () => {
	it.each([
		["kitchen invoice", 'text "kitchen invoice"'],
		["kitchen invoice ", 'text "kitchen invoice "'],
		["kitchen invoice or receipt", 'text "kitchen invoice or receipt"'],
		["to be or not to be", 'text "to be or not to be"'],
		["(kitchen invoice or receipt)", 'text "" · either(kitchen invoice | receipt)'],
		["kitchen (invoice or receipt)", 'text "kitchen " · either(invoice | receipt)'],
		["report (draft notes and summary)", 'text "report " · either(draft notes summary)'],
		["edited:2025 or created:2024", 'text "" · either(edited:2025 | created:2024)'],
		["#home kitchen", 'text "kitchen" · #home'],
		["kitchen #home", 'text "kitchen " · #home'],
		["in:atlas in:cobalt tiles", 'text "tiles" · any Atlas, Cobalt'],
		["in:atlas and in:cobalt tiles", 'text "tiles" · all Atlas, Cobalt'],
		["in:atlas or in:cobalt tiles", "boolean: scope in a choice"],
		["in:atlas or in:cobalt", 'text "" · any Atlas, Cobalt'],
		["research and development budget", 'text "budget" · any Research and Development'],
		["edited:2025 some text date over 2024", 'text "some text " · edited:2025 · created:<2024'],
		['kitchen ("rock and roll" or jazz)', 'text "kitchen " · either("rock and roll" | jazz)'],
		['("rock and roll" guitar)', 'text "" · either("rock and roll") · either(guitar)'],
		["kitchen -draft", 'text "kitchen -draft"'],
		["(kitchen -draft)", 'text "-draft " · either(kitchen)'],
		["kitchen (#home or status:draft) (a or b)", 'text "kitchen " · either(#home | status:draft) · either(a | b)'],
		["a or (b or c)", 'text "" · either(a | b | c)'],
		["((a b)) or c", 'text "" · either(a b | c)'],
		["title:only kitchen", 'text "kitchen" · title:only'],
	])("%s", (text, want) => expect(plan(text)).toBe(want));

	it("joins scopes side by side as the setting says", () => {
		expect(plan("in:atlas in:cobalt tiles", ALL)).toBe('text "tiles" · all Atlas, Cobalt');
		expect(plan("in:atlas tiles")).toBe('text "tiles" · any Atlas');
	});

	it("leaves out what is still typed and what dangles", () => {
		expect(hostPlan(read("kitchen #ho", undefined, { from: 11, to: 11 }))).toMatchObject({
			t: "query",
			query: { text: "kitchen ", filters: [] },
		});
		expect(plan("#home or")).toBe('text "" · #home');
		expect(plan("")).toBe('text ""');
	});
});

describe("what today's engine cannot run", () => {
	it.each([
		["kitchen edited:2025 or created:2024", "mixed choice"],
		["#home or #cobalt status:draft", "mixed choice"],
		["#home or status:draft kitchen", "mixed choice"],
		["(#home and kitchen) or #cobalt", "mixed choice"],
		["in:cobalt or #home", "scope in a choice"],
		["(in:cobalt kitchen) or b", "scope in a choice"],
		["a or (b (c or d))", "nested"],
		["a or (c -b)", "left-out word in a choice"],
		["#x (-a or b)", "left-out word in a choice"],
		["#x -a or b", "mixed choice"],
		["title:only or #home", "title in a choice"],
		['("rock and roll" guitar) or jazz', "mixed choice"],
		["in:atlas in:cobalt in:nebula and in:research", "several scope groups"],
		["in:atlas in:cobalt (in:research or in:nebula)", "several scope groups"],
	])("%s needs full boolean search", (text, why) => expect(plan(text)).toBe(`boolean: ${why}`));

	it("a finished miss is not run", () => {
		expect(plan("date past 2024 or date past 2025")).toBe("miss");
		expect(plan("kitchen edited:lunch")).toBe("miss");
		// While it is typed it is left out instead.
		expect(hostPlan(read("kitchen edited:lunch", undefined, { from: 20, to: 20 })).t).toBe("query");
	});

	it("more words and choices than the engine holds are never run cut short", () => {
		const many = Array.from({ length: 33 }, (_, i) => `w${i}x`).join(" or ");
		expect(plan(`(${many})`)).toBe("too-many");
		const fits = Array.from({ length: 30 }, (_, i) => `w${i}x`).join(" or ");
		expect(plan(`(${fits})`).startsWith("text")).toBe(true);
	});
});
