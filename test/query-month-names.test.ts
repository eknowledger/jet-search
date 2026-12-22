/**
 * Month names in a date, as its chip says them: what a date chip shows after its key, typed back after
 * `created:` or `edited:`, reads as the same chip, whether typed key by key, pasted or recalled.
 */
import { describe, expect, it } from "vitest";
import { readWhen, type When, whenLabel, whenText } from "../src/filters/dates";
import { type Filter, filterLabel, filterText } from "../src/filters/filter";
import { CTX, read, tokens } from "./query-fixture";

describe("a date chip's words, typed after its key", () => {
	it.each([
		["created:since Jan 2026", "[created:2026-01..]"],
		["created:Jan – Mar 2026", "[created:2026-01..2026-03]"],
		["created:Jan 2026", "[created:2026-01]"],
		["edited:before 14 Mar 2026", "[edited:<2026-03-14]"],
		["created:up to Mar 2026", "[created:..2026-03]"],
		["created:January 2026", "[created:2026-01]"],
		["created:JAN 2026 kitchen", "[created:2026-01] kitchen"],
		["edited:after 15 jan 2026 tiles", "[edited:>2026-01-15] tiles"],
		["edited:14 Jan 2025 – 3 Mar 2026 tiles", "[edited:2025-01-14..2026-03-03] tiles"],
		["kitchen edited:Nov 2025 – Feb 2026 or #home", "kitchen [edited:2025-11..2026-02] or:on [#home]"],
		["(created:Mar 2026 or created:May 2026)", "( [created:2026-03] or:on [created:2026-05] )"],
		["date since Jan 2026", "[created:2026-01..]"],
		["date before 14 Mar 2026", "[created:<2026-03-14]"],
		['created:"Jan – Mar 2026"', "[created:2026-01..2026-03]"],
		["created:between 14 Jan 2025 and 3 Mar 2026", "[created:2025-01-14..2026-03-03]"],
		["created:between Jan 2026 and Mar 2026 tiles", "[created:2026-01..2026-03] tiles"],
		["created:>Jan 2026", "[created:>2026-01]"],
		["created:<March 2026", "[created:<2026-03]"],
		["edited:<14 Mar 2026", "[edited:<2026-03-14]"],
		["date>Mar 2026", "[created:>2026-03]"],
		["date<14 Mar 2026 kitchen", "[created:<2026-03-14] kitchen"],
	])("%s", (text, want) => expect(tokens(text)).toBe(want));

	it("offers the form that reads for a near miss with a month name", () => {
		expect(tokens("created:from Jan 2026")).toBe("[!date ⇥ since Jan 2026]");
		expect(tokens("created:until Mar 2026")).toBe("[!date ⇥ up to Mar 2026]");
	});

	it("a month name with no year, or in another language, stays text", () => {
		expect(tokens("created:march")).toBe("[!date]");
		expect(tokens("created:march kitchen")).toBe("[!date] kitchen");
		expect(tokens("created:Mar")).toBe("[!date]");
		expect(tokens("created:14 Mar")).toBe("[!date] Mar");
		expect(tokens("created:März 2026")).toBe("[!date] 2026");
		expect(tokens("created:enero 2026")).toBe("[!date] 2026");
		expect(tokens("edited:since März 2026")).toBe("[!date] 2026");
	});

	it("a month name being typed waits, as other unfinished values do", () => {
		const at = (t: string) => ({ from: t.length, to: t.length });
		for (const t of ["created:mar", "created:Ja", "created:since jan", "created:14 Ma", "created:Jan – M"])
			expect(tokens(t, CTX, at(t)), t).toBe("…[!date]");
		expect(tokens("created:Jan – Mar 202", CTX, at("created:Jan – Mar 202"))).toBe("…[!date]");
		expect(read("created:mar", CTX, at("created:mar")).typing).toBe(true);
		// Once left, it is a miss.
		expect(tokens("created:mar kitchen", CTX, at("created:mar kitchen"))).toBe("[!date] kitchen");
	});

	it("what reads today reads the same", () => {
		expect(tokens("created:2026-03")).toBe("[created:2026-03]");
		expect(tokens("created:2026-01..2026-03")).toBe("[created:2026-01..2026-03]");
		expect(tokens("edited:last week")).toBe("[edited:last-week]");
		expect(tokens("edited:over 3 months ago")).toBe("[edited:<3m]");
		expect(tokens("edited:between last week and this month")).toBe("[edited:last-week..this-month]");
		expect(tokens("edited:2026 march")).toBe("[edited:2026] march");
		expect(tokens("edited:7d")).toBe("[edited:7d]");
	});
});

/** Every shape a date chip says a month in: a month, a day, both ends, the year once or twice, bounds. */
const VALUES = [
	...Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`),
	"2026-03-14",
	"2028-02-29",
	"2026-01..2026-03",
	"2026-01-05..2026-02",
	"2026-01..2026-03-14",
	"2026-01-14..2026-03-03",
	"2025-11..2026-02",
	"2025-01-14..2026-03-03",
	"2025..2026",
	"2026..2026-03",
	"2026-01..2026",
	"2026-01..today",
	"last-month..2026-03",
	"last-month..today",
	"2026-01..",
	"2026-03-14..",
	"..2026-03",
	"..2026-03-14",
	"<2026-03",
	"<2026-03-14",
	">2026-01",
	">2026-01-15",
];

describe("typed == pasted == recalled", () => {
	/** The chip as it reads: its filter, and what it says. */
	const chip = (text: string, open?: { from: number; to: number }): { filter: Filter; said: string } | null => {
		const t = read(text, CTX, open).tokens[0];
		if (t?.t !== "piece" || t.read.t !== "filter") return null;
		return { filter: t.read.filter, said: filterLabel(t.read.filter).join(" ") };
	};

	it.each(VALUES)("%s: the chip's own words read back as that chip", (value) => {
		for (const kind of ["created", "edited"] as const) {
			const want: Filter = { kind, when: value };
			const said = filterLabel(want).join(" ");
			const label = whenLabel(readWhen(value) as When);
			expect(said).toBe(`${kind} ${label}`);
			const text = `${kind}:${label}`;
			// Pasted: the whole text at once.
			expect(chip(text), text).toEqual({ filter: want, said });
			// Typed key by key: every start reads, and the last, with a space after it, is the chip.
			for (let c = 1; c <= text.length; c++) read(text.slice(0, c), CTX, { from: c, to: c });
			expect(chip(text, { from: text.length, to: text.length }), text).toEqual({ filter: want, said });
			expect(chip(`${text} `, { from: text.length + 1, to: text.length + 1 }), text).toEqual({
				filter: want,
				said,
			});
			// Recalled: a remembered search writes the chip back as one word.
			expect(filterText(want)).toBe(`${kind}:${whenText(readWhen(value) as When)}`);
			expect(chip(filterText(want)), text).toEqual({ filter: want, said });
		}
	});

	it("short and long names, in any case, are one chip", () => {
		const one = (t: string) => chip(t)?.filter;
		const want = one("created:Jan – Mar 2026");
		for (const t of ["created:january – march 2026", "created:JAN – MAR 2026", "Created:January – Mar 2026"])
			expect(one(t), t).toEqual(want);
	});
});
