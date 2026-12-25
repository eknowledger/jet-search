import { describe, expect, it } from "vitest";
import { tokenize } from "../src/query/tokens";

/** The tokens as text: words as they are, brackets as `(` and `)`. */
const toks = (text: string): string[] => tokenize(text).map((t) => text.slice(t.from, t.to));
const kinds = (text: string): string[] => tokenize(text).map((t) => t.t);

describe("cutting the text into words and brackets", () => {
	it("splits at whitespace of any kind", () => {
		expect(toks("kitchen  invoice\treceipt")).toEqual(["kitchen", "invoice", "receipt"]);
		expect(toks("  ")).toEqual([]);
		expect(toks("")).toEqual([]);
		expect(toks("a b　c")).toEqual(["a", "b", "c"]);
	});

	it("keeps a quoted phrase whole, and an unclosed quote runs to the end", () => {
		expect(toks('a "rock and roll" b')).toEqual(["a", '"rock and roll"', "b"]);
		expect(toks('a "rock and')).toEqual(["a", '"rock and']);
		expect(toks('status:"in progress" x')).toEqual(['status:"in progress"', "x"]);
		expect(toks('in:"Amber Studio"')).toEqual(['in:"Amber Studio"']);
		expect(toks('"(not a group)"')).toEqual(['"(not a group)"']);
	});

	it("splits brackets off a word's edges, but not out of the word", () => {
		expect(toks("(#home and kitchen) or #cobalt")).toEqual(["(", "#home", "and", "kitchen", ")", "or", "#cobalt"]);
		expect(kinds("(#home")).toEqual(["open", "word"]);
		expect(kinds("#cobalt)")).toEqual(["word", "close"]);
		expect(toks("f(x)")).toEqual(["f(x)"]);
		expect(toks("(f(x))")).toEqual(["(", "f(x)", ")"]);
		expect(toks("((a")).toEqual(["(", "(", "a"]);
		expect(toks("a))")).toEqual(["a", ")", ")"]);
		expect(toks("()")).toEqual(["(", ")"]);
		expect(toks("( a )")).toEqual(["(", "a", ")"]);
		expect(toks('("rock and roll")')).toEqual(["(", '"rock and roll"', ")"]);
		expect(toks("f(x")).toEqual(["f(x"]);
		// A `)` that closes nothing in its word ends it.
		expect(toks("a)b")).toEqual(["a", ")", "b"]);
		expect(toks("(#a or #b)(#c or #d)")).toEqual(["(", "#a", "or", "#b", ")", "(", "#c", "or", "#d", ")"]);
		expect(toks("(a)(b)")).toEqual(["(", "a", ")", "(", "b", ")"]);
		expect(toks(")a")).toEqual([")", "a"]);
	});

	it("keeps a link and a bracketed filter whole, spaces and all", () => {
		expect(toks("links:[[A note (draft)]] x")).toEqual(["links:[[A note (draft)]]", "x"]);
		expect(toks("[status: in progress] x")).toEqual(["[status: in progress]", "x"]);
		expect(toks("([status: in progress])")).toEqual(["(", "[status: in progress]", ")"]);
		// Not a filter's shape, or never closed: an ordinary word.
		expect(toks("[see this] x")).toEqual(["[see", "this]", "x"]);
		expect(toks("links:[[open")).toEqual(["links:[[open"]);
	});

	it("leaves what Obsidian's own operators and a regex take to them, brackets and spaces included", () => {
		expect(toks("line:(tomatoes compost)")).toEqual(["line:(tomatoes compost)"]);
		expect(toks("kitchen -section:(draft notes) #home")).toEqual(["kitchen", "-section:(draft notes)", "#home"]);
		expect(toks("task-todo:(call (the) shop) x")).toEqual(["task-todo:(call (the) shop)", "x"]);
		expect(toks('line:("a )" b) x')).toEqual(['line:("a )" b)', "x"]);
		expect(toks("(line:(a b) or #home)")).toEqual(["(", "line:(a b)", "or", "#home", ")"]);
		// Still being typed: to the end, as an open quote is.
		expect(toks("line:(tomatoes comp")).toEqual(["line:(tomatoes comp"]);
		expect(toks('line:("a b) #x')).toEqual(['line:("a b) #x']);
		// A Hebrew abbreviation's quote mark opens no phrase in it either.
		expect(toks('line:(דו"ח x) #home')).toEqual(['line:(דו"ח x)', "#home"]);
		expect(toks("/(tomato compost)/ x")).toEqual(["/(tomato compost)/", "x"]);
		// Not an operator, or no bracket after it: the brackets are Jet's.
		expect(toks("status:(a b)")).toEqual(["status:(a", "b", ")"]);
		expect(toks("line:a b)")).toEqual(["line:a", "b", ")"]);
		expect(toks("ab/c d/")).toEqual(["ab/c", "d/"]);
	});

	it("reads a Hebrew abbreviation's quote mark as part of its word", () => {
		expect(toks('דו"ח or x')).toEqual(['דו"ח', "or", "x"]);
		expect(toks('(דו"ח)')).toEqual(["(", 'דו"ח', ")"]);
	});

	it("gives each token where it is", () => {
		expect(tokenize(" (ab) ")).toEqual([
			{ t: "open", from: 1, to: 2 },
			{ t: "word", from: 2, to: 4 },
			{ t: "close", from: 4, to: 5 },
		]);
	});
});
