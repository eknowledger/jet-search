/**
 * QA (filters, the bar, autocomplete and fix-it, reasons and sorting): each test is a bug as a user
 * meets it, and fails until it is fixed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, Menu, type Scope, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import { findFix } from "../src/filters/complete";
import { type Filter, type FilterFacts, findFilters, passes } from "../src/filters/filter";
import { FilterSets } from "../src/filters/sets";
import { JetHost } from "../src/host";
import { FilesSearch } from "../src/files/ui/session";
import type { Feeder } from "../src/index/feeder";
import { type Entry, JetModal, type ModalHost, type ScopeView, sortEntries } from "../src/modal/jet-modal";
import { readSearch } from "../src/query/read";
import { Search } from "../src/search";
import type { JetClient } from "../src/worker/jet-client";
import { edit } from "./box";
import { notesSearched } from "./searched-notes";

type Item = Extract<Entry, { type: "item" }>;
type Note = { path: string; fm?: Record<string, unknown>; tags?: string[]; mtime?: number; ctime?: number };

// ── Helpers ──────────────────────────────────────────────────────────────────

const vault = (notes: Note[]): App => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	const caches = (app.metadataCache as unknown as { caches: Map<string, unknown> }).caches;
	for (const n of notes) {
		const f = new TFile(n.path);
		f.stat.mtime = n.mtime ?? 0;
		f.stat.ctime = n.ctime ?? 0;
		files.set(n.path, f);
		caches.set(n.path, {
			...(n.fm ? { frontmatter: n.fm } : {}),
			...(n.tags ? { tags: n.tags.map((tag) => ({ tag })) } : {}),
		});
	}
	return app;
};

/** The real host's filters (FilterSets on the mock metadata cache). */
const realHost = (app: App) => {
	const data = normalizeData(null);
	const search = { list: () => {}, warm: () => {}, idle: () => {} } as unknown as Search;
	const sets = new FilterSets(app as never, notesSearched(app as never));
	const host = new JetHost(
		app as never,
		notesSearched(app as never),
		() => data,
		() => {},
		() => false,
		() => search,
		undefined,
		undefined,
		sets,
	);
	return { host, sets, data };
};

/** The filters the box reads in `text`, with the host's reader, as the host resolves them. */
const boxFilters = (host: JetHost, text: string): Filter[] => {
	const f = host.filters;
	const ctx = f?.reader?.();
	if (!f || !ctx) return [];
	return readSearch(text, ctx).tokens.flatMap((t) =>
		t.t === "piece" && t.finished && t.read.t === "filter" ? [f.resolve?.(t.read.filter) ?? t.read.filter] : [],
	);
};

const COBALT: ScopeView = { id: "cobalt", name: "Cobalt", kind: "Projects", members: 34 };
const known = (k: string) => ["status", "type"].includes(k.toLowerCase());

/** A modal host; `filters` defaults to the keys status and type, with a real findFix. */
const fakeHost = (filters?: ModalHost["filters"]) => {
	const lists: Array<[string, string | undefined, string[]]> = [];
	const host: ModalHost = {
		placeholder: "Search notes…",
		list: (text, paint, scope, fs = []) => {
			lists.push([text, scope, fs.map((f) => f.kind)]);
			paint([
				{ type: "header", label: "Results", count: 1 },
				{ type: "item", path: "a.md", title: "a", titleRanges: [], crumb: "", meta: "", icon: "file-text" },
			]);
		},
		open: () => {},
		hints: () => [["↵", "Open"]],
		closed: () => {},
		previewOn: () => false,
		setPreviewOn: () => {},
		copyLink: () => {},
		insertLink: () => {},
		create: () => {},
		scopes: {
			card: () => ({ name: "", kind: "", mode: "", rules: [], total: 0, aliases: [] }),
			edit: () => {},
		},
		filters: filters ?? {
			values: () => [["draft", 5]],
			tags: () => [["#cobalt", 34]],
			keys: () => [
				["status", 96],
				["type", 530],
			],
			scopes: () => [COBALT],
			complete: () => null,
			fix: (t) => {
				const f = findFix(t, [["status", 96]], known);
				return f ? { ...f, notes: 96 } : null;
			},
			preview: () => [],
		},
	};
	return { host, lists };
};

