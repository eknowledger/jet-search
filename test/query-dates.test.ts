import { describe, expect, it } from "vitest";
import { readWhen, whenText } from "../src/filters/dates";
import { datey, readDateWords } from "../src/query/dates";

/** What the words read as: the value written back and how many words it took, or the miss and its fix. */
const read = (text: string): string => {
	const words = text.split(" ");
	const r = readDateWords(words);
	if (r.ok) return `${whenText(r.when)} /${r.n}`;
	return r.fix ? `miss /${r.n} ⇥ ${r.fix.text} /${r.fix.n}` : `miss /${r.n}`;
};

describe("a date value, read longest first", () => {
	it.each([
		// A mark.
		["2026", "2026 /1"],
		["2026-03", "2026-03 /1"],
		["2026-03-14", "2026-03-14 /1"],
		["today", "today /1"],
		["yesterday", "yesterday /1"],
		["this week", "this-week /2"],
		["last month", "last-month /2"],
		["this year", "this-year /2"],
		// A time back.
		["5w", "5w /1"],
		["5 weeks", "5w /2"],
		["a week", "1w /2"],
		["past week", "1w /2"],
		["past 5 weeks", "5w /3"],
		["last 5 weeks", "5w /3"],
		// Before or after a mark.
		["before 2026-03", "<2026-03 /2"],
		["after last week", ">last-week /3"],
		["over 2025", "<2025 /2"],
		["<2026", "<2026 /1"],
		[">2026-01", ">2026-01 /1"],
		// Older than a time back.
		["over 3 months", "<3m /3"],
		["over 3 months ago", "<3m /4"],
		["before 3 months", "<3m /3"],
		// Since or up to.
		["since 2026-01", "2026-01.. /2"],
		["since 3 weeks", "3w /3"],
		["up to 2026-03", "..2026-03 /3"],
		["up to 3 months ago", "<3m /5"],
		// A range.
		["2026-01..2026-03", "2026-01..2026-03 /1"],
		["2026-10..", "2026-10.. /1"],
		["..2026-03", "..2026-03 /1"],
		["between 2026-01 and 2026-03", "2026-01..2026-03 /4"],
		["between 2026-01, 2026-03", "2026-01..2026-03 /3"],
		["between last week and this month", "last-week..this-month /6"],
	])("%s", (text, want) => expect(read(text)).toBe(want));

	it.each([
		// A month by name, as its chip says it, short or long, any case.
		["Jan 2026", "2026-01 /2"],
		["January 2026", "2026-01 /2"],
		["JANUARY 2026 kitchen", "2026-01 /2"],
		["14 Mar 2026", "2026-03-14 /3"],
		["since Jan 2026", "2026-01.. /3"],
		["up to Mar 2026", "..2026-03 /4"],
		["up to 14 Mar 2026", "..2026-03-14 /5"],
		["before 14 Mar 2026", "<2026-03-14 /4"],
		["after 15 Jan 2026 kitchen", ">2026-01-15 /4"],
		["Jan – Mar 2026", "2026-01..2026-03 /4"],
		["14 Jan – 3 Mar 2026", "2026-01-14..2026-03-03 /6"],
		["14 Jan 2025 – 3 Mar 2026", "2025-01-14..2026-03-03 /7"],
		["14 Jan 2025 – 3 Mar 2026 kitchen", "2025-01-14..2026-03-03 /7"],
		["last month – today", "last-month..today /4"],
		["between 14 Jan 2025 and 3 Mar 2026", "2025-01-14..2026-03-03 /8"],
		[">Jan 2026", ">2026-01 /2"],
		["<14 March 2026", "<2026-03-14 /3"],
	])("a month by name: %s", (text, want) => expect(read(text)).toBe(want));

	it("takes the longest run that reads and leaves the words after it", () => {
		expect(read("2026 kitchen")).toBe("2026 /1");
		expect(read("last week kitchen")).toBe("last-week /2");
		expect(read("2026 year review")).toBe("2026 /1");
		expect(read("3 months ago")).toBe("3m /3");
		expect(read("5 weeks ago kitchen")).toBe("5w /3");
		expect(read("over 3 months ago kitchen")).toBe("<3m /4");
	});

	it("keeps the shorter reading before the longest, for the part already read", () => {
		const r = readDateWords(["over", "3", "months", "ago"]);
		expect(r.ok && r.shorter).toEqual({ n: 3, when: { t: "older", back: { n: 3, unit: "m" } } });
		const one = readDateWords(["2026"]);
		expect(one.ok && one.shorter).toBeUndefined();
	});
});

