import { describe, expect, it } from "vitest";
import { hostPlan } from "../src/query/host-query";
import { ALL, planText, read } from "./query-fixture";

const plan = (text: string, ctx = undefined as Parameters<typeof read>[1], open?: Parameters<typeof read>[2]): string =>
	planText(hostPlan(read(text, ctx, open)));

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
		["in:atlas or in:cobalt", 'text "" · any Atlas, Cobalt'],
		["research and development budget", 'text "budget" · any Research and Development'],
		["edited:2025 some text date over 2024", 'text "some text " · edited:2025 · created:<2024'],
		['kitchen ("rock and roll" or jazz)', 'text "kitchen " · either("rock and roll" | jazz)'],
		['("rock and roll" guitar)', 'text "" · either("rock and roll") · either(guitar)'],
		["kitchen -draft", 'text "kitchen -draft"'],
		["(kitchen -draft)", 'text "-draft " · either(kitchen)'],
		[
			"kitchen (#home or status:draft) (alder or birch)",
			'text "kitchen " · either(#home | status:draft) · either(alder | birch)',
		],
		["alder or (birch or cedar)", 'text "" · either(alder | birch | cedar)'],
		["((alder birch)) or cedar", 'text "" · either(alder birch | cedar)'],
		["title:only kitchen", 'text "kitchen" · title:only'],
		["edited:2025 kitchen edited:past 3 weeks", 'text "kitchen " · edited:2025 · edited:3w'],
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

describe("full boolean search", () => {
	it.each([
		["kitchen edited:2025 or created:2024", 'text "" · either(kitchen edited:2025 | created:2024)'],
		["#home or #cobalt status:draft", 'text "" · either(#home | #cobalt status:draft)'],
		["#home or status:draft kitchen", 'text "" · either(#home | kitchen status:draft)'],
		["(#home and kitchen) or #cobalt", 'text "" · either(kitchen #home | #cobalt)'],
		['("rock and roll" guitar) or jazz', 'text "" · either("rock and roll" guitar | jazz)'],
		["report (draft (notes or summary))", 'text "report " · either(notes | summary) · either(draft)'],
	])("%s", (text, want) => expect(plan(text)).toBe(want));

	it.each([
		["in:cobalt or #home", 'text "" · either(in:Cobalt | #home)'],
		["(in:cobalt kitchen) or birch", 'text "" · either(kitchen in:Cobalt | birch)'],
		["in:atlas or in:cobalt tiles", 'text "" · either(in:Atlas | tiles in:Cobalt)'],
		["kitchen or (tiles (in:atlas or in:cobalt))", 'text "" · either(kitchen | tiles in:Atlas|Cobalt)'],
		[
			"in:atlas in:cobalt in:nebula and in:research",
			'text "" · any Research and Development · either(in:Atlas | in:Cobalt | in:Nebula)',
		],
		[
			"in:atlas in:cobalt (in:research or in:nebula)",
			'text "" · either(in:Atlas | in:Cobalt) · either(in:Research and Development | in:Nebula)',
		],
	])("scopes in a group: %s", (text, want) => expect(plan(text)).toBe(want));

	it.each([
		["alder or (birch (cedar or dogwood))", 'text "" · either(alder | birch cedar | birch dogwood)'],
		["kiosk or (alder birch)", 'text "" · either(kiosk | alder birch)'],
		["(alder or birch) (cedar or dogwood)", 'text "" · either(alder | birch) · either(cedar | dogwood)'],
		[
			"kiosk or ((alder or birch) (cedar or dogwood))",
			'text "" · either(kiosk | alder cedar | alder dogwood | birch cedar | birch dogwood)',
		],
	])("an or inside a choice spreads over it: %s", (text, want) => expect(plan(text)).toBe(want));
});

