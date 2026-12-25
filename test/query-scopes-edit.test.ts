/**
 * Scopes written into the search's text, pure: the form Jet writes, ⇥ on the Suggest scopes' names, taking scopes
 * out, and joining the scopes the search is in by `and` or `or`.
 */
import { describe, expect, it } from "vitest";
import { applyAll, naming, scopesJoined, scopeText, topScopes, withoutScopes } from "../src/query/edit";
import { hostPlan } from "../src/query/host-query";
import { readerContext } from "../src/query/read";
import type { Read } from "../src/query/types";
import { ALL, CTX, known, read, scope, SCOPES, tokens } from "./query-fixture";

const named = (text: string, ctx = CTX): string => applyAll(text, naming(read(text, ctx), ctx));
const scopeAll = (r: Read): boolean | null => {
	const p = hostPlan(r);
	return p.t === "query" ? p.query.scopeAll : null;
};

describe("a scope as Jet writes it", () => {
	const odd = [
		scope('The "Big" Plan', "suggest"),
		scope("Plan: 2026", "suggest"),
		scope("Kiosk", "suggest", { id: "kiosk-p", kind: "Projects" }),
		scope("Kiosk", "suggest", { id: "kiosk-c", kind: "Clients" }),
		scope("Kiosk and Co", "suggest"),
	];
	const all = [...SCOPES, ...odd];
	const ctx = readerContext({ known, scopes: all, scopeJoin: "any" });
	const shares = (s: (typeof all)[number]): boolean => all.some((x) => x !== s && x.name === s.name);

	it("in: and the scope's own name, quoted when it holds a space, a quote, a bracket or a colon", () => {
		expect(scopeText({ name: "Atlas", kind: "" })).toBe("in:Atlas");
		expect(scopeText({ name: "Amber Studio", kind: "" })).toBe('in:"Amber Studio"');
		expect(scopeText({ name: "Q3 (draft)", kind: "" })).toBe('in:"Q3 (draft)"');
		expect(scopeText({ name: 'The "Big" Plan', kind: "" })).toBe('in:"The Big Plan"');
		expect(scopeText({ name: "Plan: 2026", kind: "" })).toBe('in:"Plan: 2026"');
		expect(scopeText({ name: "Photography", kind: "Area" }, true)).toBe('in:"Photography Area"');
		expect(scopeText({ name: "Atlas", kind: "" }, false, true)).toBe('in:"Atlas"');
	});

	it("reads back as one finished piece of that scope, for every scope (a shared name: all that share it)", () => {
		for (const s of all) {
			const r = read(scopeText(s, shares(s)), ctx);
			expect(r.tokens.length, s.name).toBe(1);
			const t = r.tokens[0];
			expect(t?.t === "piece" && t.finished && t.read.t === "scope", s.name).toBe(true);
			if (t?.t !== "piece" || t.read.t !== "scope") continue;
			const want = shares(s) ? [s.id] : all.filter((x) => x.name === s.name).map((x) => x.id);
			expect(
				t.read.scopes.map((x) => x.id),
				s.name,
			).toEqual(want);
			// With words after it too.
			const r2 = read(`${scopeText(s, shares(s))} tiles`, ctx);
			expect(
				r2.tokens.map((x) => x.t),
				s.name,
			).toEqual(["piece", "word"]);
		}
	});
});

describe("⇥ on the Suggest scopes' names", () => {
	it("writes in:Name in place of each, as one change", () => {
		expect(named("atlas tiles")).toBe("in:Atlas tiles");
		expect(named("tiles atlas or amber studio")).toBe('tiles in:Atlas or in:"Amber Studio" ');
		expect(named("Amber-Studio grout")).toBe('in:"Amber Studio" grout');
		// A name two scopes share: written once, naming both.
		expect(named("photography tiles")).toBe("in:Photography tiles");
		// Inside brackets and on an or side too: the text means there what it says.
		expect(named("(invoice or atlas)")).toBe("(invoice or in:Atlas)");
		expect(named("kitchen")).toBe("kitchen");
	});

	it("quotes the name when the words after it would make it another scope", () => {
		expect(named("photography area")).toBe('in:"Photography" area');
		expect(tokens(named("photography area"))).toBe("[in Photography|Photography] area");
	});

	it("reads as Auto would read those names there", () => {
		const auto = readerContext({
			known,
			scopes: SCOPES.map((s) => (s.mode === "suggest" ? { ...s, mode: "auto" as const } : s)),
			scopeJoin: "any",
		});
		// Where in the text, and the mode the scope was read in, left out.
		const plan = (r: Read): string =>
			JSON.stringify(hostPlan(r), (k, v: unknown) =>
				k === "from" || k === "to" || k === "mode" ? undefined : v,
			);
		for (const t of ["atlas tiles", "tiles atlas or amber studio", "(invoice or atlas) grout", "photography area"])
			expect(plan(read(named(t))), t).toBe(plan(read(t, auto)));
	});
});