describe("a date value that does not read", () => {
	it.each([
		["past 2024", "miss /2 ⇥ after 2024 /2"],
		["past 2024-03 kitchen", "miss /2 ⇥ after 2024-03 /2"],
		["past last week", "miss /3 ⇥ after last week /3"],
		["from 2024", "miss /2 ⇥ since 2024 /2"],
		["until 2024", "miss /2 ⇥ up to 2024 /2"],
		["till 2024", "miss /2 ⇥ up to 2024 /2"],
		["older than 3 months", "miss /4 ⇥ over 3 months ago /4"],
		["older than a month", "miss /4 ⇥ over a month ago /4"],
		["newer than 3 months", "miss /4 ⇥ past 3 months /4"],
		["in 2025", "miss /2 ⇥ 2025 /2"],
		["in 2025-03 x", "miss /2 ⇥ 2025-03 /2"],
		["from Jan 2026", "miss /3 ⇥ since Jan 2026 /3"],
		["until 14 Mar 2026", "miss /4 ⇥ up to 14 Mar 2026 /4"],
		["past Jan 2026", "miss /3 ⇥ after Jan 2026 /3"],
		["in Mar 2026", "miss /3 ⇥ Mar 2026 /3"],
	])("a near miss: %s offers its fix", (text, want) => expect(read(text)).toBe(want));

	it.each([
		["before lunch", "miss /2"],
		["before", "miss /1"],
		["after lunch kitchen", "miss /2"],
		["over lunch", "miss /2"],
		["since", "miss /1"],
		["up to lunch", "miss /3"],
		["between 2026-01 and lunch", "miss /4"],
		["between lunch", "miss /2"],
		["from lunch", "miss /2"],
		["older than 2024", "miss /3"],
		["newer than lunch", "miss /3"],
		["in lunch", "miss /2"],
		["3", "miss /1"],
		["lunch", "miss /1"],
		["3 weekend", "miss /1"],
		["", "miss /1"],
		// A month name with no year, or in another language.
		["march", "miss /1"],
		["mar", "miss /1"],
		["14 mar", "miss /1"],
		["since march", "miss /2"],
		["März 2026", "miss /1"],
		["mars 2026", "miss /1"],
		["Jan - Mar 2026", "miss /1"],
	])("a plain miss: %s", (text, want) => expect(read(text)).toBe(want));

	it("writes the fix with the words as typed", () => {
		const r = readDateWords(["PAST", "Last", "Week"]);
		expect(!r.ok && r.fix?.text).toBe("after Last Week");
	});
});

describe("a run of words read as one value", () => {
	it("reads as the same words typed as one value would", () => {
		const runs = [
			["between", "2026-01,", "2026-03", "kitchen"],
			["", "kitchen"],
			["Jan 2026", "tiles"],
			["SINCE", "Jan", "2026", "x"],
			["14", "Jan", "2025", "–", "3", "Mar", "2026", "plan"],
			["between", "14", "Jan", "2025", "and", "3", "Mar", "2026"],
			["up", "to", "3", "months", "ago", "kitchen"],
			["over", "3", "months", "ago,", "x"],
			[",", "2026"],
			["Last", "Week", "tiles"],
		];
		for (const words of runs) {
			const r = readDateWords(words);
			const whole = readWhen(words.slice(0, r.n).join(" "));
			expect(r.ok ? r.when : null, words.join(" ")).toEqual(r.ok ? whole : null);
		}
	});
});

describe("words that may still become a date", () => {
	it("are numbers and the starts of the date words", () => {
		for (const w of ["3", "2026-0", "a", "ag", "mon", "befo", "las", "<20", "5w"]) expect(datey(w), w).toBe(true);
		for (const w of ["kitchen", "lunch", "zz"]) expect(datey(w), w).toBe(false);
	});

	it("are the starts of the month names, short or long, and the chip's dash", () => {
		for (const w of ["j", "Jan", "janu", "January", "SEPT", "mar", "–"]) expect(datey(w), w).toBe(true);
		for (const w of ["märz", "mars", "enero", "-"]) expect(datey(w), w).toBe(false);
	});
});
