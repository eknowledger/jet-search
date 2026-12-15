/**
 * The number keys with either-or chips and with several scopes: ⌃1 to ⌃9 count the rows those searches
 * draw, digits still type while ⇥ offers an either-or chip, and the footer carries both features' hints.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, type Modifier, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import { type Filter, findFilters } from "../src/filters/filter";
import { FilterSets } from "../src/filters/sets";
import { type HostScopes, JetHost } from "../src/host";
import { keyMap } from "../src/keys/keymap";
import { NTH } from "../src/keys/nth";
import { type Entry, JetModal, type ModalHost, type OpenHow, type ScopeView } from "../src/modal/jet-modal";
import type { Scope } from "../src/scopes/model";
import type { Where } from "../src/scopes/where";
import type { Search } from "../src/search";

type Item = Extract<Entry, { type: "item" }>;
const item = (path: string): Item => ({
	type: "item",
	path,
	title: path.replace(/^.*\//, "").replace(/\.md$/, ""),
	titleRanges: [],
	crumb: "",
	meta: "",
	icon: "file-text",
});
type Opened = [path: string, how: OpenHow];

const press = (m: JetModal, key: string, mods: Modifier[] = []): boolean =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const type = (m: JetModal, text: string): void => {
	m.inputEl.value = text;
	m.inputEl.setSelectionRange(text.length, text.length);
	m.inputEl.dispatchEvent(new Event("input"));
};
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const hint = (): string => ($(".jet-ihint")?.hasClass("is-hidden") ? "" : ($(".jet-ihint")?.textContent ?? ""));
const hints = (): string[] => [...document.querySelectorAll(".jet-ft .jet-ht")].map((h) => h.textContent ?? "");
const chips = (): string[] => [...document.querySelectorAll(".jet-fchip")].map((c) => c.textContent ?? "");
/** The chips and the joining words between them, in order. */
const row = (): string[] =>
	[...document.querySelectorAll(".jet-in .jet-chip:not(.is-hidden) .jet-chl, .jet-in .jet-join")].map(
		(e) => e.textContent ?? "",
	);
/** The list laid out 600 px tall: a header 30 px, a row 44, one under the other. */
const layout = (): void => {
	const el = $(".jet-list") as HTMLElement;
	const rect = (top: number, h: number) => ({ top, bottom: top + h, height: h, left: 0, right: 600 }) as DOMRect;
	Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 600 });
	el.getBoundingClientRect = () => rect(0, 600);
	let y = 0;
	for (const c of el.children) {
		const h = c.classList.contains("jet-h") ? 30 : 44;
		const top = y;
		(c as HTMLElement).getBoundingClientRect = () => rect(top, h);
		y += h;
	}
};

afterEach(() => document.body.replaceChildren());

/** A host whose list answers an either-or chip with its own rows, and anything else with others. */
const eitherHost = (nth: Modifier | null) => {
	const opened: Opened[] = [];
	const asked: Filter[][] = [];
	const host: ModalHost = {
		placeholder: "Search notes…",
		list: (_text, paint, _scope, filters = []) => {
			asked.push([...filters]);
			const either = filters.some((f) => f.kind === "either");
			paint([
				{ type: "header", label: "Results", count: 3 },
				...(either
					? ["Bills/Invoice March.md", "Bills/Receipt — oven.md", "Bills/Invoice April.md"]
					: ["Notes/Kitchen plan.md", "Notes/Kitchen budget.md", "Notes/Kitchen tiles.md"]
				).map(item),
			]);
		},
		open: (path, how) => opened.push([path, how]),
		hints: () => [
			["↵", "Open"],
			["⌘↵", "New tab"],
		],
		closed: () => {},
		previewOn: () => false,
		setPreviewOn: () => {},
		keys: () => ({ map: keyMap(), tap: null, nth }),
		filters: {
			find: (t) => findFilters(t, () => false),
			values: () => [],
			tags: () => [],
			keys: () => [],
			scopes: () => [] as ScopeView[],
			complete: () => null,
			fix: () => null,
			preview: () => [],
		},
	};
	const m = new JetModal(new App() as never, host);
	m.open();
	return { m, opened, asked };
};

