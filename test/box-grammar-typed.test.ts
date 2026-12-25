import "./obsidian-mock";
import { describe, expect, it } from "vitest";
import { readerContext, readSearch } from "../src/query/read";
import { dateFixOf, searchWords } from "../src/query/readout";
import type { Read } from "../src/query/types";
import { SearchBox } from "../src/modal/search-box";

/** Searches typed as a person types them: letter by letter, spaces where they fall. */
const ctx = readerContext({ known: (k) => k === "status" || k === "date", scopes: [], scopeJoin: "any" });
const make = () => {
	const box = new SearchBox(document.body.createDiv(), {
		placeholder: "",
		attrs: {},
		on: { edited: () => {}, moved: () => {}, clicked: () => {}, keydown: () => {}, scrolled: () => {} },
	});
	box.setReader(ctx);
	return box;
};
const keys = (box: SearchBox, text: string) => {
	for (const ch of text) box.view.dispatch(box.view.state.replaceSelection(ch), { userEvent: "input.type" });
};
/** Each piece as read: its text, what it reads as, and … while it is being typed. */
const pieces = (r: Read | null) =>
	(r?.tokens ?? []).flatMap((t) =>
		t.t === "piece"
			? [
					`${r?.text.slice(t.from, t.to)}=${t.read.t === "filter" ? t.read.filter.kind : t.read.t}${t.finished ? "" : "…"}`,
				]
			: [],
	);
const read = (text: string) => pieces(readSearch(text, ctx));

describe("spaces after a key's colon are nothing", () => {
	it("a date key reads the words after the spaces", () => {
		expect(read("edited: past 3 weeks")).toEqual(["edited: past 3 weeks=edited"]);
		expect(read("edited:   past 3 weeks")).toEqual(["edited:   past 3 weeks=edited"]);
		expect(read("created: after 2024")).toEqual(["created: after 2024=created"]);
	});
	it("a property key reads the word after the spaces", () => {
		expect(read("status: draft")).toEqual(["status: draft=prop"]);
		expect(read('status:  "in progress"')).toEqual(['status:  "in progress"=prop']);
	});
	it("a word that is no key stays a word, with the word after it", () => {
		expect(read("note: kitchen")).toEqual([]);
	});
});

describe("date: with a date's words reads as a date", () => {
	it("date:past 3 weeks, date:after 2024 and date: after 2024", () => {
		expect(read("date:past 3 weeks")).toEqual(["date:past 3 weeks=created"]);
		expect(read("date:after 2024")).toEqual(["date:after 2024=created"]);
		expect(read("date: after 2024")).toEqual(["date: after 2024=created"]);
	});
	it("date:up, and a near miss's word after date:, are a date being typed, never the property", () => {
		const box = make();
		keys(box, "date:up ");
		expect(pieces(box.read)).toEqual(["date:up=miss…"]);
		keys(box, "to 2024");
		expect(pieces(box.read)).toEqual(["date:up to 2024=created…"]);
		expect(read("date:up")).toEqual(["date:up=miss"]);
		expect(read("date:from 2024")).toEqual(["date:from 2024=miss"]);
		expect(read("date: until 2024")).toEqual(["date: until 2024=miss"]);
	});
	it("a date's words cut short stay being typed until the date reads", () => {
		const box = make();
		keys(box, "edited:between 14 Jan ");
		expect(pieces(box.read)).toEqual(["edited:between 14 Jan=miss…"]);
		keys(box, "2025 and 3 Mar 2026 ");
		expect(pieces(box.read)).toEqual(["edited:between 14 Jan 2025 and 3 Mar 2026=edited"]);
	});
	it("date: with a value that is no date's word is still the property", () => {
		expect(read("date:2026-10-14")).toEqual(["date:2026-10-14=prop"]);
	});
});

