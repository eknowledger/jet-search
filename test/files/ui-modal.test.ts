import { afterEach, describe, expect, it, vi } from "vitest";
import { App, Menu, type Scope } from "obsidian";
import { type Entry, firstResult, JetModal, type ModalHost, type OpenAt } from "../../src/modal/jet-modal";
import { composeResults, fileItem, type FilesLayout } from "../../src/files/ui/layout";
import { edit } from "../box";

const note = (name: string): Extract<Entry, { type: "item" }> => ({
	type: "item",
	path: `${name}.md`,
	title: name,
	titleRanges: [],
	crumb: "",
	meta: "",
	icon: "file-text",
});
const file = (path: string, units = [3, 7, 9]) =>
	fileItem(
		{ path, pages: 12, units: units.map((n) => ({ n })), mtime: 0, ctime: 0, size: 1 },
		new Map(units.map((n) => [`${path}#${n}`, { n, label: `page ${n}`, text: `line of page ${n}`, marks: [] }])),
		[],
		0,
	);
const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const rows = () =>
	[...document.querySelectorAll(".jet-list > div")].map((r) =>
		r.classList.contains("fx-strip") ? "LINE" : (r.querySelector(".jet-rt")?.textContent ?? r.className),
	);
const selected = () => document.querySelector(".jet-row.is-selected .jet-rt")?.textContent;

type Painter = (entries: Entry[], status?: string) => void;

const fakeHost = () => {
	let layout: FilesLayout = "block";
	let painter: Painter | null = null;
	const opened: Array<[string, OpenAt | undefined]> = [];
	const state = {
		notes: [note("A"), note("B"), note("C")] as Entry[],
		files: null as ReturnType<typeof file>[] | null,
		/** What nothing typed lists (the recent searches). */
		recents: [] as Entry[],
	};
	const draw = () =>
		painter?.(composeResults({ notes: state.notes, files: state.files, layout, phase: "ready", filesOnly: false }));
	const host: ModalHost = {
		placeholder: "",
		list: (t, paint) => {
			painter = paint;
			if (t) draw();
			else paint(state.recents);
		},
		open: (p, _how, at) => opened.push([p, at]),
		hints: (_t, st) =>
			st?.file ? [["↵", "Open at page"]] : st?.files ? [["⌘⇧↓", "Jump to files"]] : [["↵", "Open"]],
		closed: () => {},
		previewOn: () => false,
		setPreviewOn: () => {},
		files: {
			layout: () => layout,
			setLayout: (l) => (layout = l),
			on: () => true,
		},
	};
	return {
		host,
		opened,
		state,
		draw,
		get layout() {
			return layout;
		},
	};
};

const typed = (m: JetModal, text: string) => {
	edit(m, text);
};

/** The notes' answer when they hold none of the words: what Try instead offers. */
const noNotes = (t: string): Entry[] => [
	{ type: "notice", title: `No results for “${t}”` },
	{ type: "header", label: "Try instead", plain: true },
	{ type: "create", text: t, detail: "A new note with this name" },
];

