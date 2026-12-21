import { describe, expect, it } from "vitest";
import type { Filter } from "../src/filters/filter";
import { chipWire, choiceNotes, type NoteLookups } from "../src/query/chip-notes";
import type { HostChoice } from "../src/query/normal";
import { scope } from "./query-fixture";

const ATLAS = scope("Atlas", "suggest");
const COBALT = scope("Cobalt", "auto");
const home: Filter = { kind: "tag", tag: "#home" };
const draft: Filter = { kind: "prop", key: "status", value: "draft" };

const TAGGED: Record<string, string[]> = { home: ["a.md", "b.md", "c.md"] };
const MEMBERS: Record<string, string[]> = { atlas: ["b.md", "c.md", "d.md"], cobalt: ["c.md", "e.md"] };
const asked: string[] = [];
const look: NoteLookups = {
	notes: (f) => {
		asked.push(JSON.stringify(f));
		return new Set(f.kind === "tag" ? (TAGGED[f.tag.slice(1)] ?? []) : ["c.md", "d.md"]);
	},
	members: (id) => new Set(MEMBERS[id] ?? []),
};

const choice = (over: Partial<HostChoice>): HostChoice => ({ words: [], filters: [], scopes: [], ...over });
const sorted = (s: ReadonlySet<string> | null): string[] | null => (s ? [...s].sort() : null);

describe("a choice's notes", () => {
	it("are none to keep to for words alone", () => {
		expect(choiceNotes(choice({ words: ["kiosk"] }), look)).toBeNull();
	});

	it("are a filter's notes, or a scope's", () => {
		expect(sorted(choiceNotes(choice({ filters: [home] }), look))).toEqual(["a.md", "b.md", "c.md"]);
		expect(sorted(choiceNotes(choice({ scopes: [[ATLAS]] }), look))).toEqual(["b.md", "c.md", "d.md"]);
	});

	it("are the notes every filter and scope of it keeps", () => {
		expect(sorted(choiceNotes(choice({ filters: [home, draft], scopes: [[ATLAS]] }), look))).toEqual(["c.md"]);
		expect(sorted(choiceNotes(choice({ filters: [home], scopes: [[COBALT]] }), look))).toEqual(["c.md"]);
	});

	it("take a scope piece that names several scopes as any of them", () => {
		expect(sorted(choiceNotes(choice({ scopes: [[ATLAS, COBALT]] }), look))).toEqual([
			"b.md",
			"c.md",
			"d.md",
			"e.md",
		]);
	});
});

describe("the chips as the search takes them", () => {
	it("sends a chip with words to the worker, each choice as text and paths", () => {
		const w = chipWire(
			[
				[
					choice({ words: ["kiosk"], filters: [home] }),
					choice({ words: ['"walnut lamp"'] }),
					choice({ scopes: [[COBALT]] }),
				],
			],
			look,
		);
		expect(w.narrow).toEqual([]);
		expect(w.either).toEqual([
			[
				{ text: "kiosk", paths: ["a.md", "b.md", "c.md"] },
				{ text: '"walnut lamp"' },
				{ paths: ["c.md", "e.md"] },
			],
		]);
	});

	it("works out a chip of notes alone here, as the notes any choice keeps", () => {
		const w = chipWire([[choice({ filters: [home] }), choice({ scopes: [[COBALT]] })]], look);
		expect(w.either).toEqual([]);
		expect(w.narrow.map(sorted)).toEqual([["a.md", "b.md", "c.md", "e.md"]]);
	});

	it("asks for each filter's notes once per search", () => {
		asked.length = 0;
		chipWire(
			[
				[choice({ words: ["kiosk"], filters: [home] }), choice({ words: ["hazel"], filters: [home] })],
				[choice({ filters: [home] }), choice({ filters: [draft] })],
			],
			look,
		);
		expect(asked.filter((a) => a.includes("#home"))).toHaveLength(1);
	});
});
