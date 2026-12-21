/**
 * A search of each shape the box must read, each read whole: its tokens, its tree, the line under the box and
 * what today's engine is given.
 */
import { describe, expect, it } from "vitest";
import { choiceText, filterText } from "../src/filters/filter";
import { hostPlan } from "../src/query/host-query";
import { sentence } from "../src/query/readout";
import { read, tokens, tree } from "./query-fixture";

const plan = (text: string): string => {
	const p = hostPlan(read(text));
	if (p.t !== "query") return p.t === "boolean" ? `boolean: ${p.why}` : p.t;
	const q = p.query;
	return [
		`text ${JSON.stringify(q.text)}`,
		...(q.scopes.length
			? [`${q.scopeAll ? "all" : "any"} ${q.scopes.map((s) => s.map((x) => x.name).join("|")).join(", ")}`]
			: []),
		...q.filters.map((f) =>
			f.kind === "either" ? `either(${f.choices.map(choiceText).join(" | ")})` : filterText(f),
		),
	].join(" · ");
};

type Probe = { text: string; tokens: string; tree: string; says: string; runs: string };

const PROBES: Probe[] = [
	{
		text: "kitchen invoice or receipt",
		tokens: "kitchen invoice or:offer receipt",
		tree: "and(kitchen, invoice, ~or, receipt)",
		says: "Reads as the words kitchen invoice or receipt",
		runs: 'text "kitchen invoice or receipt"',
	},
	{
		text: "(kitchen invoice or receipt)",
		tokens: "( kitchen invoice or:on receipt )",
		tree: "g(or(and(kitchen, invoice), receipt))",
		says: "Reads as (“kitchen” and “invoice”) or “receipt”",
		runs: 'text "" · either(kitchen invoice | receipt)',
	},
	{
		text: "kitchen (invoice or receipt)",
		tokens: "kitchen ( invoice or:on receipt )",
		tree: "and(kitchen, g(or(invoice, receipt)))",
		says: "Reads as (“invoice” or “receipt”) · the words kitchen",
		runs: 'text "kitchen " · either(invoice | receipt)',
	},
	{
		text: "report (draft notes and summary)",
		tokens: "report ( draft notes and:on summary )",
		tree: "and(report, g(and(draft, notes, summary)))",
		says: "Reads as “draft” and “notes” and “summary” · the words report",
		runs: 'text "report " · either(draft notes summary)',
	},
	{
		text: "to be or not to be",
		tokens: "to be or:offer not to be",
		tree: "and(to, be, ~or, not, to, be)",
		says: "Reads as the words to be or not to be",
		runs: 'text "to be or not to be"',
	},
	{
		text: "edited:2025 or created:2024",
		tokens: "[edited:2025] or:on [created:2024]",
		tree: "or([edited:2025], [created:2024])",
		says: "Reads as edited 2025 or created 2024",
		runs: 'text "" · either(edited:2025 | created:2024)',
	},
	{
		text: "kitchen edited:2025 or created:2024",
		tokens: "kitchen [edited:2025] or:on [created:2024]",
		tree: "or(and(kitchen, [edited:2025]), [created:2024])",
		says: "Reads as (“kitchen” and edited 2025) or created 2024",
		runs: "boolean: mixed choice",
	},
	{
		text: "#home or #cobalt status:draft",
		tokens: "[#home] or:on [#cobalt] [status:draft]",
		tree: "or([#home], and([#cobalt], [status:draft]))",
		says: "Reads as tagged #home or (tagged #cobalt and status draft)",
		runs: "boolean: mixed choice",
	},
	{
		text: "(#home and kitchen) or #cobalt",
		tokens: "( [#home] and:on kitchen ) or:on [#cobalt]",
		tree: "or(g(and([#home], kitchen)), [#cobalt])",
		says: "Reads as (tagged #home and “kitchen”) or tagged #cobalt",
		runs: "boolean: mixed choice",
	},
	{
		text: "in:atlas in:cobalt tiles",
		tokens: "[in Atlas] [in Cobalt] tiles",
		tree: "and(any([in Atlas], [in Cobalt]), tiles)",
		says: "Reads as (in Atlas or in Cobalt) · the words tiles",
		runs: 'text "tiles" · any Atlas, Cobalt',
	},
	{
		text: "in:atlas and in:cobalt tiles",
		tokens: "[in Atlas] and:on [in Cobalt] tiles",
		tree: "and([in Atlas], [in Cobalt], tiles)",
		says: "Reads as in Atlas and in Cobalt · the words tiles",
		runs: 'text "tiles" · all Atlas, Cobalt',
	},
	{
		text: "research and development budget",
		tokens: "[in Research and Development] budget",
		tree: "and([in Research and Development], budget)",
		says: "Reads as in Research and Development · the words budget",
		runs: 'text "budget" · any Research and Development',
	},
	{
		text: "in:cobalt or #home",
		tokens: "[in Cobalt] or:on [#home]",
		tree: "or([in Cobalt], [#home])",
		says: "Reads as in Cobalt or tagged #home",
		runs: "boolean: scope in a choice",
	},
	{
		text: "date past 2024 or date past 2025",
		tokens: "[!date ⇥ after 2024] or:on [!date ⇥ after 2025]",
		tree: "-",
		says: "“date past 2024” isn't a date Jet reads",
		runs: "miss",
	},
	{
		text: "edited:2025 some text date over 2024",
		tokens: "[edited:2025] some text [created:<2024]",
		tree: "and([edited:2025], some, text, [created:<2024])",
		says: "Reads as edited 2025 and created before 2024 · the words some text",
		runs: 'text "some text " · edited:2025 · created:<2024',
	},
];

describe("a search of each shape", () => {
	it.each(PROBES.map((p) => [p.text, p] as const))("%s", (text, p) => {
		expect({
			text,
			tokens: tokens(text),
			tree: tree(text),
			says: sentence(read(text)),
			runs: plan(text),
		}).toEqual(p);
	});

	it("⇥ on an offer writes brackets, and the brackets read as the offer said", () => {
		const offer = read("kitchen invoice or receipt");
		const top = offer.tokens.filter((t) => t.depth === 0);
		const from = top[0]?.from ?? 0;
		const to = top.at(-1)?.to ?? 0;
		const t = offer.text;
		const written = `${t.slice(0, from)}(${t.slice(from, to)})${t.slice(to)}`;
		expect(written).toBe("(kitchen invoice or receipt)");
		expect(tree(written)).toBe("g(or(and(kitchen, invoice), receipt))");
	});
});
