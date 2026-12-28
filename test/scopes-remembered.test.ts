/**
 * A search with scopes, remembered: typed letter by letter, pasted, recalled from the recent searches (written by
 * the window as `choose` does) and restored by Persist filters (its words left out on both sides), it reads the same
 * scopes and the same search; and its recent search's row shows the same chips, in the same order, as the box.
 * Over random searches heavy in scopes, through the real host. A failure prints the searches that broke.
 */
import { EditorState } from "@codemirror/state";
import { App } from "obsidian";
import { describe, expect, it } from "vitest";
import { normalizeData } from "../src/data";
import { FilterSets } from "../src/filters/sets";
import { filterLabel } from "../src/filters/filter";
import { type HostScopes, JetHost } from "../src/host";
import { byJet, finishPiece, reading, setReader, written } from "../src/modal/box-read";
import { filtersOnly } from "../src/query/edit";
import { planOf } from "../src/query/plan";
import type { ReaderContext } from "../src/query/read";
import { termOf } from "../src/query/readout";
import type { Read } from "../src/query/types";
import type { Scope } from "../src/scopes/model";
import type { Search } from "../src/search";
import { keptMust, SCOPES } from "./query-fixture";
import { rng, search } from "./query-grammar";
import { notesSearched } from "./searched-notes";

const asScope = (s: (typeof SCOPES)[number]): Scope => ({
	id: s.id,
	name: s.name,
	aliases: [...s.aliases],
	kind: s.kind,
	rules: [{ kind: "folder", path: s.name }],
	combine: "any",
	mode: s.mode,
	source: "manual",
});

const setup = () => {
	const data = normalizeData(null);
	data.scopes = SCOPES.map(asScope);
	data.settings.persistFilters = true;
	const access: HostScopes = {
		all: () => data.scopes,
		ensure: () => {},
		count: () => 1,
		membersOf: () => new Set(),
		ruleCount: () => 0,
		edit: () => {},
		ambiguity: () => null,
		measure: () => {},
	};
	const search = { list: () => {}, warm: () => {}, idle: () => {} } as unknown as Search;
	const app = new App();
	const host = new JetHost(
		app as never,
		notesSearched(app as never),
		() => data,
		() => {},
		() => false,
		() => search,
		undefined,
		access,
		new FilterSets(app as never, notesSearched(app as never)),
	);
	const ctx = host.filters?.reader?.();
	if (!ctx) throw new Error("no reader");
	return { host, data, ctx };
};

const fresh = (ctx: ReaderContext): EditorState =>
	EditorState.create({ extensions: [reading] }).update({ effects: setReader.of(ctx) }).state;
const readOf = (s: EditorState): Read => {
	const r = s.update({ effects: finishPiece.of(null) }).state.field(reading).read;
	if (!r) throw new Error("no reading");
	return r;
};
const typed = (ctx: ReaderContext, text: string): Read => {
	let s = fresh(ctx);
	for (const ch of text) {
		const at = s.selection.main.head;
		s = s.update({
			changes: { from: at, insert: ch },
			selection: { anchor: at + 1 },
			userEvent: "input.type",
		}).state;
	}
	return readOf(s);
};
const pasted = (ctx: ReaderContext, text: string): Read =>
	readOf(fresh(ctx).update({ changes: { from: 0, insert: text }, userEvent: "input.paste" }).state);
const recalled = (ctx: ReaderContext, text: string): Read =>
	readOf(fresh(ctx).update({ changes: { from: 0, insert: text }, annotations: byJet.of(true) }).state);
const restored = (ctx: ReaderContext, text: string): Read =>
	readOf(fresh(ctx).update({ changes: { from: 0, insert: text }, annotations: written.of(true) }).state);

/** Where it runs and what it searches, its places in the text left out. */
const ran = (r: Read): string =>
	JSON.stringify(
		planOf(r, (f) => f),
		(k, v: unknown) => (k === "from" || k === "to" ? undefined : v),
	);
/**
 * What a note must have that Persist filters keeps, its places left out (a quote left open is written closed: the
 * same). A left-out word at the top is a word, which it drops with those that rank.
 */
const musts = (r: Read): string =>
	JSON.stringify(keptMust(r), (k, v: unknown) =>
		k === "from" || k === "to" || k === "text"
			? undefined
			: k === "value" && typeof v === "string"
				? v.replace(/"$/u, "")
				: v,
	);
/** A scope's chip as the box draws it: its name, and its kind where another scope has the name. */
const scopeChip = (t: ReturnType<typeof termOf>): string[] => ["", t.value, ...(t.sub ? [t.sub] : [])];

/** The chips of a reading, in order, as a recent row draws them. */
const chipsOf = (r: Read): string[] =>
	r.tokens.flatMap((t) =>
		t.t === "piece" && t.finished && t.read.t !== "miss"
			? [(t.read.t === "scope" ? scopeChip(termOf(t.read)) : filterLabel(t.read.filter)).join(":")]
			: [],
	);

const searches = (() => {
	const next = rng(0x5e5);
	return Array.from({ length: 600 }, () => search(next, 0.3)).filter((s) => s.trim());
})();

describe("a search with scopes, remembered", () => {
	it("typed, pasted, recalled: the same scopes and the same search", () => {
		const { ctx } = setup();
		const bad: string[] = [];
		for (const s of searches) {
			const want = ran(typed(ctx, s));
			for (const [way, r] of [
				["pasted", pasted(ctx, s)],
				["recalled", recalled(ctx, s)],
			] as const)
				if (ran(r) !== want) bad.push(`${way}: ${s}`);
		}
		expect(bad).toEqual([]);
	});

	it("restored by Persist filters: what a note must have, and where it runs, as typed", () => {
		const { host, ctx } = setup();
		const bad: string[] = [];
		let scoped = 0;
		for (const s of searches) {
			const r = typed(ctx, s);
			if (planOf(r, (f) => f).t !== "query") continue;
			host.closed(s, false, filtersOnly(r));
			const kept = host.restore()?.filters ?? "";
			if (/\bin:|@/u.test(kept)) scoped++;
			const back = restored(ctx, kept ? `${kept} ` : "");
			if (musts(back) !== musts(r)) bad.push(`must: ${s}  →  ${kept}`);
			const where = (x: Read) => {
				const p = planOf(x, (f) => f);
				return p.t === "query" ? JSON.stringify(p.where ?? null) : p.t;
			};
			if (where(back) !== where(r)) bad.push(`where: ${s}  →  ${kept}`);
		}
		expect(scoped).toBeGreaterThan(100);
		expect(bad).toEqual([]);
	});

	it("its recent search's row: the box's chips, in the same order", () => {
		const { host, data, ctx } = setup();
		const bad: string[] = [];
		for (const s of searches) {
			const text = s.trim();
			if (text.length < 2) continue;
			host.closed(text, true);
			const row = host.recents().find((e) => e.type === "search" && e.query === text);
			const parts = row?.type === "search" ? (row.parts ?? []) : [];
			const drawn = parts.flatMap((p) => ("chip" in p ? [p.chip.join(":")] : []));
			if (JSON.stringify(drawn) !== JSON.stringify(chipsOf(recalled(ctx, text)))) bad.push(text);
			data.searches = [];
		}
		expect(bad).toEqual([]);
	});
});
