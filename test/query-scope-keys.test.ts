/**
 * What the window's scope keys write and say, pure: the line's words for the scopes ⇥ makes, a shared name's next
 * scope, and whether a joiner joins two scopes (the tip says so).
 */
import { describe, expect, it } from "vitest";
import { applyAll } from "../src/query/edit";
import { cycled, cycleSaid, scopeJoinAt, scopesIn, scopesSaid, scopeWritten, sharedAt } from "../src/query/scope-keys";
import { sentence } from "../src/query/readout";
import { CTX, read } from "./query-fixture";

describe("the scopes of a reading, in words", () => {
	it("one scope of a name another scope has: the line's sentence says its kind (in brackets: · parts the sentence), as its chip does", () => {
		expect(sentence(read('in:"Photography Area" tiles'))).toBe("Reads as in Photography (Area) · the words tiles");
		expect(sentence(read("in:Photography tiles"))).toBe("Reads as in Photography · the words tiles");
		expect(sentence(read("in:atlas tiles"))).toBe("Reads as in Atlas · the words tiles");
	});

	it("its scopes only, joined as the text joins them, an or in an and in brackets", () => {
		expect(scopesSaid(read("in:atlas tiles"))).toBe("in Atlas");
		expect(scopesSaid(read('in:atlas or in:"amber studio"'))).toBe("in Atlas or Amber Studio");
		expect(scopesSaid(read("in:atlas in:cobalt tiles"))).toBe("in Atlas or Cobalt");
		expect(scopesSaid(read("(in:atlas or in:cobalt) and in:nebula"))).toBe("in (Atlas or Cobalt) and Nebula");
		expect(scopesSaid(read("tiles #home"))).toBeNull();
	});

	it("the scopes the whole search is in, first typed first", () => {
		expect(scopesIn(read("in:atlas (cobalt or #home) in:nebula")).map((s) => s.id)).toEqual(["atlas", "nebula"]);
		expect(scopesIn(null)).toEqual([]);
	});
});

describe("a shared name's scopes, one after another", () => {
	it("the chip before the caret; all, then each, then all again; said as the line says it", () => {
		const r = read("in:photography tiles");
		const s = sharedAt(r, CTX, r.text.length);
		if (!s) throw new Error("not shared");
		expect(cycleSaid(s)).toBe("Only Photography · Area");
		const next = cycled(r, s, 1);
		expect(next && applyAll(r.text, [next])).toBe('in:"Photography Area" tiles');
		const area = read('in:"Photography Area" tiles');
		const s2 = sharedAt(area, CTX, area.text.length);
		if (!s2) throw new Error("not shared");
		expect(cycleSaid(s2)).toBe("Only Photography · Resource");
		expect(cycleSaid(s2, -1)).toBe("Any Photography");
		expect(sharedAt(read("in:atlas tiles"), CTX, 14)).toBeNull();
	});
});

describe("a joiner between two scopes", () => {
	it("is said to join them where the caret is on it", () => {
		const r = read("in:atlas and in:cobalt tiles");
		expect(scopeJoinAt(r, 10)).toEqual([9, 12]);
		expect(scopeJoinAt(r, 2)).toBeNull();
		expect(scopeJoinAt(read("tiles and #home"), 7)).toBeNull();
	});
});

describe("a scope written at the end", () => {
	it("after a space, a space after it; one of two that share a name with its kind", () => {
		const w = (text: string, s: { name: string; kind: string }) =>
			applyAll(text, scopeWritten(read(text), s, CTX, false));
		expect(w("tiles", { name: "Atlas", kind: "" })).toBe("tiles in:Atlas ");
		expect(w("tiles ", { name: "Amber Studio", kind: "" })).toBe('tiles in:"Amber Studio" ');
		expect(w("tiles", { name: "Photography", kind: "Resource" })).toBe('tiles in:"Photography Resource" ');
		expect(w("", { name: "Atlas", kind: "" })).toBe("in:Atlas ");
	});

	it("with Switch, the scopes the search was in go in the same change", () => {
		const t = "in:atlas tiles";
		expect(applyAll(t, scopeWritten(read(t), { name: "Cobalt", kind: "" }, CTX, true))).toBe("tiles in:Cobalt ");
	});
});

describe("⇥ on names with Switch on", () => {
	it("the scopes the search was in go in the same change; the name left at the end gets its space", async () => {
		const { namesWritten } = await import("../src/query/scope-keys");
		const w = (text: string) => applyAll(text, namesWritten(read(text), CTX, true));
		expect(w("atlas in:cobalt")).toBe("in:Atlas ");
		expect(w("in:cobalt atlas tiles")).toBe("in:Atlas tiles");
		expect(w("tiles atlas")).toBe("tiles in:Atlas ");
	});
});