describe("a date is not finished while its words may go on", () => {
	it("typing date:past 2024 makes no chip before 2024", () => {
		const box = make();
		keys(box, "date:past ");
		expect(pieces(box.read)).toEqual(["date:past=miss…"]);
		keys(box, "2024");
		expect(pieces(box.read).at(-1)).toMatch(/^date:past 2024=miss/u);
	});
	it("typing ago after edited:over 3 months keeps its chip, then the two are one chip", () => {
		const box = make();
		const chips = () => [...box.view.contentDOM.querySelectorAll(".jet-ichip")].map((c) => c.textContent);
		keys(box, "edited:over 3 months ");
		expect(pieces(box.read)).toEqual(["edited:over 3 months=edited"]);
		const chip = chips();
		expect(chip).toHaveLength(1);
		for (const ch of "ag") {
			keys(box, ch);
			expect(pieces(box.read)).toEqual(["edited:over 3 months=edited"]);
			expect(chips()).toEqual(chip);
		}
		keys(box, "o ");
		expect(pieces(box.read)).toEqual(["edited:over 3 months ago=edited"]);
		expect(chips()).toEqual(chip);
	});
	it("typing edited: past 3 weeks is one piece being typed until it reads", () => {
		const box = make();
		keys(box, "edited: ");
		expect(pieces(box.read)).toEqual(["edited:=miss…"]);
		keys(box, "past 3 weeks");
		expect(pieces(box.read)).toEqual(["edited: past 3 weeks=edited…"]);
		keys(box, " ");
		expect(pieces(box.read)).toEqual(["edited: past 3 weeks=edited"]);
	});
});

describe("a bracket that closes nothing is a miss", () => {
	it("a ) with no ( before it is said, and left out of the search", () => {
		const r = readSearch(") health or half marathon )", ctx);
		expect(r.stray).toEqual({ from: 0, to: 1 });
		expect(searchWords(r)).toBe("health or half marathon");
		expect(readSearch("(health or half marathon) )", ctx).stray).toEqual({ from: 26, to: 27 });
	});
	it("balanced brackets, and one still open while typed, are no miss", () => {
		expect(readSearch("(health or half marathon)", ctx).stray).toBe(null);
		expect(readSearch("(health or half", ctx).stray).toBe(null);
		expect(readSearch("f(x) cobalt", ctx).stray).toBe(null);
	});
});

describe("a bracket of Obsidian's own operators is theirs (#133)", () => {
	it("is no miss, and the search keeps the operator as typed", () => {
		for (const text of [
			"line:(tomatoes compost)",
			"kitchen -block:(a (b) c)",
			"/(tomato compost)/",
			"match-case:(a b)",
			"/home and work/",
			"/a or b/",
		]) {
			const r = readSearch(text, ctx);
			expect(r.stray).toBe(null);
			expect(searchWords(r)).toBe(text);
		}
	});
});

describe("a near-miss date waits for its words, its fix offered", () => {
	it("date:past 2024 then a space waits, and ⇥ would write after 2024", () => {
		const box = make();
		keys(box, "date:past 2024 ");
		expect(pieces(box.read)).toEqual(["date:past 2024=miss…"]);
		expect(box.read && dateFixOf(box.read)?.text).toBe("after 2024");
		box.finish();
		expect(pieces(box.read)).toEqual(["date:past 2024=miss"]);
	});
	it("date:from 3 weeks then ago grows the same near miss, never shown finished on the way", () => {
		const box = make();
		keys(box, "date:from 3 weeks ");
		expect(pieces(box.read)).toEqual(["date:from 3 weeks=miss…"]);
		keys(box, "ago ");
		expect(pieces(box.read)).toEqual(["date:from 3 weeks ago=miss…"]);
		expect(box.read && dateFixOf(box.read)?.text).toBe("since 3 weeks ago");
	});
	it("a date's words stop at a piece of its own", () => {
		expect(read("edited:up to links:[[Hazel notes]]")).toEqual([
			"edited:up to=miss",
			"links:[[Hazel notes]]=links",
		]);
		expect(read("edited:past #home")).toEqual(["edited:past=miss", "#home=tag"]);
	});
});

describe("the spaced form reads as the glued one", () => {
	it("date:up to 2024 and date: up to 2024 are both a date", () => {
		expect(read("date:up to 2024")).toEqual(["date:up to 2024=created"]);
		expect(read("date: up to 2024")).toEqual(["date: up to 2024=created"]);
	});
	it("a value glued or spaced: -1 and a link are values, a joiner and a filter are not", () => {
		expect(read("status: -1")).toEqual(read("status:-1").map((x) => x.replace("status:", "status: ")));
		expect(read("status: https://x.y")).toEqual(["status: https://x.y=prop"]);
		expect(read("status: or draft")).toEqual([]);
		expect(read("status: -draft")).toEqual([]);
		expect(read("status: edited:2025")).toEqual(["edited:2025=edited"]);
	});
	it("date>past, with the caret past its space, is still being typed", () => {
		const box = make();
		keys(box, "date>past ");
		expect(pieces(box.read)).toEqual(["date>past=miss…"]);
	});
});
