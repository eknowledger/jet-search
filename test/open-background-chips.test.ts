/** Open in background beside the other things a search can hold: either-or chips, several scopes, a scope alone. */
import { afterEach, describe, expect, it } from "vitest";
import { readerContext } from "../src/query/read";
import { App, type Scope as KeyScope, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import type { View } from "../src/explain/view";
import type { Filter } from "../src/filters/filter";
import { FilterSets } from "../src/filters/sets";
import { type HostScopes, JetHost } from "../src/host";
import { type Entry, JetModal, type ModalHost, type OpenAt, type ScopeView } from "../src/modal/jet-modal";
import type { Scope } from "../src/scopes/model";
import type { Where } from "../src/scopes/where";
import type { Search } from "../src/search";
import { edit } from "./box";
import { notesSearched } from "./searched-notes";

afterEach(() => document.body.replaceChildren());

const item = (path: string): Entry => ({
	type: "item",
	path,
	title: path.replace(/\.md$/, ""),
	titleRanges: [],
	crumb: "",
	meta: "",
	icon: "file-text",
});
const press = (m: JetModal, key: string, mods: Parameters<KeyScope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const background = (m: JetModal) => press(m, "Enter", ["Mod", "Shift"]);
const type = (m: JetModal, text: string) => {
	edit(m, text);
};
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const hints = () => [...document.querySelectorAll(".jet-ft .jet-ht")].map((h) => h.textContent ?? "");
const mark = (title: string) =>
	[...document.querySelectorAll<HTMLElement>(".jet-row")]
		.find((r) => r.querySelector(".jet-rt")?.textContent === title)
		?.querySelector(".jet-l2 .jet-open")?.textContent;
/** The chips in the box's text, as read out. */
const chips = (): string[] =>
	[...document.querySelectorAll(".jet-q .jet-ichip")].map((c) => c.getAttribute("aria-label") ?? "");
/** The joiners that join in the box's text. */
const joined = (): string[] => [...document.querySelectorAll(".jet-q .jet-q-join")].map((c) => c.textContent ?? "");
/** ⌘K, then the action whose label holds `label`. */
const runAction = (m: JetModal, label: string) => {
	press(m, "k", ["Mod"]);
	const input = $(".jet-actq") as HTMLInputElement;
	input.value = label;
	input.dispatchEvent(new Event("input"));
	press(m, "Enter");
};
const actionLabels = (): string[] =>
	[...document.querySelectorAll(".jet-act .jet-actl > *")].map((r) => r.textContent ?? "");
const wait = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe("Open in background on a row found through an either-or chip", () => {
	const known = (k: string): boolean => ["status", "type"].includes(k.toLowerCase());
	const rig = () => {
		const lists: Array<{ text: string; filters: Filter[] }> = [];
		const asked: Array<[string, OpenAt | undefined]> = [];
		const closed: Array<{ text: string; opened: boolean; filters: string }> = [];
		const opened: Array<[string, string]> = [];
		const host: ModalHost = {
			placeholder: "Search notes…",
			list: (text, paint, _scope, filters = []) => {
				lists.push({ text, filters: [...filters] });
				paint([
					{ type: "header", label: "Results", count: 2 },
					item("Tiler invoice.md"),
					item("Grout receipt.md"),
				]);
			},
			open: (p, how) => void opened.push([p, how]),
			hints: () => [
				["↵", "Open"],
				["⌘↵", "New tab"],
			],
			closed: (text, opened, filters = "") => void closed.push({ text, opened, filters }),
			previewOn: () => false,
			setPreviewOn: () => {},
			filters: {
				known,
				values: () => [],
				tags: () => [],
				keys: () => [],
				scopes: () => [],
				complete: () => null,
				fix: () => null,
				preview: () => [],
			},
			actions: () => [
				{ id: "open", label: "Open", icon: "file", group: 0 },
				{ id: "background", label: "Open in background", icon: "square-arrow-down-right", group: 0 },
			],
			act: () => false,
			background: (p, at) => {
				asked.push([p, at]);
				return true;
			},
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		return { m, lists, asked, closed, opened };
	};
	const EITHER: Filter = { kind: "either", choices: [{ text: "invoice" }, { text: "receipt" }] };

	it("opens the row; the chip, the text and the list stay as they are, and the row is marked", () => {
		const { m, lists, asked } = rig();
		type(m, "kitchen (invoice or receipt)");
		expect(joined()).toEqual(["or"]);
		press(m, "ArrowDown");
		const searched = lists.length;
		expect(background(m)).toBe(true);
		expect(asked.map(([p]) => p)).toEqual(["Grout receipt.md"]);
		expect(m.isOpen).toBe(true);
		expect(joined()).toEqual(["or"]);
		expect(m.box.text).toBe("kitchen (invoice or receipt)");
		expect(lists).toHaveLength(searched);
		expect(mark("Grout receipt")).toBe("Opened");
		expect(mark("Tiler invoice")).toBeUndefined();
		// A second press on the same row does nothing.
		background(m);
		expect(asked).toHaveLength(1);
	});

	it("from the ⌘K panel too, and one Esc then closes with the chip remembered", () => {
		const { m, asked, closed } = rig();
		type(m, "kitchen (invoice or receipt)");
		runAction(m, "background");
		expect(asked.map(([p]) => p)).toEqual(["Tiler invoice.md"]);
		expect($(".jet-act")).toBeNull();
		expect(joined()).toEqual(["or"]);
		expect(mark("Tiler invoice")).toBe("Opened");
		press(m, "Escape");
		expect(m.isOpen).toBe(false);
		expect(closed.at(-1)).toEqual({
			text: "kitchen (invoice or receipt)",
			opened: true,
			filters: "(invoice or receipt)",
		});
	});

	it("keeps the mark when the choices are taken out and the list is searched again", () => {
		const { m, lists } = rig();
		type(m, "kitchen (invoice or receipt)");
		background(m);
		type(m, "kitchen");
		expect(joined()).toEqual([]);
		expect(lists.at(-1)?.filters).toEqual([]);
		expect(mark("Tiler invoice")).toBe("Opened");
	});

	it("still joins with or after a row was opened in the background", () => {
		const { m, lists } = rig();
		type(m, "kitchen");
		background(m);
		type(m, "kitchen (invoice or receipt)");
		expect(joined()).toEqual(["or"]);
		expect(lists.at(-1)?.filters).toEqual([EITHER]);
		expect(mark("Tiler invoice")).toBe("Opened");
	});

	it("lets the first Esc let go of a selected chip, and the next one close", () => {
		const { m } = rig();
		type(m, "kitchen status:draft ");
		background(m);
		press(m, "Backspace");
		expect($(".jet-q .jet-ichip")?.hasClass("is-selected")).toBe(true);
		press(m, "Escape");
		expect(m.isOpen).toBe(true);
		expect($(".jet-q .jet-ichip")?.hasClass("is-selected")).toBe(false);
		expect(chips()).toEqual(["status draft"]);
		press(m, "Escape");
		expect(m.isOpen).toBe(false);
	});

	it("opens a row in a new window with the chip on: Jet closes and remembers the chip", () => {
		const { m, opened, closed } = rig();
		type(m, "kitchen (invoice or receipt)");
		press(m, "Enter", ["Mod", "Alt", "Shift"]);
		expect(opened).toEqual([["Tiler invoice.md", "window"]]);
		expect(m.isOpen).toBe(false);
		expect(closed.at(-1)).toEqual({
			text: "kitchen (invoice or receipt)",
			opened: true,
			filters: "(invoice or receipt)",
		});
	});

	it("shows the Background hint right after Open while the box offers to join words", () => {
		const { m } = rig();
		type(m, "kitchen (invoice or receipt)");
		type(m, "kitchen tiles or grout");
		expect(document.querySelector(".jet-q .jet-q-offer")?.textContent).toBe("or");
		const h = hints();
		expect(h.indexOf("⌘⇧↵Background")).toBe(h.indexOf("↵Open") + 1);
	});
});

describe("Open in background with several scopes, in any or all of them", () => {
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
	const SCOPES = [scope("health", "Health"), scope("hm", "Half Marathon")];
	const MEMBERS: Record<string, string[]> = { health: ["a.md", "c.md"], hm: ["c.md", "e.md"] };

	/** The real host over scopes held in memory; Open in background is recorded, not run on a workspace. */
	const setup = () => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		for (const p of Object.values(MEMBERS).flat()) files.set(p, new TFile(p));
		const data = normalizeData(null);
		data.scopes = SCOPES;
		const asked: Array<{ text: string; scope?: Where }> = [];
		const behind: string[] = [];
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
			list: (text: string, paint: (e: Entry[]) => void, scope?: Where) => {
				asked.push({ text, scope });
				paint([{ type: "header", label: "Results", count: 2 }, item("c.md"), item("e.md")]);
			},
			warm: () => {},
			idle: () => {},
		} as unknown as Search;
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
			// Only whether there is one counts here: it puts Explain in the ⌘K list.
			{} as never,
		);
		host.background = (p) => {
			behind.push(p);
			return true;
		};
		const m = new JetModal(app as never, host);
		m.open();
		// Health and Half Marathon, ⇥ on both names: notes in both.
		type(m, "Health and Half Marathon");
		press(m, "Tab");
		type(m, `${m.box.text}pace`);
		return { m, asked, behind };
	};
	/** The scope chips in the box and the joining words between them, as the box reads them. */
	const joined = (m: JetModal): string[] =>
		(m.box.read?.tokens ?? []).flatMap((t) =>
			t.t === "piece" && t.read.t === "scope" ? [t.read.scopes[0]?.name ?? ""] : t.t === "join" ? [t.op] : [],
		);

	it("opens the row with the scopes joined by and; the scopes, the join and the list stay as they are", () => {
		const { m, asked, behind } = setup();
		expect(joined(m)).toEqual(["Health", "and", "Half Marathon"]);
		const searched = asked.length;
		expect(asked.at(-1)).toEqual({ text: "pace", scope: { all: ["health", "hm"] } });
		background(m);
		expect(behind).toEqual(["c.md"]);
		expect(m.isOpen).toBe(true);
		expect(joined(m)).toEqual(["Health", "and", "Half Marathon"]);
		expect(m.box.text).toBe('in:Health and in:"Half Marathon" pace');
		expect(asked).toHaveLength(searched);
		expect(mark("c")).toBe("Opened");
	});

	it("lists Open in background beside the scopes' other join and Explain in ⌘K, and the mark outlives the switch", () => {
		const { m, asked, behind } = setup();
		press(m, "k", ["Mod"]);
		const labels = actionLabels();
		for (const l of ["Open in background", "Open in a new window", "Notes in any scope", "Explain this result"])
			expect(labels.some((x) => x.includes(l))).toBe(true);
		press(m, "Escape");
		runAction(m, "background");
		expect(behind).toEqual(["c.md"]);
		// The other join searches again; the note opened stays marked until Jet closes.
		runAction(m, "any scope");
		expect(joined(m)).toEqual(["Health", "or", "Half Marathon"]);
		expect(asked.at(-1)).toEqual({ text: "pace", scope: ["health", "hm"] });
		expect(mark("c")).toBe("Opened");
		expect(mark("e")).toBeUndefined();
	});
});