const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const type = (m: JetModal, text: string, caret = text.length) => {
	edit(m, text, caret);
};
/** The chips in the box's text: their words as drawn. */
const chips = () => [...document.querySelectorAll(".jet-q .jet-ichip")].map((c) => c.textContent);
const pick = (title: string) => {
	const i = (
		Menu as unknown as { last: { items: Array<{ title: string; click: (() => void) | null }> } }
	).last.items.find((x) => x.title.startsWith(title));
	if (!i?.click) throw new Error(`no menu item ${title}`);
	i.click();
};

const NOW = Date.parse("2026-10-08T12:00:00Z");
const facts = (over: Partial<FilterFacts> = {}): FilterFacts => ({
	path: "a.md",
	props: {},
	links: {},
	tags: [],
	mtime: NOW,
	ctime: NOW,
	outgoing: [],
	...over,
});

const searchOver = (app: App, building: boolean, keep?: Set<string>): Search => {
	const feeder = {
		progress: building ? { done: 1, total: 100 } : null,
		ensure: () => new Promise<void>(() => {}),
	} as unknown as Feeder;
	const data = normalizeData(null);
	data.indexedAt = building ? null : 1;
	return new Search(
		app as never,
		notesSearched(app as never),
		{} as JetClient,
		feeder,
		() => data,
		undefined,
		keep ? { notes: () => keep } : undefined,
	);
};
const firstPaint = (
	s: Search,
	text: string,
	filters: Parameters<Search["list"]>[3],
	order?: Parameters<Search["list"]>[5],
): Entry[] => {
	let shown: Entry[] | null = null;
	s.list(
		text,
		(e) => {
			shown ??= e;
		},
		undefined,
		filters,
		undefined,
		order,
	);
	return shown ?? [];
};
const items = (e: Entry[]) => e.filter((x): x is Item => x.type === "item");

afterEach(() => document.body.replaceChildren());

// ── Typing filters in the box ─────────────────────────────────────────────────

