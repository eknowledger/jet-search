/**
 * Several scopes in one search, joined as the text joins them: side by side as your setting says, by `and` or
 * `or` as typed, in brackets as written; ⇥ on names joined by a word makes them scopes joined by it, inside
 * brackets and beside them too. Typed, pasted and recalled give the same chips and the same search.
 */
import { afterEach, describe, expect, it } from "vitest";
import { edit, layOut } from "./box";
import { item, lastList, opened, press, SCOPES, scope, scopeHost } from "./scope-host";

const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
/** The scope chips and the joiners in the box, as it reads them. */
const joined = (m: { box: { read: import("../src/query/types").Read | null } }): string[] =>
	(m.box.read?.tokens ?? []).flatMap((t) =>
		t.t === "piece" && t.read.t === "scope"
			? [t.read.scopes[0]?.name ?? ""]
			: t.t === "join"
				? [t.op]
				: t.t === "open"
					? ["("]
					: t.t === "close"
						? [")"]
						: [],
	);
const WITH_RD = [...SCOPES, scope("Research and Development", "suggest")];

afterEach(() => document.body.replaceChildren());

describe("several scopes: any of them, or all of them", () => {
	it.each([
		["in:atlas in:health tiles", "any", "atlas|health"],
		["in:atlas in:health tiles", "all", "all:atlas|health"],
		["in:atlas and in:health tiles", "any", "all:atlas|health"],
		["in:atlas and in:health tiles", "all", "all:atlas|health"],
		["in:atlas or in:health ", "all", "atlas|health"],
		["(in:atlas or in:health) tiles", "all", "atlas|health"],
	] as const)("%s, the setting at %s: %s", (text, join, where) => {
		const { host, lists } = scopeHost({ join });
		const m = opened(host);
		edit(m, text);
		expect(lastList(lists)?.where).toBe(where);
	});

	it("or between scopes and words reads as the grammar does: one side each", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:atlas or in:health tiles");
		// In Atlas, or in Health with tiles: a choice, not where the whole search runs.
		expect(lastList(lists)?.where).toBe("everywhere");
		expect(lastList(lists)?.filters[0]?.kind).toBe("either");
	});

	it("a shared name joined by and: the search is in all of them, said so, and ⌘K offers any", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:Photography and in:Atlas tiles");
		expect(lastList(lists)?.where).toBe("atlas");
		expect($(".jet-hscope")?.textContent).toBe("· in Photography and Atlas");
		(m as unknown as { runNoteAction(id: string, p: string): void }).runNoteAction("scope-join", "x.md");
		expect(m.box.text).toBe("(in:Photography or in:Atlas) tiles");
		expect(lastList(lists)?.where).toBe("photo-area|photo-res|atlas");
	});

	it("the card says how the search joins them", () => {
		const { host } = scopeHost();
		const m = opened(host);
		edit(m, "in:atlas and in:health ");
		layOut(m);
		press(m, "Backspace");
		expect($(".jet-card .jet-cj")?.textContent).toBe("This search: notes in Atlas and Health");
	});
});

describe("⇥ on two scope names joined by a word", () => {
	it.each([
		["health or atlas", "in:Health or in:Atlas ", "atlas|health"],
		["health and atlas", "in:Health and in:Atlas ", "all:health|atlas"],
		["health atlas", "in:Health in:Atlas ", "health|atlas"],
	] as const)("%s: both become scopes joined by it", (typed, text, where) => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, typed);
		press(m, "Tab");
		expect(m.box.text).toBe(text);
		expect(new Set(lastList(lists)?.where.replace("all:", "").split("|"))).toEqual(
			new Set(where.replace("all:", "").split("|")),
		);
		expect(lastList(lists)?.where.startsWith("all:")).toBe(where.startsWith("all:"));
	});

	it("typed key by key, pasted, and recalled: the same chips and the same search", () => {
		const out: string[] = [];
		for (const how of ["typed", "pasted", "recalled"] as const) {
			const { host, lists } = scopeHost({
				paint: (text, w) =>
					how === "recalled" && !text.trim() && !w
						? [{ type: "search", query: "in:Health or in:Atlas " }]
						: [item("x.md")],
			});
			const m = opened(host);
			if (how === "typed") {
				for (const ch of "health or atlas") edit(m, m.box.text + ch);
				press(m, "Tab");
			}
			if (how === "pasted") {
				m.box.view.dispatch({ changes: { from: 0, insert: "health or atlas" }, userEvent: "input.paste" });
				press(m, "Tab");
			}
			if (how === "recalled") press(m, "Enter");
			out.push(`${joined(m).join(" ")} → ${lastList(lists)?.where ?? ""}`);
			document.body.replaceChildren();
		}
		expect(out).toEqual([
			"Health or Atlas → health|atlas",
			"Health or Atlas → health|atlas",
			"Health or Atlas → health|atlas",
		]);
	});

	it("a name that holds the word stays whole: one scope", () => {
		const { host, lists } = scopeHost({ scopes: WITH_RD });
		const m = opened(host);
		edit(m, "research and development budget");
		press(m, "Tab");
		expect(m.box.text).toBe('in:"Research and Development" budget');
		expect(lastList(lists)?.where).toBe("research-and-development");
	});

	it("beside a filter, the scope joins it as typed", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "#home or atlas");
		press(m, "Tab");
		expect(m.box.text).toBe("#home or in:Atlas ");
		expect(lastList(lists)?.filters[0]).toMatchObject({ kind: "either" });
	});

	it("with a scope on too, the names are added beside it (Switch off), joined as typed", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "in:cobalt health or atlas");
		press(m, "Tab");
		expect(m.box.text).toBe("in:cobalt in:Health or in:Atlas ");
		// Cobalt and Health side by side, or Atlas: as the grammar reads it.
		expect(joined(m)).toEqual(["Cobalt", "Health", "or", "Atlas"]);
		expect(lastList(lists)?.where).toBe("cobalt|health|atlas");
	});
});

describe("⇥ on names in and beside brackets", () => {
	it.each([
		["(health or amber studio", '(in:Health or in:"Amber Studio" '],
		["(health or amber studio)", '(in:Health or in:"Amber Studio")'],
		["health (kitchen or tiles)", "in:Health (kitchen or tiles)"],
		["(kitchen) health or atlas", "(kitchen) in:Health or in:Atlas "],
	] as const)("%s → %s", (typed, text) => {
		const { host } = scopeHost();
		const m = opened(host);
		edit(m, typed);
		press(m, "Tab");
		expect(m.box.text).toBe(text);
	});

	it("an Auto name in brackets is the scope there, a choice of the search", () => {
		const { host, lists } = scopeHost();
		const m = opened(host);
		edit(m, "(invoice or cobalt) tiles");
		expect(joined(m)).toEqual(["(", "or", "Cobalt", ")"]);
		expect(lastList(lists)?.filters).toEqual([
			{
				kind: "either",
				choices: [{ text: "invoice" }, { filter: { kind: "scope", ids: ["cobalt"], name: "Cobalt" } }],
			},
		]);
	});
});
