import { describe, expect, it } from "vitest";
import { monthExample, readWhen, spanOf, type When, whenLabel, whenText } from "../src/filters/dates";

// Today is Sun 13 Dec 2026, mid-afternoon, local time; weeks start on Monday unless a test says otherwise.
const NOW = new Date(2026, 11, 13, 15, 30).getTime();
const MONDAY = 1;
const SUNDAY = 0;
const day = (y: number, m: number, d: number): number => new Date(y, m - 1, d).getTime();

/** The span a value keeps, as local days: [first day kept, first day not kept] ("" for an open end). */
const span = (text: string, weekStart = MONDAY, now = NOW): [string, string] => {
	const w = readWhen(text);
	if (!w) throw new Error(`not a date: ${text}`);
	const s = spanOf(w, now, weekStart);
	const iso = (t: number): string => {
		if (!Number.isFinite(t)) return "";
		const d = new Date(t);
		const p = (n: number): string => String(n).padStart(2, "0");
		return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
	};
	return [iso(s.lo), iso(s.hi)];
};
const text = (t: string): string | null => {
	const w = readWhen(t);
	return w ? whenText(w) : null;
};

describe("reading a date value", () => {
	it("a time back from now: a number and a unit, glued or spaced, singular or plural, any case", () => {
		for (const t of ["5w", "5 w", "5weeks", "5 week", "5 weeks", "last 5 weeks", "past 5 weeks", "5 WK", "5Wks"])
			expect(text(t), t).toBe("5w");
		for (const t of ["3d", "3 day", "3 days"]) expect(text(t), t).toBe("3d");
		for (const t of ["3m", "3 mo", "3 month", "3 months", "3mos"]) expect(text(t), t).toBe("3m");
		for (const t of ["1y", "1 yr", "1 year", "2 years", "2yrs"]) expect(text(t)?.endsWith("y"), t).toBe(true);
	});

	it("calendar periods, with spaces or hyphens", () => {
		for (const p of ["today", "yesterday"]) expect(text(p)).toBe(p);
		for (const p of ["this week", "last week", "this month", "last month", "this year", "last year"]) {
			expect(text(p)).toBe(p.replace(" ", "-"));
			expect(text(p.replace(" ", "-"))).toBe(p.replace(" ", "-"));
			expect(text(p.toUpperCase())).toBe(p.replace(" ", "-"));
		}
	});

	it("a day, a month, a year", () => {
		expect(text("2026-03-14")).toBe("2026-03-14");
		expect(text("2026-03")).toBe("2026-03");
		expect(text("2026")).toBe("2026");
	});

	it("ranges with `..` or `between`, open ends, written backwards read in date order", () => {
		expect(text("2026-01..2026-03")).toBe("2026-01..2026-03");
		expect(text("between 2026-01, 2026-03")).toBe("2026-01..2026-03");
		expect(text("between 2026-01,2026-03")).toBe("2026-01..2026-03");
		expect(text("between 2026-01 and 2026-03")).toBe("2026-01..2026-03");
		expect(text("2026-10..")).toBe("2026-10..");
		expect(text("..2026-03")).toBe("..2026-03");
		expect(text("2026-05..2026-01")).toBe("2026-01..2026-05");
		expect(text("between 2026-05 and 2026-01")).toBe("2026-01..2026-05");
		expect(text("between last month and today")).toBe("last-month..today");
		expect(text("between last month, today")).toBe("last-month..today");
		expect(text("between 2026-01-05 and 2026-02")).toBe("2026-01-05..2026-02");
		expect(text("last-month..today")).toBe("last-month..today");
	});

	it("before and after a date or a period, and older than a time back", () => {
		expect(text("before 2026-03")).toBe("<2026-03");
		expect(text("<2026-03")).toBe("<2026-03");
		expect(text("after 2026-01-15")).toBe(">2026-01-15");
		expect(text(">2026-01-15")).toBe(">2026-01-15");
		expect(text("before this month")).toBe("<this-month");
		expect(text("<this month")).toBe("<this-month");
		expect(text("after last week")).toBe(">last-week");
		expect(text("before 3 months")).toBe("<3m");
		expect(text("before 2w")).toBe("<2w");
		expect(text("before 1 year")).toBe("<1y");
		// After a time back is the time back itself.
		expect(text("after 3 months")).toBe("3m");
	});

	it("the words a chip says read back as that chip: over, ago, a, past, since, up to", () => {
		// Older than a time back, as the chip says it (*over 3 months ago*, *over a month ago*).
		for (const t of ["over 3 months", "over 3 months ago", "over 3m", "before 3 months ago", "<3 months"])
			expect(text(t), t).toBe("<3m");
		for (const t of ["over a month ago", "over a month", "over 1 month", "over an month ago"])
			expect(text(t), t).toBe("<1m");
		// A time back of one, as the chip says it (*past week*, *a week*); *last week* stays the calendar week.
		expect(text("a week")).toBe("1w");
		expect(text("an hour")).toBeNull();
		expect(text("a month")).toBe("1m");
		expect(text("past week")).toBe("1w");
		expect(text("past month")).toBe("1m");
		expect(text("last week")).toBe("last-week");
		// An open range, as the chip says it (*since Jan 2026*, *up to Mar 2026*): the day named is kept.
		expect(text("since 2026-01")).toBe("2026-01..");
		expect(text("since last week")).toBe("last-week..");
		expect(text("since 3 months")).toBe("3m");
		expect(text("since 3 months ago")).toBe("3m");
		// A time back typed with ago, as said aloud (*edited 5 weeks ago*): the time back itself.
		expect(text("5 weeks ago")).toBe("5w");
		expect(text("a week ago")).toBe("1w");
		expect(text("after 3 months ago")).toBe("3m");
		expect(text("up to 2026-03")).toBe("..2026-03");
		expect(text("up to 3 months ago")).toBe("<3m");
		expect(text("OVER 3 Months AGO")).toBe("<3m");
		// Over a date or a period is before it.
		expect(text("over 2025")).toBe("<2025");
		expect(text("over 2026-03")).toBe("<2026-03");
		expect(text("over last week")).toBe("<last-week");
	});

	it("a month by name, as its chip says it, short or long, any case", () => {
		expect(text("Jan 2026")).toBe("2026-01");
		expect(text("January 2026")).toBe("2026-01");
		expect(text("jan 2026")).toBe("2026-01");
		expect(text("JANUARY 2026")).toBe("2026-01");
		expect(text("14 Mar 2026")).toBe("2026-03-14");
		expect(text("14 march 2026")).toBe("2026-03-14");
		expect(text("3 May 2026")).toBe("2026-05-03");
		expect(text("03 May 2026")).toBe("2026-05-03");
		expect(text("29 Feb 2028")).toBe("2028-02-29");
		// Every month, as the chip says it and as it is spelt.
		const long = ["january", "february", "march", "april", "may", "june", "july", "august", "september"];
		for (const [i, name] of [...long, "october", "november", "december"].entries()) {
			const m = String(i + 1).padStart(2, "0");
			expect(text(`${name} 2026`), name).toBe(`2026-${m}`);
			expect(text(`${name.slice(0, 3)} 2026`), name).toBe(`2026-${m}`);
		}
	});

	it("a month by name after the words that bound it, as its chip says it", () => {
		expect(text("since Jan 2026")).toBe("2026-01..");
		expect(text("up to Mar 2026")).toBe("..2026-03");
		expect(text("before 14 Mar 2026")).toBe("<2026-03-14");
		expect(text("after 15 Jan 2026")).toBe(">2026-01-15");
		expect(text("over Mar 2025")).toBe("<2025-03");
		expect(text("between Jan 2026 and Mar 2026")).toBe("2026-01..2026-03");
	});

	it("a range with an en dash, as its chip says it: the year said once is both ends'", () => {
		expect(text("Jan – Mar 2026")).toBe("2026-01..2026-03");
		expect(text("january – march 2026")).toBe("2026-01..2026-03");
		expect(text("5 Jan – Feb 2026")).toBe("2026-01-05..2026-02");
		expect(text("14 Jan – 3 Mar 2026")).toBe("2026-01-14..2026-03-03");
		expect(text("Nov 2025 – Feb 2026")).toBe("2025-11..2026-02");
		expect(text("14 Jan 2025 – 3 Mar 2026")).toBe("2025-01-14..2026-03-03");
		expect(text("2025 – 2026")).toBe("2025..2026");
		expect(text("2026 – Mar 2026")).toBe("2026..2026-03");
		expect(text("Jan – 2026")).toBe("2026-01..2026");
		expect(text("last month – today")).toBe("last-month..today");
		expect(text("Jan 2026 – today")).toBe("2026-01..today");
		// Written backwards: read in date order, the year said once being both ends'.
		expect(text("Mar – Jan 2026")).toBe("2026-01..2026-03");
		expect(text("Dec – Feb 2026")).toBe("2026-02..2026-12");
	});

	it("a range with an en dash that is not one a chip says stays text", () => {
		for (const t of [
			"Jan –",
			"– Mar 2026",
			"Jan – Mar",
			"Jan 2026 – Mar",
			"Jan – Mar – May 2026",
			"Jan – today", // no year to share
			"30 Feb – Mar 2026",
			"Jan - Mar 2026", // a hyphen is not the chip's dash
			"lunch – 2026",
			"3 months – 2026",
		])
			expect(readWhen(t), t).toBeNull();
	});

	it("a month name with no year, or not one of the chip's, stays text", () => {
		for (const t of [
			"march",
			"Mar",
			"14 Mar",
			"mar 26",
			"2026 mar",
			"mar 2026 14",
			"marc 2026",
			"sept 2026",
			"März 2026", // another language's name
			"mars 2026",
			"enero 2026",
			"30 Feb 2026",
			"0 Mar 2026",
			"32 Jan 2026",
			"Jan 0999",
			"last march",
			"this jan",
		])
			expect(readWhen(t), t).toBeNull();
	});

	it("what is not a date stays text", () => {
		for (const t of [
			"2", // a number needs a unit
			"0d", // keeps nothing
			"3 weekend", // a unit is a whole word
			"3min",
			"2026-13",
			"2026-02-30",
			"2025-2026", // no hyphen ranges
			"2026-01 - 2026-03",
			"2026-01 -2026-03",
			"soon",
			"march", // a month name needs its year
			"lunch",
			"before",
			"before lunch",
			"after",
			"between",
			"between 2026-01",
			"between 2026-01 and",
			"between 3 months and today", // a range's ends are days, months, years or periods
			"..",
			"last",
			"this",
			"over",
			"over lunch",
			"ago",
			"<3m ago", // a kept search writes `<3m`: a word after it stays a word
			">3 months ago",
			"before 2026 ago",
			"since",
			"since lunch",
			"up",
			"up to",
			"up to 3 months", // within or older than? Only with ago
			"past",
			"0300", // a year has four digits and is not before 1000
			"3m3",
		])
			expect(readWhen(t), t).toBeNull();
	});
});