describe("QA: typing filters in the box", () => {
	it("words, then a filter, then more words: the words stay apart", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		// Typed as a person types: the space after #cobalt makes the chip, then the next word.
		type(m, "world #cobalt ");
		type(m, `${m.box.text}notes`);
		expect(chips()).toEqual(["cobalt"]);
		expect(lists.at(-1)?.[0]).toBe("world notes");
	});

	it("a chip made mid-text stays where it was typed, the caret after it", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		// "alpha beta", caret after "alpha ", you type "#cobalt " there.
		type(m, "alpha #cobalt beta", "alpha #cobalt ".length);
		expect(m.box.text).toBe("alpha #cobalt beta");
		expect(chips()).toEqual(["cobalt"]);
		expect(m.box.from).toBe("alpha #cobalt ".length);
	});

	/** The real host with Search files on: the files the index takes, and the real rule for what a search keeps. */
	const withFiles = (app: App, listable: string[], on = true) => {
		const r = realHost(app);
		const stat = { mtime: 0, ctime: 0 };
		// As the plugin wires it: the window's files part always there, Search files on or off.
		r.host.files = { on: () => on } as unknown as JetHost["files"];
		r.host.filesApi = {
			on: () => on,
			listable: () => (on ? listable.map((path) => ({ path, stat })) : []),
		} as never;
		r.host.filesSearch = new FilesSearch({
			api: { on: () => on },
			scopeFolders: () => null,
			now: () => NOW,
			weekStart: () => 0,
		} as never);
		return r;
	};
	const FILES = ["x/a.pdf", "x/b.PDF", "x/c.csv", "Pics/d.jpg", "Pics/Trip/e.png", "x/f.averyverylongext"];
	const rowsOf = (c: ReturnType<NonNullable<JetHost["filters"]>["complete"]>) =>
		c?.items.map((i) => [i.label, i.count, i.insert]);

	it("kind: lists the kinds of file the vault has, and ext: its files' extensions, with Search files on", () => {
		const app = vault([{ path: "a.md" }]);
		expect(realHost(app).host.filters?.complete("kind:", 5)).toBeNull();
		expect(realHost(app).host.filters?.complete("ext:", 4)).toBeNull();
		const { host } = withFiles(app, FILES);
		expect(rowsOf(host.filters?.complete("kind:", 5))).toEqual([
			["Files", 6, "kind:files "],
			["PDF", 2, "kind:pdf "],
			["Images", 2, "kind:image "],
			["Text and code", 2, "kind:text "],
			["Notes", 1, "kind:note "],
		]);
		expect(host.filters?.complete("kind:im", 7)?.items.map((i) => i.insert)).toEqual(["kind:image "]);
		expect(rowsOf(host.filters?.complete("ext:", 4))).toEqual([
			["pdf", 2, "ext:pdf "],
			["csv", 1, "ext:csv "],
			["jpg", 1, "ext:jpg "],
			["png", 1, "ext:png "],
		]);
		expect(host.filters?.complete("ext:c", 5)?.items.map((i) => i.insert)).toEqual(["ext:csv "]);
		// The Kind button counts the same rows, inside the filters, a kind chip aside (the one picked replaces it).
		const image = host.filters?.kinds?.(undefined, [{ kind: "kind", value: "image" }]);
		expect(image?.map((k) => k.count)).toEqual(host.filters?.kinds?.()?.map((k) => k.count));
		expect(image?.find((k) => k.want === "image")?.count).toBe(2);
		const pdf = host.filters?.kinds?.(undefined, [{ kind: "ext", value: "pdf" }]);
		expect(pdf?.filter((k) => k.count).map((k) => [k.want, k.count])).toEqual([
			["files", 2],
			["pdf", 2],
		]);
	});

	it("after a file filter, path:, ext: and kind: list what it keeps, as the list shows it", () => {
		const app = vault([{ path: "Notes/a.md" }, { path: "Pics/b.md" }]);
		const { host } = withFiles(app, FILES);
		const image: Filter[] = [{ kind: "kind", value: "image" }];
		// The pictures' folders, not the notes': kind:image keeps no note.
		expect(rowsOf(host.filters?.complete("kind:image path:", 16, undefined, image))).toEqual([
			["Pics", 2, "path:Pics "],
			["Pics/Trip", 1, "path:Pics/Trip "],
		]);
		// With no filter, the notes' folders and the files'.
		expect(rowsOf(host.filters?.complete("path:", 5))).toEqual([
			["x", 4, "path:x "],
			["Pics", 3, "path:Pics "],
			["Notes", 1, "path:Notes "],
			["Pics/Trip", 1, "path:Pics/Trip "],
		]);
		// The extensions of the pictures only; the kinds of what is under Pics.
		expect(rowsOf(host.filters?.complete("kind:image ext:", 15, undefined, image))).toEqual([
			["jpg", 1, "ext:jpg "],
			["png", 1, "ext:png "],
		]);
		const pics: Filter[] = [{ kind: "path", prefix: "Pics" }];
		expect(rowsOf(host.filters?.complete("path:Pics kind:", 15, undefined, pics))).toEqual([
			["Files", 2, "kind:files "],
			["Images", 2, "kind:image "],
			["Notes", 1, "kind:note "],
		]);
		// A second kind keeps either, so kind:'s list counts each kind as a whole, less the one already on; ext: too.
		expect(host.filters?.complete("kind:image kind:", 16, undefined, image)?.items.map((i) => i.label)).toEqual([
			"Files",
			"PDF",
			"Text and code",
			"Notes",
		]);
		const jpg: Filter[] = [{ kind: "ext", value: "jpg" }];
		expect(host.filters?.complete("ext:jpg ext:", 12, undefined, jpg)?.items.map((i) => i.label)).toEqual([
			"pdf",
			"csv",
			"png",
		]);
		// kind:image kind:note keeps either: the pictures' folders and every note's.
		const both: Filter[] = [...image, { kind: "kind", value: "note" }];
		expect(rowsOf(host.filters?.complete("kind:image kind:note path:", 26, undefined, both))).toEqual([
			["Pics", 3, "path:Pics "],
			["Notes", 1, "path:Notes "],
			["Pics/Trip", 1, "path:Pics/Trip "],
		]);
		expect(
			rowsOf(
				host.filters?.complete("ext:md ext:jpg path:", 20, undefined, [
					{ kind: "ext", value: "md" },
					{ kind: "ext", value: "jpg" },
				]),
			),
		).toEqual([
			["Pics", 2, "path:Pics "],
			["Notes", 1, "path:Notes "],
		]);
		// A note filter keeps no file: no file's folder, no extension.
		const tag: Filter[] = [{ kind: "tag", tag: "#x" }];
		expect(host.filters?.complete("#x ext:", 7, undefined, tag)).toBeNull();
	});

	it("kind: without Search files lists the values of a note property named kind, as before", () => {
		const app = vault([
			{ path: "a.md", fm: { kind: "meeting" } },
			{ path: "b.md", fm: { kind: "memo" } },
		]);
		// Built as the plugin builds it: the files part is there, Search files is off.
		const { host } = withFiles(app, FILES, false);
		const c = host.filters?.complete("kind:me", 7);
		expect(c?.title).toBe("kind");
		expect(c?.items.map((i) => i.insert).sort()).toEqual(["kind:meeting ", "kind:memo "]);
		expect(host.filters?.complete("ext:", 4)).toBeNull();
		expect(host.filters?.kinds?.()).toEqual([]);
		// No file's folder: these notes are in none.
		expect(host.filters?.complete("path:", 5)).toBeNull();
	});

	it("kind:files kind: offers notes only (every file is kept already); a date filter keeps files by their times", () => {
		const app = vault([{ path: "Pics/a.md" }]);
		const { host } = withFiles(app, FILES);
		const files: Filter[] = [{ kind: "kind", value: "files" }];
		expect(host.filters?.complete("kind:files kind:", 16, undefined, files)?.items.map((i) => i.label)).toEqual([
			"Notes",
		]);
		const ext = host.filters?.complete("ext:", 4, undefined, [{ kind: "edited", days: 7 }]);
		// Every file of the fake is from 1970: edited in the past week keeps none of them.
		expect(ext).toBeNull();
	});

	it("path:\"Daily Notes\" (the folder autocomplete's own insert) keeps the folder's notes", () => {
		const app = vault([{ path: "Daily Notes/2026-10-01.md" }, { path: "Projects/x.md" }]);
		const { host, sets } = realHost(app);
		const c = host.filters?.complete("path:Dai", 8);
		const insert = c?.items[0]?.insert ?? "";
		expect(insert).toBe('path:"Daily Notes" ');
		const [found] = boxFilters(host, insert);
		expect(found).toEqual({ kind: "path", prefix: "Daily Notes" });
		expect(found && [...sets.notes(found)]).toEqual(["Daily Notes/2026-10-01.md"]);
	});

	it("a remembered search with a folder that has a space gives the same folder back, as written", () => {
		const app = vault([{ path: "Daily Notes/a.md" }]);
		const { host, data } = realHost(app);
		host.closed('plan path:"Daily Notes"', true, undefined, [{ kind: "path", prefix: "Daily Notes" }]);
		expect(boxFilters(host, data.searches[0] ?? "")).toContainEqual({ kind: "path", prefix: "Daily Notes" });
	});

	it('links:"My Note" links to My Note (quotes are not part of the name)', () => {
		const [f] = findFilters('links:"My Note" ', () => false);
		expect(f?.filter).toEqual({ kind: "links", name: "My Note" });
	});

	it("#42 (an issue number) stays text: Obsidian never makes an all-digit tag", () => {
		expect(findFilters("bug #42 crash", known)).toEqual([]);
	});

	it("#work, (punctuation after a tag) keeps notes tagged #work", () => {
		const [f] = findFilters("#work, #home ", known);
		expect(f && passes(f.filter, facts({ tags: ["#work"] }), NOW)).toBe(true);
	});

	it("path:Work keeps the Work folder, not Workshop (the chip says “in folder”)", () => {
		expect(passes({ kind: "path", prefix: "Work" }, facts({ path: "Work/a.md" }), NOW)).toBe(true);
		expect(passes({ kind: "path", prefix: "Work" }, facts({ path: "Workshop/b.md" }), NOW)).toBe(false);
	});

	it("edited:0d is not a filter that keeps nothing (a note edited a minute ago)", () => {
		const [f] = findFilters("edited:0d ", known);
		expect(!f || passes(f.filter, facts({ mtime: NOW - 60_000 }), NOW)).toBe(true);
	});

	it("tags:work (the tags property) keeps notes with #work written in the text too", () => {
		const app = vault([
			{ path: "fm.md", fm: { tags: ["work"] } },
			{ path: "inline.md", tags: ["#work"] },
			{ path: "nested.md", fm: { tags: ["work/client"] } },
		]);
		const { host, sets } = realHost(app);
		const [found] = boxFilters(host, "tags:work ");
		expect(found).toBeDefined();
		expect(found && [...sets.notes(found)].sort()).toEqual(["fm.md", "inline.md", "nested.md"]);
	});
});

