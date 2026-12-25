import { describe, expect, it } from "vitest";
import { adding, apply, filtersOnly, removing, replacing } from "../src/query/edit";
import { read } from "./query-fixture";

/** The text once the piece starting with `piece` is taken out. */
const without = (text: string, piece: string): string => {
	const r = read(text);
	const e = removing(r, text.indexOf(piece));
	if (!e) throw new Error(`no piece at ${piece}`);
	return apply(text, e);
};

describe("taking a piece out of the text", () => {
	it.each([
		["kitchen #home tiles", "#home", "kitchen tiles"],
		["#home tiles", "#home", "tiles"],
		["tiles #home", "#home", "tiles"],
		["tiles #home ", "#home", "tiles "],
		["kitchen or #home tiles", "#home", "kitchen tiles"],
		["#home or kitchen", "#home", "kitchen"],
		["#home or status:draft or #cobalt", "status:draft", "#home or #cobalt"],
		["(#home or tiles) grout", "#home", "(tiles) grout"],
		["(#home) grout", "#home", "grout"],
		["kitchen and #home", "#home", "kitchen"],
		// Brackets around it alone go with it, and so does the joiner beside them.
		["(status:draft) and tiles", "status:draft", "tiles"],
		["tiles and (#home)", "#home", "tiles"],
		["#cobalt or (#home) tiles", "#home", "#cobalt tiles"],
		["((#home)) grout", "#home", "grout"],
		["((#home) or tiles)", "#home", "(tiles)"],
		// A ) that closes nothing reads as nothing: the joiner beyond it goes, and the ) with it.
		["#home ) or tiles", "#home", "tiles"],
		["tiles or ) #home", "#home", "tiles"],
	])("%s without %s: %s", (text, piece, want) => {
		expect(without(text, piece)).toBe(want);
	});

	it("nothing to take out where no piece starts", () => {
		expect(removing(read("kitchen #home"), 2)).toBe(null);
	});
});

describe("adding a piece at the end", () => {
	it.each([
		["", "#home", "#home "],
		["kitchen", "#home", "kitchen #home "],
		["kitchen ", "#home", "kitchen #home "],
		["kitchen or", "#home", "kitchen or #home "],
	])("%j + %s: %j", (text, piece, want) => {
		expect(apply(text, adding(text, piece))).toBe(want);
	});

	it("a piece still open (a key for its value list) gets no space after it", () => {
		expect(apply("kitchen", adding("kitchen", "status:", true))).toBe("kitchen status:");
	});
});

describe("replacing a piece in place", () => {
	it("writes the new piece where the old one was", () => {
		const text = "kitchen edited:2025 tiles";
		const r = read(text);
		expect(apply(text, replacing(r, text.indexOf("edited"), "edited:past 7 days") ?? adding(text, "x"))).toBe(
			"kitchen edited:past 7 days tiles",
		);
	});
});

describe("the filters of a search, kept without its words", () => {
	it.each([
		["kitchen #home tiles", "#home"],
		["kitchen (#home or #cobalt) status:draft", "(#home or #cobalt) status:draft"],
		["#home and status:draft tiles", "#home status:draft"],
		// What a note must have keeps its words: a choice, a group.
		["#home or budget kitchen", "#home or budget kitchen"],
		["grout (#home or budget)", "(#home or budget)"],
		["(garden or kitchen) #home tiles", "(garden or kitchen) #home"],
		// Words that only rank go, an or that is offered (not yet joining) with them.
		["garden or kitchen", ""],
		["edited:lunch tiles", ""],
		["", ""],
		// Two scopes an and was typed between stay joined by and, not merged as scopes side by side are.
		["kitchen in:atlas and #home cobalt", "in:atlas #home and cobalt"],
		// An or of words that joined beside a bracket is kept in brackets, so it still joins.
		[") in or date (", "(in or date)"],
		// A quote left open is closed, so the bracket after it stays a bracket: a phrase's, or a value's.
		['#home (status:draft "open quote', '#home (status:draft "open quote")'],
		['(#home in:"Cobalt Re', '(#home in:"Cobalt Re")'],
		// So is an operator's bracket Obsidian's search takes, after a quote open in it (#133).
		["(#home or line:(a b", "(#home or line:(a b))"],
		['(#home or line:("a b', '(#home or line:("a b"))'],
		// A left-out word at the top is a word, and goes; in brackets it stays with them.
		["#home -draft", "#home"],
		["#home (-draft)", "#home (-draft)"],
		// Scopes side by side are written back where they were typed, with what stood between them.
		["(cobalt invoice research and development)", "(cobalt invoice research and development)"],
		["(in:atlas tiles and in:cobalt invoice cobalt)", "(in:atlas tiles and in:cobalt invoice cobalt)"],
	])("%j keeps %j", (text, want) => {
		expect(filtersOnly(read(text))).toBe(want);
	});

	it("what it keeps reads as the same filters", () => {
		const text = "grout (#home or status:draft) tiles edited:7d";
		const kept = filtersOnly(read(text));
		expect(filtersOnly(read(kept))).toBe(kept);
		expect(read(kept).tokens.filter((t) => t.t === "piece").length).toBe(3);
	});
});