describe("the span a value keeps (today is Sun 13 Dec 2026)", () => {
	it("a time back counts calendar days, weeks, months and years, up to now and after", () => {
		expect(span("5w")).toEqual(["2026-11-08", ""]);
		expect(span("3 days")).toEqual(["2026-12-10", ""]);
		expect(span("3m")).toEqual(["2026-09-13", ""]);
		expect(span("1y")).toEqual(["2025-12-13", ""]);
		expect(span("90d")).toEqual(["2026-09-14", ""]);
		expect(span("7d")).toEqual(["2026-12-06", ""]);
	});

	it("a month back from a day the month before does not have ends on that month's last day", () => {
		expect(span("1m", MONDAY, new Date(2026, 2, 31, 9).getTime())).toEqual(["2026-02-28", ""]);
		expect(span("1y", MONDAY, new Date(2028, 1, 29, 9).getTime())).toEqual(["2027-02-28", ""]);
	});

	it("calendar periods; weeks start on the day the language says", () => {
		expect(span("today")).toEqual(["2026-12-13", "2026-12-14"]);
		expect(span("yesterday")).toEqual(["2026-12-12", "2026-12-13"]);
		expect(span("last week")).toEqual(["2026-11-30", "2026-12-07"]);
		expect(span("this week")).toEqual(["2026-12-07", "2026-12-14"]);
		expect(span("this week", SUNDAY)).toEqual(["2026-12-13", "2026-12-20"]);
		expect(span("last week", SUNDAY)).toEqual(["2026-12-06", "2026-12-13"]);
		expect(span("this month")).toEqual(["2026-12-01", "2027-01-01"]);
		expect(span("last month")).toEqual(["2026-11-01", "2026-12-01"]);
		expect(span("this year")).toEqual(["2026-01-01", "2027-01-01"]);
		expect(span("last year")).toEqual(["2025-01-01", "2026-01-01"]);
		// Saturday 6 Feb 2027, weeks from Saturday: this week starts today.
		expect(span("this week", 6, new Date(2027, 1, 6, 8).getTime())).toEqual(["2027-02-06", "2027-02-13"]);
		// January: last month is the December before.
		expect(span("last month", MONDAY, new Date(2027, 0, 10).getTime())).toEqual(["2026-12-01", "2027-01-01"]);
	});

	it("days, months, years and ranges, both ends included", () => {
		expect(span("2026-03-14")).toEqual(["2026-03-14", "2026-03-15"]);
		expect(span("2026-02")).toEqual(["2026-02-01", "2026-03-01"]);
		expect(span("2026")).toEqual(["2026-01-01", "2027-01-01"]);
		expect(span("2026-01..2026-03")).toEqual(["2026-01-01", "2026-04-01"]);
		expect(span("2026-10..")).toEqual(["2026-10-01", ""]);
		expect(span("..2026-03")).toEqual(["", "2026-04-01"]);
		expect(span("between last month, today")).toEqual(["2026-11-01", "2026-12-14"]);
		expect(span("between today and last month")).toEqual(["2026-11-01", "2026-12-14"]);
	});

	it("before keeps up to the start, after from the end, older than before the day back", () => {
		expect(span("<2026-06")).toEqual(["", "2026-06-01"]);
		expect(span("before 2026-03")).toEqual(["", "2026-03-01"]);
		expect(span("after 2026-01-15")).toEqual(["2026-01-16", ""]);
		expect(span("after 2026-06")).toEqual(["2026-07-01", ""]);
		expect(span("before this month")).toEqual(["", "2026-12-01"]);
		expect(span("after last week")).toEqual(["2026-12-07", ""]);
		expect(span("before this year")).toEqual(["", "2026-01-01"]);
		expect(span("before 3 months")).toEqual(["", "2026-09-13"]);
		expect(span(">2027")).toEqual(["2028-01-01", ""]);
	});

	it("words are worked out from the now given, every time", () => {
		const w = readWhen("today") as When;
		expect(spanOf(w, NOW, MONDAY).lo).toBe(day(2026, 12, 13));
		// The window stayed open past midnight.
		expect(spanOf(w, new Date(2026, 11, 14, 0, 5).getTime(), MONDAY).lo).toBe(day(2026, 12, 14));
	});

	it("a change of clocks does not move a day", () => {
		// Europe and the US change clocks in March and October/November; every day still starts at local midnight.
		for (const t of ["2026-03-29", "2026-10-25", "2026-03-08", "2026-11-01"]) {
			const [y, m, d] = t.split("-").map(Number) as [number, number, number];
			const s = spanOf(readWhen(t) as When, NOW, MONDAY);
			expect(new Date(s.lo).getHours()).toBe(0);
			expect(new Date(s.hi).getHours()).toBe(0);
			expect(new Date(s.hi).getDate()).toBe(new Date(y, m - 1, d + 1).getDate());
		}
	});
});