// ── Fix-it ───────────────────────────────────────────────────────────────────

describe("QA: fix-it", () => {
	it("inside a scope, the line's ⇥ Fix fixes the key", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "Cobalt world");
		press(m, "Tab");
		type(m, "stauts:draft");
		expect(document.querySelector(".jet-rl-keys")?.textContent).toContain("Fix to status:");
		press(m, "Tab");
		expect(chips()).toEqual(["statusdraft"]);
	});

	it("-status:draft (Obsidian's minus) is not “fixed” into status:draft, which keeps the opposite", () => {
		expect(findFix("-status:draft", [["status", 96]], known)).toBeNull();
	});
});

// ── Autocomplete ─────────────────────────────────────────────────────────────

describe("QA: autocomplete", () => {
	it('a value with a space keeps listing after the space (type:"ai n → ai note)', () => {
		const app = vault([
			{ path: "a.md", fm: { type: "ai note" } },
			{ path: "b.md", fm: { type: "plan" } },
		]);
		const { host } = realHost(app);
		const text = 'type:"ai n';
		const c = host.filters?.complete(text, text.length);
		expect(c?.items.map((i) => i.label)).toEqual(["ai note"]);
		expect(c?.from).toBe(0);
	});

	it("accepting a key in front of a word keeps the space, and the word after it is the key's value", () => {
		const app = vault([{ path: "a.md", fm: { status: "draft" } }]);
		const { host: real } = realHost(app);
		const { host, lists } = fakeHost(real.filters);
		const m = new JetModal(new App() as never, host);
		m.open();
		// "sta: hello", the caret back after "sta:": the list offers status.
		type(m, "sta: hello", 4);
		expect(document.querySelector(".jet-ac .jet-acl")?.textContent).toBe("status");
		press(m, "Tab");
		expect(m.box.text).toBe("status: hello");
		// Spaces after a key's colon are nothing: `status: hello` reads as `status:hello` does.
		expect(lists.at(-1)?.[0]).not.toContain("hello");
	});
});