describe("taking scopes out", () => {
	const out = (text: string, top?: boolean): string =>
		applyAll(
			text,
			withoutScopes(read(text), CTX, (_p, t) => top === undefined || t === top),
		);

	it("takes each with its joiner, brackets left empty too, in one change", () => {
		expect(out("in:atlas tiles")).toBe("tiles");
		expect(out("tiles in:atlas and in:cobalt")).toBe("tiles");
		expect(out("in:atlas or cobalt #home")).toBe("#home");
		expect(out("(in:atlas or cobalt) tiles")).toBe("tiles");
		expect(out("(in:atlas or #home) tiles")).toBe("(#home) tiles");
		expect(out("kitchen")).toBe("kitchen");
	});

	it("only the scopes the whole search is in, when asked", () => {
		expect(out("in:atlas (cobalt or #home) tiles", true)).toBe("(cobalt or #home) tiles");
	});
});

describe("joining the scopes by and or or", () => {
	const joined = (text: string, op: "and" | "or", ctx = CTX): string =>
		applyAll(text, scopesJoined(read(text, ctx), op, ctx));

	it("writes them side by side where the first was, the joiner between each two", () => {
		expect(joined("in:atlas in:cobalt tiles", "and")).toBe("in:atlas and in:cobalt tiles");
		expect(joined("in:atlas or in:cobalt", "and")).toBe("in:atlas and in:cobalt");
		expect(joined("in:atlas and in:cobalt", "or")).toBe("(in:atlas or in:cobalt)");
		expect(joined("in:atlas and in:cobalt in:nebula", "or")).toBe("(in:atlas or in:cobalt or in:nebula)");
		// An or goes in brackets, so it stays one choice beside the rest of the search, and what is typed after it.
		expect(joined("in:atlas and in:cobalt tiles", "or")).toBe("(in:atlas or in:cobalt) tiles");
		expect(joined("(in:atlas or in:cobalt) tiles", "and")).toBe("in:atlas and in:cobalt tiles");
		expect(joined("#home in:atlas in:cobalt tiles", "and")).toBe("#home in:atlas and in:cobalt tiles");
		// Words between them: the second is written beside the first.
		expect(joined("in:atlas tiles in:cobalt", "and")).toBe("in:atlas and in:cobalt tiles");
		// One scope, or none the whole search is in: nothing to join.
		expect(joined("in:atlas tiles", "or")).toBe("in:atlas tiles");
		expect(joined("in:atlas or #home", "and")).toBe("in:atlas or #home");
	});

	it("or gives any of them, and gives all, the two go back and forth, and only joiners and brackets change", () => {
		const parts = (x: string): string =>
			x
				.replace(/[()]|\b(?:and|or)\b/gu, " ")
				.split(/\s+/u)
				.filter(Boolean)
				.sort()
				.join(" ");
		for (const ctx of [CTX, ALL])
			for (const t of [
				"in:atlas in:cobalt tiles",
				"in:atlas and in:cobalt tiles",
				"in:atlas or in:cobalt",
				"in:atlas and in:cobalt in:nebula",
				"#home in:atlas in:cobalt grout",
				"in:atlas tiles in:cobalt",
			]) {
				const any = joined(t, "or", ctx);
				const all = joined(t, "and", ctx);
				const at = `${t} (${ctx.scopeJoin})`;
				expect(scopeAll(read(any, ctx)), at).toBe(false);
				expect(scopeAll(read(all, ctx)), at).toBe(true);
				expect(joined(joined(any, "and", ctx), "or", ctx), at).toBe(any);
				expect(joined(joined(all, "or", ctx), "and", ctx), at).toBe(all);
				expect(parts(any), at).toBe(parts(t));
				expect(parts(all), at).toBe(parts(t));
			}
	});

	it("the scopes the whole search is in", () => {
		expect(topScopes(read("in:atlas (cobalt or #home) in:nebula")).map((t) => t.from)).toEqual([0, 27]);
		expect(topScopes(read("(in:atlas or cobalt) tiles")).map((t) => t.from)).toEqual([1, 13]);
		expect(topScopes(read("in:atlas or #home")).length).toBe(0);
	});
});