describe("the selection while the notes and the files come in", () => {
	afterEach(() => {
		document.body.replaceChildren();
		vi.restoreAllMocks();
	});

	/** The search reached as typed key by key, pasted at once, or recalled from the recent searches. */
	const ways: Array<[string, (m: JetModal, h: ReturnType<typeof fakeHost>, t: string) => void]> = [
		["typed", (m, _h, t) => [...t].forEach((_, i) => edit(m, t.slice(0, i + 1)))],
		["pasted", (m, _h, t) => edit(m, t)],
		[
			"recalled",
			(m, h, t) => {
				h.state.recents = [{ type: "search", query: t }];
				// Typed and cleared: nothing typed lists the recent searches.
				edit(m, "x");
				edit(m, "");
				press(m, "ArrowDown");
				press(m, "Enter");
				expect(m.box.text).toBe(t);
			},
		],
	];

	for (const [how, search] of ways)
		it(`is on the first row until you move it: notes that come in above the files take it (${how})`, () => {
			const h = fakeHost();
			h.state.notes = [];
			h.state.files = [file("x.pdf"), file("y.pdf")];
			const m = new JetModal(new App() as never, h.host);
			m.open();
			search(m, h, "invoice");
			expect(selected()).toBe("x");
			h.state.notes = [note("A"), note("B")];
			h.draw();
			expect(rows()).toEqual(["LINE", "A", "B", "jet-h", "x", "y"]);
			expect(selected()).toBe("A");
			// ↵ opens the row shown selected.
			press(m, "Enter");
			expect(h.opened).toEqual([["A.md", undefined]]);
		});

	it("is on the first row in one list too, whichever answer came first", () => {
		const h = fakeHost();
		h.state.notes = [];
		h.state.files = [file("x.pdf"), file("y.pdf")];
		h.host.files?.setLayout("list");
		const m = new JetModal(new App() as never, h.host);
		m.open();
		edit(m, "invoice");
		expect(selected()).toBe("x");
		h.state.notes = [note("A"), note("B")];
		h.draw();
		const first = rows().find((r) => r !== "LINE" && !r.startsWith("jet-h"));
		expect(selected()).toBe(first);
	});

	it("once moved, stays on the row you chose while the notes come in above it, kept in view", () => {
		const h = fakeHost();
		h.state.notes = [];
		h.state.files = [file("x.pdf"), file("y.pdf")];
		const m = new JetModal(new App() as never, h.host);
		m.open();
		edit(m, "invoice");
		press(m, "ArrowDown");
		expect(selected()).toBe("y");
		const scrolled: string[] = [];
		vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
			scrolled.push(this.querySelector(".jet-rt")?.textContent ?? "");
		});
		h.state.notes = [note("A"), note("B")];
		h.draw();
		expect(selected()).toBe("y");
		expect(scrolled).toEqual(["y"]);
		press(m, "Enter");
		expect(h.opened).toEqual([["y.pdf", { page: 3 }]]);
	});

	it("once moved, goes back to the first row when the row chosen is no longer listed", () => {
		const h = fakeHost();
		h.state.notes = [];
		h.state.files = [file("x.pdf"), file("y.pdf")];
		const m = new JetModal(new App() as never, h.host);
		m.open();
		edit(m, "invoice");
		press(m, "ArrowDown");
		expect(selected()).toBe("y");
		h.state.notes = [note("A")];
		h.state.files = [file("x.pdf")];
		h.draw();
		expect(selected()).toBe("A");
	});

	it("stays on a file whose pages ⇥ showed while the notes come in above it", () => {
		const h = fakeHost();
		h.state.notes = [];
		h.state.files = [file("x.pdf")];
		const m = new JetModal(new App() as never, h.host);
		m.open();
		edit(m, "invoice");
		expect(selected()).toBe("x");
		press(m, "Tab");
		h.state.notes = [note("A")];
		h.draw();
		expect(selected()).toBe("x");
	});

	it("a word only files hold selects the first file, not Create note, whichever answer came first", () => {
		for (const filesFirst of [true, false]) {
			const h = fakeHost();
			h.state.notes = filesFirst ? [] : noNotes("invoice");
			h.state.files = filesFirst ? [file("x.pdf"), file("y.pdf")] : null;
			const m = new JetModal(new App() as never, h.host);
			m.open();
			edit(m, "invoice");
			if (filesFirst) h.state.notes = noNotes("invoice");
			else h.state.files = [file("x.pdf"), file("y.pdf")];
			h.draw();
			expect(selected()).toBe("x");
			press(m, "Enter");
			expect(h.opened).toEqual([["x.pdf", { page: 3 }]]);
			m.close();
			document.body.replaceChildren();
		}
	});

	/** A pointer move over a row, at a place in the window. */
	const pointer = (row: string, x: number, y: number): void => {
		const el = [...document.querySelectorAll(".jet-row")].find(
			(r) => r.querySelector(".jet-rt")?.textContent === row,
		);
		el?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y }));
	};
	/** Files first, the notes later: the window, with the selection where it starts. */
	const filesFirst = (files = [file("x.pdf"), file("y.pdf")]) => {
		const h = fakeHost();
		h.state.notes = [];
		h.state.files = files;
		const m = new JetModal(new App() as never, h.host);
		m.open();
		edit(m, "invoice");
		return { h, m };
	};

	it("a pointer at rest takes nothing when the notes slide rows under it; a real move does", () => {
		const { h } = filesFirst();
		pointer("x", 40, 40);
		expect(selected()).toBe("x");
		h.state.notes = [note("A"), note("B")];
		h.draw();
		// The browser's made-up move where the pointer already was, over the row now under it.
		pointer("B", 40, 40);
		expect(selected()).toBe("A");
		pointer("B", 40, 60);
		expect(selected()).toBe("B");
	});

	it("a row you pointed at counts as moved to: it stays selected while the notes come in above it", () => {
		const { h } = filesFirst();
		pointer("y", 40, 80);
		expect(selected()).toBe("y");
		h.state.notes = [note("A")];
		h.draw();
		expect(selected()).toBe("y");
	});

	it("Page Down counts as moving the selection", () => {
		const { h, m } = filesFirst([file("x.pdf"), file("y.pdf"), file("z.pdf")]);
		press(m, "PageDown");
		const chosen = selected();
		expect(chosen).not.toBe("x");
		h.state.notes = [note("A")];
		h.draw();
		expect(selected()).toBe(chosen);
	});

	it("the row you chose is kept in view at every later paint, its place the same or not", () => {
		const { h, m } = filesFirst();
		press(m, "ArrowDown");
		const scrolled: string[] = [];
		vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
			scrolled.push(this.querySelector(".jet-rt")?.textContent ?? "");
		});
		// The same rows again (lines that came in above it change no index).
		h.draw();
		expect(selected()).toBe("y");
		expect(scrolled).toEqual(["y"]);
	});

	it("the first row is never scrolled to while the selection is not moved", () => {
		const { h } = filesFirst();
		const scrolled: string[] = [];
		vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
			scrolled.push(this.querySelector(".jet-rt")?.textContent ?? "");
		});
		h.state.notes = [note("A")];
		h.draw();
		h.draw();
		expect(selected()).toBe("A");
		expect(scrolled).toEqual([]);
	});

	it("a fix's dimmed rows are not found: Create stays the first result above them", () => {
		const dim = { ...note("Meeting"), dim: true };
		const entries: Entry[] = [
			...noNotes("meeting"),
			{ type: "header", label: "With the fix — status: done", count: 1 },
			dim,
		];
		expect(entries[firstResult(entries)]?.type).toBe("create");
		// The search with Obsidian's Search, put first for a search only it answers, stays first: ↵ hands it over.
		expect(firstResult([{ type: "core", query: "task:review" }, note("A")])).toBe(0);
	});

	it("with nothing found anywhere, Create note is selected", () => {
		const h = fakeHost();
		h.state.notes = noNotes("invoice");
		h.state.files = [];
		const m = new JetModal(new App() as never, h.host);
		m.open();
		edit(m, "invoice");
		expect(document.querySelector(".jet-row.is-selected")?.textContent).toContain("invoice");
	});
});