describe("QA: a date's value list", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	const open = () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date(2026, 9, 8, 12));
		const { host: real } = realHost(vault([{ path: "a.md" }]));
		const { host } = fakeHost(real.filters);
		const m = new JetModal(new App() as never, host);
		m.open();
		return m;
	};
	const muted = () => [...document.querySelectorAll(".jet-ac .jet-acv")].map((r) => r.textContent);
	const rows = () => [...document.querySelectorAll(".jet-ac .jet-acl")].map((r) => r.textContent);

	it("names no month form before a value begins", () => {
		const m = open();
		type(m, "created:");
		expect(rows()).toEqual(["Today", "Past 7 days", "Past 30 days", "Past 90 days"]);
		expect(muted()).toEqual([]);
	});

	it("names one month form, in a chip's words, once a value begins it", () => {
		const m = open();
		type(m, "created:s");
		expect(muted()).toEqual(["By month: since Oct 2025"]);
		type(m, "edited:J");
		expect(muted()).toEqual(["By month: Jan 2026"]);
		type(m, "edited:be");
		expect(muted()).toEqual(["By month: before Oct 2025"]);
	});

	it("in quotes, where a space keeps the value going, names the bound with the month begun after it", () => {
		const m = open();
		type(m, 'created:"since ');
		expect(muted()).toEqual(["By month: since Oct 2025"]);
		type(m, 'created:"since j');
		expect(muted()).toEqual(["By month: since Jan 2026"]);
		type(m, 'created:"up ');
		expect(muted()).toEqual(["By month: up to Oct 2025"]);
	});

	it("lists only the windows that begin with what is typed, so ⇥ and ↵ never put Today in its place", () => {
		const m = open();
		type(m, "created:t");
		expect(rows()).toEqual(["Today"]);
		type(m, "created:p");
		expect(rows()).toEqual(["Past 7 days", "Past 30 days", "Past 90 days"]);
		type(m, "created:3");
		expect(rows()).toEqual(["Past 30 days"]);
		for (const key of ["Tab", "Enter"]) {
			type(m, "created:since");
			expect(rows()).toEqual([]);
			expect(muted()).toEqual(["By month: since Oct 2025"]);
			press(m, key);
			expect([key, m.box.text]).toEqual([key, "created:since"]);
		}
		type(m, "created:jan");
		press(m, "Enter");
		expect(m.box.text).toBe("created:jan");
	});

	it("with nothing to choose, its muted line leaves ↑ ↓ and the footer to the box", () => {
		const m = open();
		type(m, "created:s");
		press(m, "ArrowDown");
		press(m, "ArrowUp");
		expect(muted()).toEqual(["By month: since Oct 2025"]);
		expect(document.querySelector(".jet-ft")?.textContent ?? "").not.toContain("Choose value");
		type(m, "created:t");
		expect(document.querySelector(".jet-ft")?.textContent ?? "").toContain("Choose value");
	});

	it("with nothing to choose, Esc is the box's, as with no list; with a value to choose, it closes the list", () => {
		const m = open();
		type(m, "created:s");
		expect(muted()).toEqual(["By month: since Oct 2025"]);
		press(m, "Escape");
		expect(m.box.text).toBe("");
		type(m, "created:t");
		press(m, "Escape");
		expect([m.box.text, document.querySelector(".jet-ac")]).toEqual(["created:t", null]);
	});

	it("closes once nothing is listed and no month form is begun", () => {
		const m = open();
		type(m, "created:x");
		expect(document.querySelector(".jet-ac")).toBeNull();
	});

	it("names none for a value no month form starts with", () => {
		const m = open();
		type(m, "created:7");
		expect(rows()).toEqual(["Past 7 days"]);
		expect(muted()).toEqual([]);
	});
});