describe("what full boolean search does not run", () => {
	it.each([
		["a or (c -b)", "left-out word in a choice"],
		["#x (-a or b)", "left-out word in a choice"],
		["#x -a or b", "left-out word in a choice"],
		["title:only or #home", "title in a choice"],
	])("%s", (text, why) => expect(plan(text)).toBe(`unsupported: ${why}`));

	it("a finished miss is searched as the words it is made of, as text that reads no filter is", () => {
		expect(plan("kitchen edited:lunch")).toBe('text "kitchen edited:lunch "');
		// A miss is text: it turns no joiner on, as a word would not.
		expect(plan("date past 2024 or date past 2025")).toBe('text "date past 2024 or date past 2025 "');
		expect(plan("cake or pie edited:lunch")).toBe('text "cake or pie edited:lunch "');
		expect(plan("in:nowhere tiles")).toBe('text "in:nowhere tiles"');
		expect(plan("#home edited:lunch")).toBe('text "edited:lunch " · #home');
		// While it is typed it is left out instead.
		expect(plan("kitchen edited:lunch", undefined, { from: 20, to: 20 })).toBe('text "kitchen "');
	});

	it("a ) that closes no ( is left out: the rest is searched as it reads", () => {
		expect(plan(") health")).toBe('text "health"');
		expect(plan("health ) #home")).toBe('text "health " · #home');
		expect(plan("(kitchen or tiles) )")).toBe('text "" · either(kitchen | tiles)');
		// A joiner's sides are beyond it: it joins, or dangles, as if the ) were not there.
		expect(plan("#home ) or tiles")).toBe(plan("#home or tiles"));
		expect(plan(") or tiles")).toBe(plan("or tiles"));
		expect(plan("#home or ) tiles")).toBe(plan("#home or tiles"));
	});

	it("spreads an or the way that makes fewer choices", () => {
		const six = (w: string): string => w.split(" ").join(" or ");
		expect(
			plan(
				`kiosk or ((${six("alder birch cedar dogwood elm fir")}) (${six("gum hazel ivy juniper larch maple")}))`,
			),
		).toBe(
			'text "" · either(kiosk | alder | birch | cedar | dogwood | elm | fir) · either(kiosk | gum | hazel | ivy | juniper | larch | maple)',
		);
	});

	it("stops spreading at the engine's limit, before making the choices", () => {
		const pair = "((alder or birch) (cedar or dogwood))";
		expect(plan(Array.from({ length: 8 }, () => pair).join(" or ")).startsWith("text")).toBe(true);
		expect(plan(Array.from({ length: 9 }, () => pair).join(" or "))).toBe("too-many");
		// Either way of spreading this makes more than two to the power of forty choices.
		expect(plan(Array.from({ length: 40 }, () => pair).join(" or "))).toBe("too-many");
	});

	it("counts the words a chip shares with the ranked words among its bits", () => {
		const typed = Array.from({ length: 5 }, (_, i) => `t${i}x`).join(" ");
		const words = (n: number): string => Array.from({ length: n }, (_, i) => `w${i}x`).join(" ");
		expect(plan(`${typed} (${typed} ${words(26)} or zz)`).startsWith("text")).toBe(true);
		expect(plan(`${typed} (${typed} ${words(27)} or zz)`)).toBe("too-many");
	});

	it("is not too large when choices only share their words", () => {
		const shared = Array.from({ length: 20 }, (_, i) => `w${i}x`).join(" ");
		expect(plan(`kiosk or (${shared} (hazel or walnut))`).startsWith("text")).toBe(true);
	});

	it("leaves out a chip with a choice that reads as no word, as the top leaves the word out", () => {
		expect(plan("kitchen (invoice or &)")).toBe('text "kitchen "');
		expect(plan("kitchen (invoice or & #home)")).toBe('text "kitchen " · either(invoice | & #home)');
	});

	it("puts no limit on a chip of filters only, which the window works out", () => {
		const tags = Array.from({ length: 40 }, (_, i) => `#t${i}`).join(" or ");
		expect(plan(`kitchen (${tags})`).startsWith('text "kitchen "')).toBe(true);
	});

	it("more words and choices than the engine holds are never run cut short", () => {
		const many = Array.from({ length: 33 }, (_, i) => `w${i}x`).join(" or ");
		expect(plan(`(${many})`)).toBe("too-many");
		const fits = Array.from({ length: 30 }, (_, i) => `w${i}x`).join(" or ");
		expect(plan(`(${fits})`).startsWith("text")).toBe(true);
	});
});
