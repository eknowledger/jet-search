/**
 * The reader's test setup: invented scopes and property keys, and the tokens and tree written short, so a table of
 * cases reads as what the box shows.
 */
import type { Filter } from "../src/filters/filter";
import { filterText } from "../src/filters/filter";
import type { HostPlan } from "../src/query/host-query";
import type { HostChoice } from "../src/query/normal";
import { readSearch, readerContext, type ReaderContext } from "../src/query/read";
import type { ScopeName } from "../src/query/scopes";
import { leftOut, readout, type Say } from "../src/query/readout";
import type { Node, Read, Reading, Span, Token } from "../src/query/types";

export const scope = (name: string, mode: ScopeName["mode"], extra: Partial<ScopeName> = {}): ScopeName => ({
	id: name.toLowerCase().replace(/ /g, "-"),
	name,
	aliases: [],
	kind: "",
	mode,
	...extra,
});

export const SCOPES: ScopeName[] = [
	scope("Cobalt", "auto"),
	scope("Research and Development", "auto"),
	// A numbers-only alias: a scope's after `in:` and `@` only.
	scope("Atlas", "suggest", { aliases: ["7"] }),
	scope("Amber Studio", "suggest"),
	scope("Nebula", "in-only"),
	// A longer name that starts with an Auto scope's.
	scope("Cobalt Research", "suggest"),
	// Two scopes of one name, told apart by their kinds.
	scope("Photography", "suggest", { id: "photography-area", kind: "Area" }),
	scope("Photography", "suggest", { id: "photography-resource", kind: "Resource" }),
	// A name with brackets in it.
	scope("Q3 (draft)", "suggest"),
];

const KEYS = new Set(["status", "type", "project"]);
export const known = (k: string): boolean => KEYS.has(k.toLowerCase());

export const CTX: ReaderContext = readerContext({ known, scopes: SCOPES, scopeJoin: "any" });
export const ALL: ReaderContext = readerContext({ known, scopes: SCOPES, scopeJoin: "all" });

export const read = (text: string, ctx: ReaderContext = CTX, open?: Span): Read => readSearch(text, ctx, open);

const said = (f: Filter): string => filterText(f);
const reading = (r: Reading): string =>
	r.t === "filter" ? said(r.filter) : `in ${r.scopes.map((s) => s.name).join("|")}`;

/** A token, short: `kitchen`, `[#home]`, `[in Cobalt]`, `or:on`, `(`, `)`, `![date ⇥ after 2024]`, `…[#ho]`. */
export const tokenText = (t: Token): string => {
	switch (t.t) {
		case "word":
			return t.text;
		case "join":
			return `${t.op}:${t.state}`;
		case "open":
			return "(";
		case "close":
			return ")";
		case "piece": {
			const r = t.read;
			const body = r.t === "miss" ? `!${r.of}${r.fix ? ` ⇥ ${r.fix.text}` : ""}` : reading(r);
			return `${t.finished ? "" : "…"}[${body}]`;
		}
	}
};

export const tokens = (text: string, ctx: ReaderContext = CTX, open?: Span): string =>
	read(text, ctx, open).tokens.map(tokenText).join(" ");

/** The tree, short: `and(a, b)`, `or(a, b)`, `any(scopes…)`, `g(…)` for a bracket group, `~or` for an offer. */
export const treeText = (n: Node | null): string => {
	if (!n) return "-";
	switch (n.t) {
		case "word":
			return n.offer ? `~${n.text}` : n.text;
		case "piece":
			return `[${reading(n.read)}]`;
		case "group":
			return `g(${treeText(n.e)})`;
		case "and":
			return `and(${n.all.map(treeText).join(", ")})`;
		case "or":
			return `${n.scopes ? "any" : "or"}(${n.alts.map(treeText).join(", ")})`;
	}
};

export const tree = (text: string, ctx: ReaderContext = CTX, open?: Span): string =>
	treeText(read(text, ctx, open).tree);

/**
 * What the search runs, short: the ranked text, the scopes (`any`/`all`), each filter as typed, and each chip as
 * `either(…)` with its choices `|`-joined, a choice being its words, filters and `in:` scopes; or why not.
 */
export const planText = (p: HostPlan): string => {
	if (p.t !== "query") return p.t === "unsupported" ? `unsupported: ${p.why}` : p.t;
	const q = p.query;
	const names = (s: readonly ScopeName[]): string => s.map((x) => x.name).join("|");
	const choice = (c: HostChoice): string =>
		[...c.words, ...c.filters.map(said), ...c.scopes.map((s) => `in:${names(s)}`)].join(" ");
	return [
		`text ${JSON.stringify(q.text)}`,
		...(q.scopes.length ? [`${q.scopeAll ? "all" : "any"} ${q.scopes.map(names).join(", ")}`] : []),
		...q.filters.map(said),
		...q.chips.map((chip) => `either(${chip.map(choice).join(" | ")})`),
	].join(" · ");
};

/**
 * What the line says a note must have, but a left-out word at the top: what Persist filters keeps, which drops
 * every word at the top with those that rank (`(-draft)`, in brackets, it keeps).
 */
export const keptMust = (r: Read): Say[] => {
	const o = readout(r);
	if (!o || !r.tree || o.whole) return o?.must ?? [];
	// The top's nodes the line puts after Only, in order: each one's part of `must`.
	const top = (r.tree.t === "and" ? r.tree.all : [r.tree]).filter((n) => n.t !== "word" || leftOut(n.text));
	return o.must.filter((_, i) => top[i]?.t !== "word");
};