describe("saying a date value", () => {
	const label = (t: string): string => whenLabel(readWhen(t) as When);
	it("in plain words, as the chip reads", () => {
		expect(label("5w")).toBe("past 5 weeks");
		expect(label("1w")).toBe("past week");
		expect(label("90d")).toBe("past 90 days");
		expect(label("last week")).toBe("last week");
		expect(label("today")).toBe("today");
		expect(label("2026-01..2026-03")).toBe("Jan – Mar 2026");
		expect(label("2026-01-05..2026-02")).toBe("5 Jan – Feb 2026");
		expect(label("2025-11..2026-02")).toBe("Nov 2025 – Feb 2026");
		expect(label("2025..2026")).toBe("2025 – 2026");
		expect(label("2026-10..")).toBe("since Oct 2026");
		expect(label("..2026-03")).toBe("up to Mar 2026");
		expect(label("between last month, today")).toBe("last month – today");
		expect(label("before 2026-03")).toBe("before Mar 2026");
		expect(label("after 2026-01-15")).toBe("after 15 Jan 2026");
		expect(label("before 3 months")).toBe("over 3 months ago");
		expect(label("before 1 week")).toBe("over a week ago");
		expect(label("2026-03-14")).toBe("14 Mar 2026");
		expect(label("2026")).toBe("2026");
		expect(label(">2027")).toBe("after 2027");
	});

	it("every month by the first three letters of its name", () => {
		const said = Array.from({ length: 12 }, (_, i) => label(`2026-${String(i + 1).padStart(2, "0")}`));
		expect(said.join(" ")).toBe(
			"Jan 2026 Feb 2026 Mar 2026 Apr 2026 May 2026 Jun 2026 Jul 2026 Aug 2026 Sep 2026 Oct 2026 Nov 2026 Dec 2026",
		);
	});
});