describe("the number keys with an either-or chip", () => {
	it("⌃2 opens the second row of the chip's search", () => {
		const { m, opened, asked } = eitherHost("Ctrl");
		type(m, "kitchen invoice or receipt");
		press(m, "Tab");
		expect(chips()).toEqual(["invoiceorreceipt"]);
		expect(asked.at(-1)?.[0]?.kind).toBe("either");
		layout();
		expect(press(m, "2", ["Ctrl"])).toBe(true);
		expect(opened).toEqual([["Bills/Receipt — oven.md", "default"]]);
	});

	it("while ⇥ offers the chip, ⌃1 opens the first row shown, and the offer was not taken", () => {
		const { m, opened, asked } = eitherHost("Ctrl");
		type(m, "invoice or rec");
		expect(hint()).toBe("⇥Either invoice or rec");
		layout();
		press(m, "1", ["Ctrl"]);
		expect(opened).toEqual([["Notes/Kitchen plan.md", "default"]]);
		expect(asked.every((f) => f.length === 0)).toBe(true);
	});

	it("with the key set, a digit without the modifier is left to the box while the offer shows", () => {
		const { m, opened } = eitherHost("Ctrl");
		type(m, "invoice or rec");
		layout();
		expect(press(m, "3")).toBe(false);
		type(m, "invoice or rec3");
		expect(hint()).toBe("⇥Either invoice or rec3");
		expect(opened).toEqual([]);
	});

	it("with the key unset, digits are left to the box while the offer shows, with a modifier or without", () => {
		const { m, opened } = eitherHost(null);
		type(m, "invoice or rec");
		expect(hint()).toBe("⇥Either invoice or rec");
		layout();
		expect(press(m, "3")).toBe(false);
		expect(press(m, "3", ["Ctrl"])).toBe(false);
		type(m, "invoice or rec3");
		expect(hint()).toBe("⇥Either invoice or rec3");
		press(m, "Tab");
		expect(chips()).toEqual(["invoiceorrec3"]);
		expect(opened).toEqual([]);
		expect(hints().join(" ")).not.toContain("Open 1–9");
	});

	it("the modal puts ⌃1–9 right after the host's ↵ while the offer shows, and after the chip is made", () => {
		const { m } = eitherHost("Ctrl");
		type(m, "invoice or rec");
		expect(hints().slice(0, 2)).toEqual(["↵Open", "⌃1–9Open 1–9"]);
		press(m, "Tab");
		expect(hints().slice(0, 2)).toEqual(["↵Open", "⌃1–9Open 1–9"]);
	});
});

const scope = (id: string, name: string): Scope => ({
	id,
	name,
	aliases: [],
	kind: "",
	rules: [{ kind: "folder", path: name }],
	combine: "any",
	mode: "suggest",
	source: "manual",
});
const SCOPES = [
	scope("health", "Health"),
	scope("hm", "Half Marathon"),
	scope("home", "Home"),
	scope("cook", "Cooking"),
];
const MEMBERS: Record<string, string[]> = {
	health: ["a.md", "b.md", "c.md", "d.md"],
	hm: ["c.md", "d.md", "e.md"],
	home: ["h.md"],
	cook: ["k.md"],
};

/** The real host over scopes held in memory; the search answers notes in both Health and Half Marathon. */
const scopesHost = (nth: Modifier | null) => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	for (const p of Object.values(MEMBERS).flat()) files.set(p, new TFile(p));
	const data = normalizeData(null);
	data.scopes = SCOPES;
	if (nth) data.settings.keys[NTH] = { mods: [nth], key: "1" };
	const asked: Array<Where | undefined> = [];
	const access: HostScopes = {
		all: () => data.scopes,
		ensure: () => {},
		count: (id) => MEMBERS[id]?.length ?? 0,
		membersOf: (id) => new Set(MEMBERS[id] ?? []),
		ruleCount: () => 1,
		edit: () => {},
		ambiguity: () => null,
		measure: () => {},
	};
	const search = {
		list: (_text: string, paint: (e: Entry[]) => void, where?: Where) => {
			asked.push(where);
			paint([{ type: "header", label: "Results", count: 2 }, item("c.md"), item("d.md")]);
		},
		warm: () => {},
		idle: () => {},
	} as unknown as Search;
	const host = new JetHost(
		app as never,
		() => data,
		() => {},
		() => false,
		() => search,
		undefined,
		access,
		new FilterSets(app as never),
	);
	const opened: Opened[] = [];
	host.open = (path, how) => void opened.push([path, how]);
	const m = new JetModal(app as never, host);
	m.open();
	return { m, opened, asked };
};
const addScope = (m: JetModal, name: string): void => {
	type(m, name);
	press(m, "Tab");
};