// ── The filters bar ──────────────────────────────────────────────────────────

describe("QA: the filters bar", () => {
	it("Edited: picking another window replaces the first (it would have no effect beside it)", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		press(m, "f", ["Mod"]);
		const edited = () =>
			[...document.querySelectorAll<HTMLElement>(".jet-fbar .jet-fb")].find((b) =>
				b.textContent?.startsWith("Edited"),
			);
		edited()?.click();
		pick("Past 7 days");
		edited()?.click();
		pick("Past 30 days");
		expect(chips()).toEqual(["editedpast 30 days"]);
	});

	it("Title only with nothing typed yet does not say “No notes match these filters”", () => {
		const app = vault([
			{ path: "Garden.md", mtime: 5 },
			{ path: "Lyon.md", mtime: 3 },
		]);
		const data = normalizeData(null);
		const search = searchOver(app, false);
		const host = new JetHost(
			app as never,
			notesSearched(app as never),
			() => data,
			() => {},
			() => false,
			() => search,
			undefined,
			undefined,
			new FilterSets(app as never, notesSearched(app as never)),
		);
		let shown: Entry[] = [];
		host.list("", (e) => (shown = e), undefined, [{ kind: "title" }]);
		expect(shown).not.toContainEqual({ type: "notice", title: "No notes match these filters" });
	});

	it("Title only leaves out notes found by a heading or property while the index builds", () => {
		const app = vault([{ path: "Garden.md" }]);
		(app.metadataCache as unknown as { caches: Map<string, unknown> }).caches.set("Garden.md", {
			headings: [{ level: 2, heading: "Watering schedule" }],
		});
		const s = searchOver(app, true);
		expect(items(firstPaint(s, "watering", [])).map((x) => x.path)).toEqual(["Garden.md"]);
		expect(items(firstPaint(s, "watering", [{ kind: "title" }]))).toEqual([]);
	});

	it("a remembered search keeps Title only, as written in the box", () => {
		const { host, data } = realHost(vault([{ path: "a.md" }]));
		host.closed("budget title:only", true, undefined, [{ kind: "title" }]);
		expect(boxFilters(host, data.searches[0] ?? "").map((f) => f.kind)).toContain("title");
	});
});