describe("the month form a value being typed begins", () => {
	// Thu 8 Oct 2026, noon.
	const NOON = new Date(2026, 9, 8, 12).getTime();
	const form = (v: string) => monthExample(v, NOON);
	it("a bound's first letters: that bound with this month a year back, as a chip says it", () => {
		expect(form("s")).toBe("since Oct 2025");
		expect(form("since")).toBe("since Oct 2025");
		expect(form("since ")).toBe("since Oct 2025");
		expect(form("b")).toBe("before Oct 2025");
		expect(form("a")).toBe("after Oct 2025");
		expect(form("up")).toBe("up to Oct 2025");
		expect(form("up t")).toBe("up to Oct 2025");
	});

	it("a month's first letters, any case, short or long: its latest month that has begun", () => {
		expect(form("J")).toBe("Jan 2026");
		expect(form("ma")).toBe("Mar 2026");
		expect(form("au")).toBe("Aug 2026");
		expect(form("SEPTEMBER")).toBe("Sep 2026");
		expect(form("oct")).toBe("Oct 2026");
		expect(form("nov")).toBe("Nov 2025");
		expect(form("dec")).toBe("Dec 2025");
	});

	it("letters two forms share pick a bound first, then the earlier month", () => {
		expect(form("s")).toBe("since Oct 2025");
		expect(form("se")).toBe("Sep 2026");
		expect(form("a")).toBe("after Oct 2025");
		expect(form("ap")).toBe("Apr 2026");
		expect(form("ju")).toBe("Jun 2026");
		expect(form("jul")).toBe("Jul 2026");
		expect(form("m")).toBe("Mar 2026");
	});

	it("a bound and a month's first letters (in quotes, where a space keeps the value going)", () => {
		expect(form("since j")).toBe("since Jan 2026");
		expect(form("up to d")).toBe("up to Dec 2025");
		expect(form("before  ma")).toBe("before Mar 2026");
		expect(form("after x")).toBeUndefined();
		// After a month that is not over yet would find nothing: the one a year before.
		expect(form("after o")).toBe("after Oct 2025");
		expect(form("after s")).toBe("after Sep 2026");
		expect(form("since o")).toBe("since Oct 2026");
		expect(monthExample("after j", new Date(2026, 0, 1, 9).getTime())).toBe("after Jan 2025");
		expect(monthExample("after d", new Date(2026, 11, 25, 9).getTime())).toBe("after Dec 2025");
	});

	it("none before a value begins, and none for a value no month form starts with", () => {
		for (const v of ["", " ", "7", "7d", "t", "last", "past", ">j", "between", "upt", "x", "2026-03"])
			expect(form(v)).toBeUndefined();
	});

	it("each form reads back as the date it names", () => {
		for (const v of ["s", "b", "a", "up", "J", "ma", "dec", "since j", "up to d"]) {
			const said = form(v) as string;
			expect(whenLabel(readWhen(said) as When)).toBe(said);
		}
	});
});