describe("the number keys with scopes joined by and", () => {
	it("⌃2 opens the second note in both scopes", () => {
		const { m, opened, asked } = scopesHost("Ctrl");
		addScope(m, "Health");
		type(m, "and Half Marathon");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "and", "Half Marathon"]);
		type(m, "pace");
		expect(asked.at(-1)).toEqual({ all: ["health", "hm"] });
		layout();
		expect(press(m, "2", ["Ctrl"])).toBe(true);
		expect(opened).toEqual([["d.md", "default"]]);
	});

	it("no note in both: nothing to count, so ⌃1 opens nothing; the footer has ⌫'s Notes in either and ⌃1–9", () => {
		const { m, opened } = scopesHost("Ctrl");
		addScope(m, "Home");
		type(m, "and Cooking");
		press(m, "Tab");
		expect($(".jet-list")?.textContent).toContain("No note is in both Home and Cooking");
		layout();
		expect(press(m, "1", ["Ctrl"])).toBe(true);
		expect(opened).toEqual([]);
		expect(m.isOpen).toBe(true);
		const h = hints();
		expect(h.slice(0, 3)).toEqual(["↵Open", "⌘⇧↵Background", "⌃1–9Open 1–9"]);
		expect(h).toContain("⌫Notes in either");
		// ⌫ still makes it notes in either, and the rows it brings are counted.
		m.inputEl.setSelectionRange(0, 0);
		press(m, "Backspace");
		expect(row()).toEqual(["Home", "or", "Cooking"]);
		type(m, "pace");
		layout();
		press(m, "1", ["Ctrl"]);
		expect(opened).toEqual([["c.md", "default"]]);
	});

	it("with the key unset, the same footer as before: no ⌃1–9", () => {
		const { m } = scopesHost(null);
		addScope(m, "Home");
		type(m, "and Cooking");
		press(m, "Tab");
		const h = hints();
		expect(h).toContain("⌫Notes in either");
		expect(h.join(" ")).not.toContain("Open 1–9");
		expect(press(m, "1", ["Ctrl"])).toBe(false);
	});
});

describe("the footer with Explain for scopes alone", () => {
	it("a scope with nothing typed: ⌃1–9 right after ↵, and Explain still offered", () => {
		const rows = [{ type: "header", label: "Recent", count: 2 } as Entry, item("c.md"), item("d.md")];
		const explaining: ModalHost = {
			placeholder: "",
			list: (_t, paint) => paint(rows),
			open: () => {},
			hints: () => [
				["↵", "Open"],
				["↑↓", "Choose"],
				["⌫", "Remove Cobalt"],
				["Esc", "Clear"],
			],
			closed: () => {},
			previewOn: () => false,
			setPreviewOn: () => {},
			keys: () => ({ map: keyMap(), tap: null, nth: "Ctrl" }),
			scopes: {
				typed: (t) =>
					/^in:cobalt\s/.test(t)
						? {
								applied: {
									scope: { id: "cobalt", name: "Cobalt", kind: "", members: 2 },
									text: "",
									complete: true,
								},
							}
						: {},
				card: () => ({ name: "Cobalt", kind: "", mode: "", rules: [], total: 2, aliases: [] }),
				edit: () => {},
			},
			explain: {
				run: () => Promise.resolve({ search: null, note: null, lines: () => [] }),
				find: () => [],
				keep: () => {},
			},
		};
		const again = new JetModal(new App() as never, explaining);
		again.open();
		type(again, "in:cobalt ");
		expect(again.inputEl.value).toBe("");
		const h = hints();
		expect(h.slice(0, 2)).toEqual(["↵Open", "⌃1–9Open 1–9"]);
		expect(h.some((x) => x.endsWith("Explain"))).toBe(true);
	});
});
