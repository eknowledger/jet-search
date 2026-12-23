import { describe, expect, it } from "vitest";
import { adding, apply, removing, replacing } from "../src/query/edit";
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
