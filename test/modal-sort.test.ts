import { afterEach, describe, expect, it } from "vitest";
import { readerContext } from "../src/query/read";
import { App, Menu, type Scope } from "obsidian";
import { type Entry, JetModal, type ModalHost, type Sort, sortEntries } from "../src/modal/jet-modal";
import type { PinsHost } from "../src/pins/host-pins";
import { Ranks } from "../src/pins/ranks";
import { edit } from "./box";

const item = (path: string, mtime: number, ctime: number, reasons?: string[]): Entry => ({
	type: "item",
	path,
	title: path.replace(/\.md$/, ""),
	titleRanges: [],
	crumb: "",
	meta: "",
	icon: "file-text",
	mtime,
	ctime,
	...(reasons ? { reasons } : {}),
});
const LIST: Entry[] = [
	{ type: "header", label: "Titles", count: 1 },
	item("Beta.md", 3, 1),
	{ type: "header", label: "In text", count: 2 },
	item("Alpha.md", 1, 3, ["type = status-report"]),
	item("Gamma.md", 2, 2),
];
const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const titles = (e: Entry[]) => e.filter((x) => x.type === "item").map((x) => (x as { title: string }).title);

describe("sort", () => {
	afterEach(() => document.body.replaceChildren());

	it("orders the items, one group, the first header's note kept; best match leaves them", () => {
		expect(titles(sortEntries(LIST, "best"))).toEqual(["Beta", "Alpha", "Gamma"]);
		expect(titles(sortEntries(LIST, "edited-new"))).toEqual(["Beta", "Gamma", "Alpha"]);
		expect(titles(sortEntries(LIST, "edited-old"))).toEqual(["Alpha", "Gamma", "Beta"]);
		expect(titles(sortEntries(LIST, "created-new"))).toEqual(["Alpha", "Gamma", "Beta"]);
		expect(titles(sortEntries(LIST, "title"))).toEqual(["Alpha", "Beta", "Gamma"]);
		expect(sortEntries(LIST, "title").filter((e) => e.type === "header")).toEqual([
			{ type: "header", label: "Results", count: 3, note: undefined },
		]);
	});

	it("the header's control opens the menu; ⌘⇧S moves to the next order; reasons show as badges", () => {
		const host: ModalHost = {
			placeholder: "",
			list: (_t, paint) => paint(LIST),
			open: () => {},
			hints: () => [],
			closed: () => {},
			previewOn: () => false,
			setPreviewOn: () => {},
			copyLink: () => {},
			insertLink: () => {},
			create: () => {},
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		edit(m, "x");
		const sort = document.querySelector<HTMLElement>(".jet-sort");
		expect(sort?.textContent).toBe("Best match");
		// The phone style sizes this header by a class on it, not by looking for the control inside.
		expect(sort?.parentElement?.classList.contains("has-sort")).toBe(true);
		sort?.click();
		const menu = (Menu as unknown as { last: { items: Array<{ title: string; click: () => void }> } }).last;
		expect(menu.items.map((i) => i.title)).toContain("Title: A → Z");
		menu.items.find((i) => i.title === "Title: A → Z")?.click();
		expect([...document.querySelectorAll(".jet-row .jet-rt")].map((r) => r.textContent)).toEqual([
			"Alpha",
			"Beta",
			"Gamma",
		]);
		(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press("s", ["Mod", "Shift"] as Parameters<
			Scope["register"]
		>[0]);
		expect(document.querySelector(".jet-sort")?.textContent).toBe("Best match");
		expect(document.querySelector(".jet-rsn")?.textContent).toBe("type = status-report");
	});

	it("asks again in the new order when the pins say it ranks the results otherwise, else sorts what is shown", () => {
		const asked: Sort[] = [];
		const changes: Array<[Sort, Sort]> = [];
		let again = true;
		const host: ModalHost = {
			placeholder: "",
			list: (_t, paint, _s, _f, _m, order) => {
				asked.push(order ?? "best");
				paint(LIST);
			},
			open: () => {},
			hints: () => [],
			closed: () => {},
			previewOn: () => false,
			setPreviewOn: () => {},
			copyLink: () => {},
			insertLink: () => {},
			create: () => {},
			pins: {
				view: () => null,
				rankedIn: () => true,
				asksAgain: (from: Sort, to: Sort) => (changes.push([from, to]), again),
				quick: () => [],
			} as unknown as PinsHost,
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		edit(m, "x");
		asked.length = 0;
		const pick = (title: string): void => {
			document.querySelector<HTMLElement>(".jet-sort")?.click();
			const menu = (Menu as unknown as { last: { items: Array<{ title: string; click: () => void }> } }).last;
			menu.items.find((i) => i.title === title)?.click();
		};
		const selected = (): string | null | undefined =>
			document.querySelector(".jet-row.is-selected .jet-rt")?.textContent;
		// Gamma selected: asked again, it stays selected.
		const press = (key: string, mods: unknown[]): void => {
			(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
		};
		press("ArrowDown", []);
		press("ArrowDown", []);
		expect(selected()).toBe("Gamma");
		pick("Title: A → Z");
		expect(asked).toEqual(["title"]);
		expect(changes).toEqual([["best", "title"]]);
		expect(selected()).toBe("Gamma");
		again = false;
		pick("Best match");
		expect(asked).toEqual(["title"]);
		expect(changes.at(-1)).toEqual(["title", "best"]);
		// Sorted where it is: the rows shown, in Best match's order again.
		expect([...document.querySelectorAll(".jet-row .jet-rt")].map((r) => r.textContent)).toEqual([
			"Beta",
			"Alpha",
			"Gamma",
		]);
		// Nothing typed: the recent notes, whatever the order; ⌘⇧S asks nothing again.
		edit(m, "");
		asked.length = 0;
		again = true;
		press("s", ["Mod", "Shift"]);
		expect(asked).toEqual([]);
	});
});

describe("sort, with the selection not moved", () => {
	afterEach(() => document.body.replaceChildren());

	const rig = (again: boolean) => {
		const host: ModalHost = {
			placeholder: "",
			list: (_t, paint) => paint(LIST),
			open: () => {},
			hints: () => [],
			closed: () => {},
			previewOn: () => false,
			setPreviewOn: () => {},
			...(again
				? {
						pins: {
							view: () => null,
							rankedIn: () => true,
							asksAgain: () => true,
							quick: () => [],
						} as unknown as PinsHost,
					}
				: {}),
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		edit(m, "x");
		return m;
	};
	const selected = (): string | null | undefined =>
		document.querySelector(".jet-row.is-selected .jet-rt")?.textContent;
	const pick = (title: string): void => {
		document.querySelector<HTMLElement>(".jet-sort")?.click();
		const menu = (Menu as unknown as { last: { items: Array<{ title: string; click: () => void }> } }).last;
		menu.items.find((i) => i.title === title)?.click();
	};

	for (const again of [false, true])
		it(`selects the first result of the new order (${again ? "asked again" : "sorted where it is"})`, () => {
			rig(again);
			expect(selected()).toBe("Beta");
			pick("Title: A → Z");
			expect(selected()).toBe("Alpha");
		});
});

describe("sort, with only an unfinished filter in the box", () => {
	afterEach(() => document.body.replaceChildren());

	const HEALTH = { id: "health", name: "Health", kind: "", members: 3 };
	const READER = readerContext({
		known: () => true,
		scopes: [{ id: "health", name: "Health", aliases: [], kind: "", mode: "suggest" }],
		scopeJoin: "any",
	});
	const RECENT: Entry[] = [
		{ type: "header", label: "Recent", count: 3 },
		item("Beta.md", 3, 1),
		item("Gamma.md", 2, 2),
		item("Alpha.md", 1, 3),
	];
	const setup = (pins?: PinsHost) => {
		const lists: Array<[string, string[], string | undefined]> = [];
		const asked: Array<{ text: string; filters: number; sort: string; shown?: string | null }> = [];
		const host: ModalHost = {
			placeholder: "",
			// As the host does: nothing typed and no filter lists the recents, else a search.
			list: (text, paint, _scope, filters = [], _meaning, order) => {
				lists.push([text, filters.map((f) => f.kind), order]);
				paint(!text.trim() && !filters.length ? RECENT : LIST);
			},
			open: () => {},
			hints: () => [],
			closed: () => {},
			previewOn: () => false,
			setPreviewOn: () => {},
			explain: {
				run: (r) => {
					asked.push({ text: r.text, filters: r.filters.length, sort: r.sort, shown: r.shown });
					const v = { tone: "ok" as const, head: "", detail: null, tables: [], notes: [], setup: [] };
					return Promise.resolve({ search: v, note: null, lines: () => [] });
				},
				find: () => [],
				keep: () => {},
			},
			scopes: {
				card: () => ({ name: "", kind: "", mode: "", rules: [], total: 0, aliases: [] }),
				edit: () => {},
			},
			filters: {
				known: () => true,
				reader: () => READER,
				values: () => [],
				tags: () => [],
				keys: () => [],
				scopes: () => [HEALTH],
				complete: () => null,
				fix: () => null,
				preview: () => [],
			},
			...(pins ? { pins } : {}),
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		const type = (text: string) => {
			edit(m, text);
		};
		// Title: A → Z, chosen on a search.
		type("x");
		document.querySelector<HTMLElement>(".jet-sort")?.click();
		const menu = (Menu as unknown as { last: { items: Array<{ title: string; click: () => void }> } }).last;
		menu.items.find((i) => i.title === "Title: A → Z")?.click();
		return { m, type, lists, asked };
	};
	const rows = () => [...document.querySelectorAll(".jet-row .jet-rt")].map((r) => r.textContent);

	it("a scope's recents stay in their own order, as Explain says, and offer no sort", async () => {
		const { m, type, lists, asked } = setup();
		type("in:health ");
		expect(rows()).toEqual(["Beta", "Gamma", "Alpha"]);
		type("in:health tag:wal");
		// The search had nothing to search for: the host listed the recents.
		expect(lists.at(-1)?.slice(0, 2)).toEqual(["", []]);
		expect(rows()).toEqual(["Beta", "Gamma", "Alpha"]);
		expect(document.querySelector(".jet-sort")).toBeNull();
		// Explain is asked about the same search: nothing typed, no filter, so it says opened or edited last first,
		// and the selected row is the scope's recent note, listed under Recent.
		(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press("e", ["Mod", "Shift"] as Parameters<
			Scope["register"]
		>[0]);
		await new Promise((r) => setTimeout(r, 30));
		expect(asked.at(-1)).toEqual({ text: "", filters: 0, sort: "title", shown: "Recent" });
	});

	it("a scope's recents keep their order with a note in them pinned or ranked lower; a search groups them", () => {
		const ranks = Ranks.of({ pinned: ["Alpha.md"], notes: ["Beta.md"], folders: [] });
		const { type } = setup({
			view: () => ranks,
			rankedIn: () => true,
			asksAgain: () => false,
			quick: () => [],
		} as unknown as PinsHost);
		type("in:health ");
		expect(rows()).toEqual(["Beta", "Gamma", "Alpha"]);
		expect(document.querySelector(".jet-row .jet-pinm")).toBeNull();
		// A search puts them in their groups.
		type("in:health x");
		expect(rows()).toEqual(["Alpha", "Gamma", "Beta"]);
		expect(document.querySelector(".jet-row .jet-pinm")).not.toBeNull();
	});

	it("without a scope too: the recents are not sorted", () => {
		const { type } = setup();
		type("tag:wal");
		expect(rows()).toEqual(["Beta", "Gamma", "Alpha"]);
	});

	it("a filter chip and an unfinished one: a new sort asks the host again, in that order", () => {
		const { m, type, lists } = setup();
		type("status:draft ");
		type("status:draft tag:wal");
		const asked = lists.length;
		(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press("s", ["Mod", "Shift"] as Parameters<
			Scope["register"]
		>[0]);
		expect(lists.length).toBe(asked + 1);
		expect(lists.at(-1)).toEqual(["", ["prop"], "best"]);
	});

	it("without a scope, an unfinished filter alone has nothing to explain, as an empty box has not", async () => {
		const { m, type, asked } = setup();
		type("tag:wal");
		const hints = () => [...document.querySelectorAll(".jet-ft .jet-ht")].map((h) => h.textContent).join(" ");
		expect(hints()).not.toContain("Explain");
		press(m, "e", ["Mod", "Shift"]);
		await new Promise((r) => setTimeout(r, 30));
		expect(asked).toHaveLength(0);
		type("tag:wal budget");
		expect(hints()).toContain("Explain");
	});

	it("explains the search the list ran with: or between filters joins them in one either-or filter", async () => {
		const { m, type, lists, asked } = setup();
		type("#garden or #home budget");
		expect(lists.at(-1)?.slice(0, 2)).toEqual(["", ["either"]]);
		press(m, "e", ["Mod", "Shift"]);
		await new Promise((r) => setTimeout(r, 30));
		expect(asked.at(-1)).toMatchObject({ text: "", filters: 1 });
	});

	it("a word typed is a search: sorted as chosen", () => {
		const { type } = setup();
		type("in:health beta");
		expect(rows()).toEqual(["Alpha", "Beta", "Gamma"]);
	});
});