// ── Reasons ──────────────────────────────────────────────────────────────────

describe("QA: match reasons", () => {
	it("a list property's badge names the value that matched (accents folded), not the first", () => {
		const app = vault([{ path: "a.md", fm: { authors: ["Bob", "Zoë"] } }]);
		const sets = new FilterSets(app as never, notesSearched(app as never));
		const f = { kind: "prop" as const, key: "authors", value: "zoe" };
		expect(sets.notes(f).has("a.md")).toBe(true);
		expect(sets.reason(f, "a.md")).toBe("authors = Zoë");
	});

	it("edited:1d asked again two days later (no vault change) no longer keeps a note edited before that", () => {
		const app = vault([{ path: "a.md", mtime: NOW - 3_600_000 }]);
		const sets = new FilterSets(app as never, notesSearched(app as never));
		const f = { kind: "edited" as const, days: 1 };
		expect(sets.notes(f, NOW).has("a.md")).toBe(true);
		expect(sets.notes(f, NOW + 2 * 86_400_000).has("a.md")).toBe(false);
	});

	it("created:30d kept a note by its date property: the badge does not name the file's creation day", () => {
		const ctime = new Date(2025, 0, 3).getTime();
		const app = vault([{ path: "a.md", fm: { date: "2026-10-01" }, ctime }]);
		const sets = new FilterSets(app as never, notesSearched(app as never));
		const f = { kind: "created" as const, days: 30 };
		expect(sets.notes(f, NOW).has("a.md")).toBe(true);
		const fileDay = new Date(ctime).toLocaleDateString(undefined, { month: "short", day: "numeric" });
		expect(sets.reason(f, "a.md")).not.toBe(`created ${fileDay}`);
	});
});

// ── Sorting ──────────────────────────────────────────────────────────────────

describe("QA: sorting", () => {
	const item = (title: string, mtime = 0): Item => ({
		type: "item",
		path: `${title}.md`,
		title,
		titleRanges: [],
		crumb: "",
		meta: "",
		icon: "file-text",
		mtime,
		ctime: mtime,
	});

	it("filters with no text: oldest first shows the oldest notes, and the count stays the total", () => {
		const notes = Array.from({ length: 60 }, (_, i) => ({ path: `n${i + 1}.md`, mtime: i + 1 }));
		const app = vault(notes);
		const s = searchOver(app, false, new Set(notes.map((n) => n.path)));
		// The modal passes the order with the list (filters alone list a window of the notes they keep).
		const listed = firstPaint(s, "", [{ kind: "tag", tag: "#x" }], "edited-old");
		expect(listed[0]).toMatchObject({ type: "header", count: 60 });
		const sorted = sortEntries(listed, "edited-old");
		expect(items(sorted)[0]?.path).toBe("n1.md");
		expect(sorted[0]).toMatchObject({ type: "header", count: 60 });
	});

	it("sorting keeps the header's By meaning switch", () => {
		const list: Entry[] = [
			{ type: "header", label: "By meaning", count: 2, mode: "meaning" },
			item("b"),
			item("a"),
		];
		expect(sortEntries(list, "title")[0]).toMatchObject({ type: "header", mode: "meaning" });
	});

	it("sorting keeps the “in Obsidian's Search” row on top", () => {
		const list: Entry[] = [
			{ type: "core", query: "task:x", detail: "" },
			{ type: "header", label: "Results", count: 2 },
			item("b"),
			item("a"),
		];
		expect(sortEntries(list, "title")[0]?.type).toBe("core");
	});

	it("Title: A → Z puts Note 2 before Note 10", () => {
		const list: Entry[] = [
			{ type: "header", label: "Results", count: 3 },
			item("Note 10"),
			item("Note 2"),
			item("Note 1"),
		];
		expect(items(sortEntries(list, "title")).map((x) => x.title)).toEqual(["Note 1", "Note 2", "Note 10"]);
	});
});