describe("Open in background on a search of a scope alone, with nothing typed", () => {
	const SCOPES: ScopeView[] = [{ id: "cobalt", name: "Cobalt", kind: "Projects", members: 34 }];
	/** `in:cobalt ` anywhere is the scope's chip. */
	const READER = readerContext({
		known: () => false,
		scopes: [{ id: "cobalt", name: "Cobalt", aliases: [], kind: "Projects", mode: "suggest" }],
		scopeJoin: "any",
	});
	const view = (head: string): View => ({ tone: "ok", head, detail: null, tables: [], notes: [], setup: [] });
	const rig = () => {
		const explained: Array<{ text: string; scope?: string | string[] }> = [];
		const behind: string[] = [];
		const host: ModalHost = {
			placeholder: "Search notes…",
			list: (_t, paint) => paint([item("Pilot.md"), item("Other.md")]),
			open: () => {},
			hints: () => [
				["↵", "Open"],
				["⌘↵", "New tab"],
			],
			closed: () => {},
			previewOn: () => true,
			setPreviewOn: () => {},
			scopes: {
				card: () => ({ name: "Cobalt", kind: "Projects", mode: "Suggest", rules: [], total: 34, aliases: [] }),
				edit: () => {},
			},
			filters: {
				values: () => [],
				tags: () => [],
				keys: () => [],
				scopes: () => SCOPES,
				complete: () => null,
				fix: () => null,
				preview: () => [],
				reader: () => READER,
			},
			explain: {
				run: (r) => {
					explained.push({ text: r.text, scope: r.scope as string | string[] | undefined });
					return Promise.resolve({ search: view("Listed."), note: null, lines: () => [] });
				},
				find: () => [],
				keep: () => {},
			},
			actions: () => [
				{ id: "background", label: "Open in background", icon: "square-arrow-down-right", group: 0 },
				{ id: "explain", label: "Explain this result", icon: "circle-help", group: 2 },
			],
			act: () => false,
			background: (p) => {
				behind.push(p);
				return true;
			},
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "in:cobalt ");
		return { m, explained, behind };
	};

	it("shows both hints, Background right after Open, and Explain still there once a row is opened", () => {
		const { m } = rig();
		let h = hints();
		expect(h.indexOf("⌘⇧↵Background")).toBe(h.indexOf("↵Open") + 1);
		expect(h).toContain("⌘⇧EExplain");
		background(m);
		h = hints();
		expect(h).toContain("⌘⇧↵Background");
		expect(h).toContain("⌘⇧EExplain");
	});

	it("marks the row with the explanation open, which stays open on it", async () => {
		const { m, behind } = rig();
		press(m, "e", ["Mod", "Shift"]);
		await wait();
		expect($(".jet-modal")?.classList.contains("is-explaining")).toBe(true);
		background(m);
		expect(behind).toEqual(["Pilot.md"]);
		expect(mark("Pilot")).toBe("Opened");
		expect($(".jet-modal")?.classList.contains("is-explaining")).toBe(true);
	});

	it("still explains the scope from ⌘K after a row was opened in the background", async () => {
		const { m, explained, behind } = rig();
		runAction(m, "background");
		expect(behind).toEqual(["Pilot.md"]);
		runAction(m, "explain");
		await wait();
		expect($(".jet-modal")?.classList.contains("is-explaining")).toBe(true);
		expect(explained.at(-1)).toMatchObject({ text: "", scope: "cobalt" });
	});
});