describe("Files in the window", () => {
	afterEach(() => document.body.replaceChildren());

	it("the line is in the first paint, says searching, then the count; the switch is on it", () => {
		const h = fakeHost();
		const m = new JetModal(new App() as never, h.host);
		m.open();
		typed(m, "tax");
		const line = document.querySelector(".fx-strip");
		expect(line?.textContent).toContain("searching…");
		expect([...document.querySelectorAll(".fx-strip .jet-segb")].map((b) => b.textContent)).toEqual([
			"Block",
			"List",
		]);
		expect(document.querySelector(".fx-strip .jet-segb.is-on")?.textContent).toBe("Block");
		h.state.files = [file("x.pdf"), file("y.pdf", [2])];
		h.draw();
		// The same element, its words changed.
		expect(document.querySelector(".fx-strip")).toBe(line);
		expect(line?.textContent).toContain("2 found");
		expect(line?.textContent).toContain("below the notes");
		expect(rows()).toEqual(["LINE", "A", "B", "C", "jet-h", "x", "y"]);
		// The first note stays selected when the files come.
		expect(selected()).toBe("A");
	});

	it("⌘⇧↓ jumps to the files; ↵ opens at the page; ⇥ shows its other pages, each opens at its page", () => {
		const h = fakeHost();
		h.state.files = [file("x.pdf")];
		const m = new JetModal(new App() as never, h.host);
		m.open();
		typed(m, "tax");
		expect(document.querySelector(".jet-ft")?.textContent).toContain("Jump to files");
		press(m, "ArrowDown", ["Mod", "Shift"]);
		expect(selected()).toBe("x");
		expect(document.querySelector(".jet-ft")?.textContent).toContain("Open at page");
		expect(document.querySelector(".jet-row.is-selected .jet-more")?.textContent).toBe("+2 more pages");
		press(m, "Tab");
		expect(rows()).toEqual(["LINE", "A", "B", "C", "jet-h", "x", "page 7 of 12", "page 9 of 12"]);
		expect(selected()).toBe("x");
		press(m, "ArrowDown");
		expect(selected()).toBe("page 7 of 12");
		press(m, "Enter");
		expect(h.opened).toEqual([["x.pdf", { page: 7 }]]);
	});

	it("with a file selected, the footer's Esc says what Esc does: it clears the search, or closes after a background open", () => {
		const h = fakeHost();
		h.state.files = [file("x.pdf")];
		let said: string | undefined;
		h.host.hints = (_t, st) => {
			said = st?.file ? st.esc : said;
			return [["↵", "Open"]];
		};
		h.host.background = () => true;
		const m = new JetModal(new App() as never, h.host);
		m.open();
		typed(m, "tax");
		press(m, "ArrowDown", ["Mod", "Shift"]);
		expect(selected()).toBe("x");
		expect(said).toBe("Clear");
		press(m, "Enter", ["Mod", "Shift"]);
		expect(said).toBe("Close");
	});

	it("the footer's Esc is what Esc then does: Clear empties the box, Close after a background open closes", () => {
		const h = fakeHost();
		h.state.files = [file("x.pdf")];
		let said: string | undefined;
		h.host.hints = (_t, st) => {
			said = st?.esc;
			return [["↵", "Open"]];
		};
		h.host.background = () => true;
		const m = new JetModal(new App() as never, h.host);
		const close = vi.spyOn(m, "close");
		m.open();
		typed(m, "tax");
		press(m, "ArrowDown", ["Mod", "Shift"]);
		expect(said).toBe("Clear");
		press(m, "Escape");
		expect(m.box.text).toBe("");
		expect(close).not.toHaveBeenCalled();
		typed(m, "tax");
		press(m, "ArrowDown", ["Mod", "Shift"]);
		press(m, "Enter", ["Mod", "Shift"]);
		expect(said).toBe("Close");
		press(m, "Escape");
		expect(close).toHaveBeenCalled();
	});

	it("with help open and a file selected, the footer's Esc says Close help, and Esc closes help, the search kept", () => {
		const h = fakeHost();
		h.state.files = [file("x.pdf")];
		let said: string | undefined;
		h.host.hints = (_t, st) => {
			said = st?.esc;
			return [["↵", "Open"]];
		};
		const m = new JetModal(new App() as never, {
			...h.host,
			help: { property: () => "status", known: () => false, scopes: () => [], tip: () => true, tab: "words" },
		});
		m.open();
		m.tapped("Control");
		// Typing gives the keys back to the box, help still open.
		typed(m, "tax");
		press(m, "ArrowDown", ["Mod", "Shift"]);
		expect(selected()).toBe("x");
		expect(said).toBe("Close help");
		press(m, "Escape");
		expect(m.box.text).toBe("tax");
		expect(said).toBe("Clear");
		m.close();
	});

	it("keeps a row the list scrolls to clear of the Files line, which stays at the top", () => {
		const h = fakeHost();
		const m = new JetModal(new App() as never, h.host);
		m.open();
		const list = document.querySelector(".jet-list") as HTMLElement;
		expect(list.hasClass("has-strip")).toBe(false);
		typed(m, "tax");
		expect(list.hasClass("has-strip")).toBe(true);
		typed(m, "");
		expect(list.hasClass("has-strip")).toBe(false);
	});

	it("the switch, ⌘L and ⌘K move the files into one list and back", () => {
		const h = fakeHost();
		h.state.files = [file("x.pdf")];
		const m = new JetModal(new App() as never, h.host);
		m.open();
		typed(m, "tax");
		document.querySelector<HTMLElement>('.fx-strip [data-files="list"]')?.click();
		expect(h.layout).toBe("list");
		expect(rows()).toEqual(["LINE", "jet-h has-sort", "A", "x", "B", "C"]);
		expect(document.querySelector(".fx-strip")?.textContent).toContain("in the list");
		press(m, "l", ["Mod"]);
		expect(h.layout).toBe("block");
		// In one list, ⌘⇧↓ goes to the next file.
		press(m, "l", ["Mod"]);
		press(m, "ArrowDown", ["Mod", "Shift"]);
		expect(selected()).toBe("x");
	});

	it("after the first paint, a late file never lands above the selected row", () => {
		const h = fakeHost();
		const m = new JetModal(new App() as never, h.host);
		m.open();
		h.host.files?.setLayout("list");
		typed(m, "tax");
		press(m, "ArrowDown");
		expect(selected()).toBe("B");
		const top = document.querySelector(".jet-list")?.scrollTop;
		h.state.files = [file("x.pdf"), file("y.pdf")];
		h.draw();
		// One list would put x between A and B: it goes below B instead.
		expect(rows()).toEqual(["LINE", "jet-h has-sort", "A", "B", "x", "y", "C"]);
		expect(selected()).toBe("B");
		expect(document.querySelector(".jet-list")?.scrollTop).toBe(top);
	});

	it("with Files off, the quiet hint under the notes: Set up Files… or never again", () => {
		const said: string[] = [];
		const host: ModalHost = {
			placeholder: "",
			list: (_t, paint) =>
				paint([
					note("A"),
					{ type: "files-hint", lead: "412 PDFs and 38 Word files", rest: "are not searched." },
				]),
			open: () => {},
			hints: () => [],
			closed: () => {},
			previewOn: () => false,
			setPreviewOn: () => {},
			filesHint: (w) => void said.push(w),
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		typed(m, "tax");
		expect(document.querySelector(".fx-strip")).toBeNull();
		expect(document.querySelector(".fx-hint")?.textContent).toBe(
			"412 PDFs and 38 Word files are not searched.Set up Files…",
		);
		document.querySelector<HTMLElement>(".fx-hint .fx-hx")?.click();
		expect(said).toEqual(["dismiss"]);
		expect(document.querySelector(".fx-hint")).toBeNull();
	});

	it("the Kind button lists files first, each kind, then notes; picking one makes a chip", () => {
		const h = fakeHost();
		const lists: Array<readonly unknown[]> = [];
		const host: ModalHost = {
			...h.host,
			list: (t, paint, _s, filters) => {
				lists.push(filters ?? []);
				h.host.list(t, paint);
			},
			filters: {
				values: () => [],
				tags: () => [],
				kinds: () => [
					{ want: "files", label: "Files", count: 3 },
					{ want: "pdf", label: "PDF", count: 2 },
					{ want: "note", label: "Notes", count: 3 },
				],
				exts: () => [
					["pdf", 2],
					["csv", 1],
				],
				keys: () => [["status", 4]],
				scopes: () => [],
				complete: () => null,
				fix: () => null,
				preview: () => [],
			},
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		press(m, "f", ["Mod"]);
		const kind = [...document.querySelectorAll<HTMLElement>(".jet-fb")].find((b) => b.textContent === "Kind");
		kind?.click();
		expect(Menu.last?.items.map((i) => i.title)).toEqual(["Files · 3", "PDF · 2", "Notes · 3"]);
		Menu.last?.items[0]?.click?.();
		expect(document.querySelector(".jet-q .jet-ichip")?.getAttribute("aria-label")).toBe("kind files");
		expect(lists.at(-1)).toEqual([{ kind: "kind", value: "files" }]);
		// + Filter: your properties, then a line, then the files' extension filter, which types ext: for its list.
		const plus = [...document.querySelectorAll<HTMLElement>(".jet-fb")].find((b) => b.textContent === "Filter");
		plus?.click();
		expect(Menu.last?.items.map((i) => i.title)).toEqual(["status · 4", "ext · 3"]);
		expect(Menu.last?.separators).toEqual([1]);
		Menu.last?.items[1]?.click?.();
		expect(m.box.text.endsWith("ext:")).toBe(true);
	});

	it("with Search files off, the bar has no Kind button and + Filter no ext", () => {
		const h = fakeHost();
		const host: ModalHost = {
			...h.host,
			files: { ...(h.host.files as NonNullable<ModalHost["files"]>), on: () => false },
			filters: {
				values: () => [],
				tags: () => [],
				kinds: () => [],
				exts: () => [["pdf", 2]],
				keys: () => [["status", 4]],
				scopes: () => [],
				complete: () => null,
				fix: () => null,
				preview: () => [],
			},
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		press(m, "f", ["Mod"]);
		const labels = [...document.querySelectorAll<HTMLElement>(".jet-fb")].map((b) => b.textContent);
		expect(labels).not.toContain("Kind");
		[...document.querySelectorAll<HTMLElement>(".jet-fb")].find((b) => b.textContent === "Filter")?.click();
		expect(Menu.last?.items.map((i) => i.title)).toEqual(["status · 4"]);
	});
});
