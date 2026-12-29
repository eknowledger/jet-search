import { afterEach, describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import type { Explainer } from "../src/explain/explainer";
import type { EitherChip } from "../src/filters/either";
import type { Filter } from "../src/filters/filter";
import { FilterSets } from "../src/filters/sets";
import { type HostScopes, JetHost } from "../src/host";
import type { Feeder } from "../src/index/feeder";
import { type Entry, JetModal } from "../src/modal/jet-modal";
import type { Scope } from "../src/scopes/model";
import type { Where } from "../src/scopes/where";
import { Search } from "../src/search";
import type { JetClient } from "../src/worker/jet-client";
import { edit } from "./box";
import { notesSearched } from "./searched-notes";

/**
 * Words typed in a scope that holds no note: the list says the scope is empty, calmly, and keeps its ways out
 * (search everywhere, with its count, and create the note in the scope). A scope with notes, none of them with
 * the words, still says nothing was found for them.
 */
const MEMBERS: Record<string, string[]> = {
	wood: [],
	pottery: [],
	atlas: ["Atlas/Maps.md", "Atlas/Pace notes.md"],
	cobalt: ["Cobalt/Glaze.md"],
	// Its one note was deleted, and the keeper has not caught up yet.
	hazel: ["Hazel/Gone.md"],
	// The one note both held was deleted too.
	moonbridge: ["Shared/Gone.md", "Moonbridge/Plan.md"],
	nebula: ["Shared/Gone.md"],
};
/** Notes the scopes still name that the vault no longer has. */
const GONE = new Set(["Hazel/Gone.md", "Shared/Gone.md"]);
const NAMES: Record<string, string> = {
	wood: "Woodworking",
	pottery: "Pottery",
	atlas: "Atlas",
	cobalt: "Cobalt",
	hazel: "Hazel",
	moonbridge: "Moonbridge",
	nebula: "Nebula",
};

/** Scopes deleted meanwhile: the keeper no longer names them or keeps their notes. */
const DELETED = new Set<string>();

const setup = () => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	for (const p of Object.values(MEMBERS).flat()) if (!GONE.has(p)) files.set(p, new TFile(p));
	const asked: string[] = [];
	// The worker finds nothing for the words in any scope; everywhere it counts 12 notes.
	const client = {
		query: () => {
			asked.push("query");
			return Promise.resolve({ seq: 1, terms: ["pace"], hits: [] });
		},
		nearest: () => {
			asked.push("nearest");
			return Promise.resolve({ near: [] });
		},
		call: (m: { op: string; text: string }) => {
			asked.push(m.op);
			return Promise.resolve({ text: "paces", notes: 3 });
		},
		count: () => {
			asked.push("count");
			return Promise.resolve({
				hits: Array.from({ length: 12 }, (_, i) => ({ path: `n${i}.md`, score: 1, matched: 1 })),
			});
		},
	} as unknown as JetClient;
	const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
	const data = normalizeData(null);
	data.indexedAt = 1;
	data.settings.excerpts = false;
	const keeper = {
		ensure: () => {},
		membersOf: (id: string) => new Set(DELETED.has(id) ? [] : (MEMBERS[id] ?? [])),
		describe: (id: string) =>
			NAMES[id] && !DELETED.has(id) ? { name: NAMES[id], create: `Hobbies/${NAMES[id]}` } : null,
	};
	// A tag filter keeps the notes tagged #glaze: one in Cobalt, one outside every scope.
	const filterNotes = { notes: () => new Set(["Cobalt/Glaze.md", "Glaze log.md"]) };
	files.set("Glaze log.md", new TFile("Glaze log.md"));
	return { s: new Search(app, notesSearched(app), client, feeder, () => data, keeper, filterNotes), asked };
};
const settle = async () => {
	for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const last = async (
	text: string,
	scope: Where,
	filters: Filter[] = [],
	meaning?: { on: boolean; offered: boolean; both?: boolean },
): Promise<Entry[]> => {
	const { s } = setup();
	const paints: Entry[][] = [];
	s.list(text, (e) => paints.push(e), scope, filters, meaning);
	await settle();
	return paints.at(-1) ?? [];
};
const noticeOf = (e: Entry[]) => e.find((x) => x.type === "notice");
const cards = (e: Entry[]) =>
	e.flatMap((x) =>
		x.type === "widen"
			? [`widen: ${x.label} · ${x.detail}`]
			: x.type === "create"
				? [`create: ${x.text} · ${x.detail}`]
				: x.type === "search"
					? [`search: ${x.query}`]
					: [],
	);

describe("words typed in a scope that holds no note", () => {
	it("says the scope holds no note, and keeps searching everywhere and creating in it", async () => {
		const e = await last("pace", "wood");
		expect(noticeOf(e)).toEqual({
			type: "notice",
			title: "Woodworking holds no note",
			detail: "Search everywhere, or create the note in it.",
		});
		expect(e.find((x) => x.type === "header")).toMatchObject({ label: "Try instead" });
		expect(cards(e)).toEqual([
			"widen: Search everywhere for “pace” · 12 notes outside Woodworking",
			"create: pace · In Woodworking · Hobbies/Woodworking",
		]);
	});

	it("searches as before, and asks for no other spelling: it would be searched in the same empty scope", async () => {
		const { s, asked } = setup();
		s.list("pace", () => {}, "wood");
		await settle();
		expect(asked).toEqual(["query", "count"]);
	});

	it("two scopes with no note in either, joined by or: named as the list names them", async () => {
		const e = await last("pace", ["wood", "pottery"]);
		expect(noticeOf(e)).toEqual({
			type: "notice",
			title: "No note is in Woodworking or Pottery",
			detail: "Search everywhere, or create the note in Woodworking.",
		});
		expect(cards(e)).toEqual([
			"widen: Search everywhere for “pace” · 12 notes outside Woodworking or Pottery",
			"create: pace · In Woodworking · Hobbies/Woodworking",
		]);
	});

	it("scopes joined by and with no note in all of them: the window's own line, as when the host says it first", async () => {
		// Reached by a refresh (a note edited out of one scope), which does not pass through the host.
		expect(await last("pace", { all: ["atlas", "cobalt"] })).toEqual([
			{ type: "join-empty", names: ["Atlas", "Cobalt"] },
		]);
		expect(await last("pace", { all: ["atlas", "cobalt", "wood"] })).toEqual([
			{ type: "join-empty", names: ["Atlas", "Cobalt", "Woodworking"] },
		]);
	});

	it("chips alone, no word to name a note after: the line names only searching everywhere", async () => {
		const chip: EitherChip = { kind: "either", choices: [{ text: "pace" }, { text: "stride" }] };
		const e = await last("", "wood", [chip]);
		expect(noticeOf(e)).toEqual({
			type: "notice",
			title: "Woodworking holds no note",
			detail: "Search everywhere.",
		});
		expect(cards(e).map((c) => c.split(":")[0])).toEqual(["widen"]);
	});
});

describe("a search's last paint in a scope that holds no note", () => {
	const paints = async (filters: Filter[], meaning?: { on: boolean; offered: boolean }) => {
		const { s } = setup();
		const got: { entries: Entry[]; more?: boolean }[] = [];
		s.list("pace", (entries, _st, more) => got.push({ entries, more }), "wood", filters, meaning);
		await settle();
		return got;
	};

	it("Title only: the names finding nothing say more is coming, and the notice that the scope is empty ends it", async () => {
		const got = await paints([{ kind: "title" }]);
		expect(got.length).toBeGreaterThan(1);
		expect(got.slice(0, -1).every((p) => p.more)).toBe(true);
		expect(got.at(-1)?.more).toBeFalsy();
		expect(noticeOf(got.at(-1)?.entries ?? [])).toBeDefined();
	});

	it("by meaning: the notice that the scope is empty is its answer", async () => {
		const got = await paints([], { on: true, offered: false });
		expect(got.at(-1)?.more).toBeFalsy();
		expect(noticeOf(got.at(-1)?.entries ?? [])).toBeDefined();
	});
});

describe("other ways of searching in a scope that holds no note", () => {
	const calm = {
		type: "notice",
		title: "Woodworking holds no note",
		detail: "Search everywhere, or create the note in it.",
	};

	it("by meaning alone: said so, as by words, nothing near asked, and no count of the words everywhere", async () => {
		const { s, asked } = setup();
		const paints: Entry[][] = [];
		s.list("pace", (e) => paints.push(e), "wood", [], { on: true, offered: false });
		await settle();
		const e = paints.at(-1) ?? [];
		expect(noticeOf(e)).toEqual(calm);
		expect(cards(e)).toEqual([
			"widen: Search everywhere for “pace” · undefined",
			"create: pace · In Woodworking · Hobbies/Woodworking",
		]);
		expect(asked).toEqual([]);
	});

	it("by words and by meaning at once: the words' line, calm", async () => {
		expect(noticeOf(await last("pace", "wood", [], { on: false, offered: false, both: true }))).toEqual(calm);
	});

	it("Title only: said so, where the list was blank, with nothing asked of the worker", async () => {
		const { s, asked } = setup();
		const paints: Entry[][] = [];
		s.list("pace", (e) => paints.push(e), "wood", [{ kind: "title" }]);
		await settle();
		const e = paints.at(-1) ?? [];
		expect(noticeOf(e)).toEqual(calm);
		expect(cards(e).map((c) => c.split(":")[0])).toEqual(["widen", "create"]);
		expect(asked).toEqual([]);
	});

	it("a filter beside it: the scope still holds no note", async () => {
		expect(noticeOf(await last("pace", "wood", [{ kind: "tag", tag: "#glaze" }]))).toEqual(calm);
	});

	it("a scope gone meanwhile: the chosen scope holds no note, and the line names only the card there is", async () => {
		const e = await last("pace", "gone");
		expect(noticeOf(e)).toEqual({
			type: "notice",
			title: "The chosen scope holds no note",
			detail: "Create the note.",
		});
		expect(cards(e)).toEqual(["create: pace · A new note with this name"]);
	});
});

describe("filters alone, nothing typed, in a scope that holds no note", () => {
	const calm = { type: "notice", title: "Woodworking holds no note" };
	const tag: Filter = { kind: "tag", tag: "#glaze" };

	it("says the scope holds no note, not that no note matches the filters, with nothing offered and nothing asked", async () => {
		const { s, asked } = setup();
		const paints: Entry[][] = [];
		s.list("", (e) => paints.push(e), "wood", [tag]);
		await settle();
		expect(paints).toEqual([[calm]]);
		expect(asked).toEqual([]);
	});

	it("the same with Title only, alone or beside the filter, by meaning, and in every order", async () => {
		expect(await last("", "wood", [{ kind: "title" }])).toEqual([calm]);
		expect(await last("", "wood", [{ kind: "title" }, tag])).toEqual([calm]);
		expect(await last("", "wood", [tag], { on: true, offered: false })).toEqual([calm]);
		for (const order of ["best", "edited-new", "edited-old", "created-new", "created-old", "title"] as const) {
			const { s } = setup();
			const paints: Entry[][] = [];
			s.list("", (e) => paints.push(e), "wood", [tag], undefined, order);
			expect(paints.at(-1)).toEqual([calm]);
		}
	});

	it("several scopes: none with a note, or none in all of them, named as the list names them", async () => {
		expect(await last("", ["wood", "pottery"], [tag])).toEqual([
			{ ...calm, title: "No note is in Woodworking or Pottery" },
		]);
		expect(await last("", { all: ["atlas", "cobalt"] }, [tag])).toEqual([
			{ type: "join-empty", names: ["Atlas", "Cobalt"] },
		]);
	});

	it("a scope with notes, none of them kept by the filter: no notes match these filters, as before", async () => {
		expect(await last("", "atlas", [tag])).toEqual([{ type: "notice", title: "No notes match these filters" }]);
	});

	it("an empty scope or'd with one that has notes: the filter's notes in that one", async () => {
		const e = await last("", ["wood", "cobalt"], [tag]);
		expect(e.filter((x) => x.type === "item").map((x) => x.type === "item" && x.path)).toEqual(["Cobalt/Glaze.md"]);
	});
});

describe("words typed in a scope with notes, none of them with the words", () => {
	it("says nothing was found for the words, with the spelling the vault uses", async () => {
		const { s, asked } = setup();
		const paints: Entry[][] = [];
		s.list("zebra", (e) => paints.push(e), "atlas");
		await settle();
		const e = paints.at(-1) ?? [];
		expect(noticeOf(e)).toEqual({ type: "notice", title: "No results for “zebra” in Atlas" });
		expect(cards(e)).toContain("search: paces");
		expect(asked).toContain("suggest");
	});

	it("a filter that keeps none of the scope's notes: nothing was found, as before", async () => {
		expect(noticeOf(await last("zebra", "atlas", [{ kind: "tag", tag: "#glaze" }]))).toEqual({
			type: "notice",
			title: "No results for “zebra” in Atlas",
		});
	});

	it("an empty scope or'd with one that has notes: the words were searched, so nothing was found for them", async () => {
		const e = await last("zebra", ["wood", "atlas"]);
		expect(noticeOf(e)).toEqual({ type: "notice", title: "No results for “zebra” in Woodworking or Atlas" });
	});
});

describe("a scope deleted from an and search while its chip is on", () => {
	afterEach(() => DELETED.clear());

	it("says the search as it now is, the scopes left and the one deleted, not that a scope left holds no note", async () => {
		DELETED.add("cobalt");
		for (const words of ["pace", ""])
			expect(await last(words, { all: ["atlas", "cobalt"] })).toEqual([
				{ type: "join-empty", names: ["Atlas"], gone: 1 },
			]);
		expect(await last("", { all: ["atlas", "cobalt"] }, [{ kind: "tag", tag: "#glaze" }])).toEqual([
			{ type: "join-empty", names: ["Atlas"], gone: 1 },
		]);
		expect(await last("pace", { all: ["atlas", "wood", "cobalt"] })).toEqual([
			{ type: "join-empty", names: ["Atlas", "Woodworking"], gone: 1 },
		]);
	});

	it("a scope deleted on its own, or in an or join, is said as before", async () => {
		DELETED.add("cobalt");
		expect(noticeOf(await last("zebra", ["atlas", "cobalt"]))).toEqual({
			type: "notice",
			title: "No results for “zebra” in Atlas",
		});
		expect(noticeOf(await last("pace", ["wood", "cobalt"]))).toMatchObject({ title: "Woodworking holds no note" });
		expect(noticeOf(await last("pace", "cobalt"))).toMatchObject({ title: "The chosen scope holds no note" });
	});
});

describe("a scope whose last note was just deleted, before Jet catches up", () => {
	// Hazel still names its one note; the vault no longer has it.
	const calm = { type: "notice", title: "Hazel holds no note" };

	it("words typed: it holds no note, as with nothing typed, not that nothing was found", async () => {
		const { s, asked } = setup();
		const paints: Entry[][] = [];
		s.list("zebra", (e) => paints.push(e), "hazel");
		await settle();
		const e = paints.at(-1) ?? [];
		expect(noticeOf(e)).toEqual({ ...calm, detail: "Search everywhere, or create the note in it." });
		expect(cards(e).map((c) => c.split(":")[0])).toEqual(["widen", "create"]);
		// Nothing more is asked for it than for a scope with no note: no other spelling.
		expect(asked).toEqual(["query", "count"]);
	});

	it("filters alone, Title only and by meaning: the same", async () => {
		expect(await last("", "hazel", [{ kind: "tag", tag: "#glaze" }])).toEqual([calm]);
		expect(noticeOf(await last("zebra", "hazel", [], { on: false, offered: false, both: true }))).toMatchObject(
			calm,
		);
		expect(noticeOf(await last("zebra", "hazel", [{ kind: "title" }]))).toMatchObject(calm);
		expect(noticeOf(await last("zebra", "hazel", [], { on: true, offered: false }))).toMatchObject(calm);
	});
});

/** The window over the real host and search: what the list draws, typed key by key, pasted at once, or recalled. */
describe("the window, typed, pasted and recalled", () => {
	let asked = 0;
	let request: { scopeNames?: readonly string[]; scopesGone?: number } | null = null;
	const scope = (id: string): Scope => ({
		id,
		name: NAMES[id] ?? id,
		aliases: [],
		kind: "",
		rules: [{ kind: "folder", path: NAMES[id] ?? id }],
		combine: "any",
		mode: "suggest",
		source: "manual",
	});
	/** The windows opened and not yet closed: a pass closes its own, so none of its timers reach the next. */
	const windows: JetModal[] = [];
	const shut = () => {
		for (const w of windows.splice(0)) w.close();
		document.body.replaceChildren();
	};
	/** `recall`: a recent search, as the window remembers it: the box's text as written. */
	const open = (recall?: string) => {
		const { s } = setup();
		const data = normalizeData(null);
		data.scopes = Object.keys(NAMES).map(scope);
		const access: HostScopes = {
			all: () => data.scopes,
			ensure: () => {},
			count: (id) => MEMBERS[id]?.length ?? 0,
			membersOf: (id) => new Set(DELETED.has(id) ? [] : (MEMBERS[id] ?? [])),
			ruleCount: () => 1,
			edit: () => {},
			ambiguity: () => null,
			measure: () => {},
		};
		// An explainer that never answers: the window offers Explain, so a nothing-found notice links to it.
		const explainer = {
			run: (r: typeof request) => ((request = r), asked++, new Promise(() => {})),
		} as unknown as Explainer;
		const empty = new App() as never;
		const host = new JetHost(
			empty,
			notesSearched(empty),
			() => data,
			() => {},
			() => false,
			() => s,
			undefined,
			access,
			new FilterSets(empty, notesSearched(empty)),
			explainer,
		);
		// As the window closes it: the box's text, its scopes and filters written in it.
		if (recall) host.closed(recall, true);
		const m = new JetModal(new App() as never, host, "");
		m.open();
		windows.push(m);
		return { m, data };
	};
	const put = (m: JetModal, text: string) => {
		edit(m, text);
	};
	const press = (m: JetModal, key: string) =>
		(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, []);
	/** The notice as drawn: its icon, its lines, and whether it links to Explain. */
	const drawn = () => {
		const el = document.querySelector<HTMLElement>(".jet-notice");
		return {
			icon: el?.querySelector(".jet-ic")?.getAttribute("data-icon"),
			title: el?.querySelector(".jet-nt")?.textContent ?? "",
			detail: el?.querySelector(".jet-nd")?.textContent ?? "",
			why: !!el?.querySelector(".jet-nwhy"),
		};
	};
	/**
	 * The scopes, then a tag filter, then the words. Scopes joined by or beside the rest are in brackets: one choice,
	 * the rest in any of them.
	 */
	const threeWays = async (ids: string[], words: string, join?: "and" | "or", filters: Filter[] = []) => {
		const tags = filters.map((f) => (f.kind === "tag" ? `${f.tag} ` : "")).join("");
		const scoped = ids.map((id) => `in:${NAMES[id]}`).join(join ? ` ${join} ` : " ");
		const grouped = join === "or" && (tags || words) ? `(${scoped})` : scoped;
		const text = `${grouped} ${tags}${words}${words ? " " : ""}`;
		const out = [];
		for (const how of ["typed", "pasted", "recalled"] as const) {
			const { m, data } = open(how === "recalled" ? text.trim() : undefined);
			if (how === "typed") for (const ch of text) put(m, m.box.text + ch);
			if (how === "pasted") put(m, text);
			if (how === "recalled") {
				expect(data.searches[0]).toBe(text.trim());
				press(m, "Enter");
			}
			await settle();
			out.push({ how, ...drawn(), list: document.querySelector(".jet-list")?.textContent ?? "" });
			shut();
		}
		return out;
	};
	afterEach(() => {
		shut();
		asked = 0;
		DELETED.clear();
	});

	it("an and search, one of its scopes deleted while its chip is on: the search as it now is, typed, pasted and recalled", async () => {
		const text = "in:Atlas and in:Cobalt zebra ";
		for (const how of ["typed", "pasted", "recalled"] as const) {
			const { m, data } = open(how === "recalled" ? text.trim() : undefined);
			if (how === "typed") for (const ch of text) put(m, m.box.text + ch);
			if (how === "pasted") put(m, text);
			if (how === "recalled") press(m, "Enter");
			await settle();
			// Cobalt is deleted; the list is asked again.
			DELETED.add("cobalt");
			data.scopes = data.scopes.filter((s) => s.id !== "cobalt");
			put(m, m.box.text);
			await settle();
			const list = () => document.querySelector(".jet-list")?.textContent ?? "";
			expect([how, list()]).toEqual([
				how,
				"No note is in both Atlas and a deleted scope⌫Notes in eitherWhy? ⌘⇧E",
			]);
			// Explain is asked about the same search: Atlas, and one scope deleted.
			(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press("e", ["Mod", "Shift"]);
			await settle();
			expect([how, request?.scopeNames, request?.scopesGone]).toEqual([how, ["Atlas"], 1]);
			// ⌫ at the start makes it the notes in either: Atlas's, none of them with the words.
			m.box.select(0);
			press(m, "Backspace");
			await settle();
			expect([how, drawn().title]).toEqual([how, "No results for “zebra” in Atlas"]);
			shut();
			DELETED.clear();
		}
	});

	it("Why? on a scope that holds no note opens the explanation, words typed or not", async () => {
		for (const text of ["in:Woodworking pace", "in:Woodworking "]) {
			const { m } = open();
			put(m, text);
			await settle();
			document.querySelector<HTMLElement>(".jet-nwhy")?.click();
			await settle();
			// Asked at least once: a late paint of the list may ask again, as the pane follows the list.
			expect([
				text,
				asked > 0,
				document.querySelector(".jet-modal")?.classList.contains("is-explaining"),
			]).toEqual([text, true, true]);
			shut();
			asked = 0;
		}
	});

	it("one empty scope: its line, calm, with Why? as every list that finds nothing", async () => {
		for (const x of await threeWays(["wood"], "pace"))
			expect(x).toEqual({
				how: x.how,
				list: x.list,
				icon: "info",
				title: "Woodworking holds no note",
				detail: "Search everywhere, or create the note in it.",
				why: true,
			});
	});

	it("two empty scopes joined by or", async () => {
		for (const x of await threeWays(["wood", "pottery"], "pace", "or"))
			expect(x).toMatchObject({ icon: "info", title: "No note is in Woodworking or Pottery", why: true });
	});

	it("scopes joined by and with no note in all of them: the list's own line, calm, with Why?", async () => {
		for (const [one, two] of [
			["atlas", "cobalt"],
			["wood", "pottery"],
		] as const)
			for (const x of await threeWays([one, two], "pace", "and")) {
				expect(x.list).toContain(`No note is in both ${NAMES[one]} and ${NAMES[two]}`);
				expect([x.icon, x.why]).toEqual(["info", true]);
			}
	});

	it("a filter alone, nothing typed: the scope holds no note, calm, with no line under it", async () => {
		for (const x of await threeWays(["wood"], "", undefined, [{ kind: "tag", tag: "#glaze" }]))
			expect(x).toEqual({
				how: x.how,
				list: x.list,
				icon: "info",
				title: "Woodworking holds no note",
				detail: "",
				why: true,
			});
		for (const x of await threeWays(["wood", "pottery"], "", "or", [{ kind: "tag", tag: "#glaze" }]))
			expect(x).toMatchObject({ icon: "info", title: "No note is in Woodworking or Pottery", why: true });
	});

	it("the scope alone, nothing typed: it holds no note, where the list was blank", async () => {
		for (const x of await threeWays(["wood"], ""))
			expect(x).toEqual({
				how: x.how,
				list: x.list,
				icon: "info",
				title: "Woodworking holds no note",
				detail: "",
				why: true,
			});
		for (const x of await threeWays(["wood", "pottery"], "", "or"))
			expect(x).toMatchObject({ icon: "info", title: "No note is in Woodworking or Pottery", why: true });
		// Its members name a note that is gone: no note is there to list either; the same with words typed or a
		// filter alone.
		for (const [words, filters] of [
			["", []],
			["zebra", []],
			["", [{ kind: "tag", tag: "#glaze" }]],
		] as Array<[string, Filter[]]>)
			for (const x of await threeWays(["hazel"], words, undefined, filters))
				expect([words, x]).toMatchObject([words, { icon: "info", title: "Hazel holds no note", why: true }]);
	});

	it("scopes joined by and whose one shared note was just deleted: no note is in both, typed, pasted and recalled", async () => {
		for (const words of ["", "zebra"])
			for (const x of await threeWays(["moonbridge", "nebula"], words, "and"))
				expect([words, x.how, x.list]).toEqual([
					words,
					x.how,
					"No note is in both Moonbridge and Nebula⌫Notes in eitherWhy? ⌘⇧E",
				]);
	});

	it("a filter alone in a scope with notes, none of them kept: no notes match these filters, as before, calm", async () => {
		for (const x of await threeWays(["atlas"], "", undefined, [{ kind: "tag", tag: "#glaze" }]))
			expect(x).toMatchObject({ icon: "info", title: "No notes match these filters", why: true });
	});

	it("a scope with notes, none of them with the words: as before, calm", async () => {
		for (const x of await threeWays(["atlas"], "zebra"))
			expect(x).toMatchObject({ icon: "info", title: "No results for “zebra” in Atlas", why: true });
	});

	it("an empty scope or'd with one that has notes: as before, calm", async () => {
		for (const x of await threeWays(["wood", "atlas"], "zebra", "or"))
			expect(x).toMatchObject({
				icon: "info",
				title: "No results for “zebra” in Woodworking or Atlas",
				why: true,
			});
	});
});
