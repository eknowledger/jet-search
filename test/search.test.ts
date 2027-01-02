import { afterEach, describe, expect, it, vi } from "vitest";
import { App, Platform, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import type { Feeder } from "../src/index/feeder";
import type { Entry } from "../src/modal/jet-modal";
import { Search } from "../src/search";
import type { JetClient } from "../src/worker/jet-client";
import { notesSearched } from "./searched-notes";

type Item = Extract<Entry, { type: "item" }>;

/** A vault of two notes; the index never answers (the worker is still building, or asleep). */
const setup = (building: boolean): Search => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	const caches = (app.metadataCache as unknown as { caches: Map<string, unknown> }).caches;
	for (const p of ["Projects/Garden.md", "Trips/Lyon.md"]) files.set(p, new TFile(p));
	caches.set("Projects/Garden.md", {
		headings: [{ level: 2, heading: "Watering schedule" }],
		tags: [{ tag: "#outdoors" }],
	});
	caches.set("Trips/Lyon.md", { frontmatter: { status: "planned", aliases: ["Lugdunum"], tags: ["travel"] } });
	const feeder = {
		progress: building ? { done: 100, total: 1400 } : null,
		ensure: () => new Promise<void>(() => {}),
	} as unknown as Feeder;
	const data = normalizeData(null);
	data.indexedAt = building ? null : 1;
	return new Search(app, notesSearched(app), {} as JetClient, feeder, () => data);
};

const vaultOf = (s: Search): { calls: string[] } => (s as unknown as { app: { vault: { calls: string[] } } }).app.vault;

const first = (s: Search, text: string): Item[] => {
	let shown: Entry[] = [];
	s.list(text, (entries) => {
		if (!shown.length) shown = entries;
	});
	return shown.filter((e): e is Item => e.type === "item");
};

describe("search before the index is ready", () => {
	it("finds notes by heading, tag and property in the same frame while the first build runs", () => {
		const s = setup(true);
		const byHeading = first(s, "watering");
		expect(byHeading.map((e) => e.path)).toEqual(["Projects/Garden.md"]);
		expect(byHeading[0]?.excerpt?.text).toBe("Watering schedule");
		expect(byHeading[0]?.excerpt?.marks).toEqual([[0, 8]]);
		expect(first(s, "outdoors").map((e) => e.path)).toEqual(["Projects/Garden.md"]);
		expect(first(s, "status planned")[0]?.excerpt?.text).toBe("status: planned");
		expect(first(s, "travel")[0]?.excerpt?.text).toBe("#travel");
	});

	it("leaves headings, tags and properties to the index once it is ready", () => {
		const s = setup(false);
		expect(first(s, "watering")).toEqual([]);
	});

	it("shows a note once, under its name when the name matches", () => {
		const s = setup(true);
		const rows = first(s, "garden");
		expect(rows.map((e) => e.path)).toEqual(["Projects/Garden.md"]);
		expect(rows[0]?.excerpt).toBeUndefined();
	});
});

describe("warming up when the modal opens", () => {
	it("builds Tier 0 just after the modal's first paint, so the first letter only matches", () => {
		vi.useFakeTimers();
		try {
			const s = setup(true);
			s.warm();
			expect(vaultOf(s).calls).toEqual([]);
			vi.runAllTimers();
			const built = vaultOf(s).calls.length;
			expect(built).toBeGreaterThan(0);
			expect(first(s, "watering").map((e) => e.path)).toEqual(["Projects/Garden.md"]);
			expect(vaultOf(s).calls.length).toBe(built);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("opening the index when the modal opens", () => {
	it("starts opening the saved index at once, while Tier 0 is built after the first paint", () => {
		vi.useFakeTimers();
		try {
			const app = new App();
			(app.vault as unknown as { files: Map<string, TFile> }).files.set("Garden.md", new TFile("Garden.md"));
			let ensured = 0;
			const feeder = {
				progress: null,
				ensure: () => {
					ensured++;
					return Promise.resolve();
				},
			} as unknown as Feeder;
			const data = normalizeData(null);
			data.indexedAt = 1;
			const s = new Search(app, notesSearched(app), {} as JetClient, feeder, () => data);
			s.warm();
			expect(ensured).toBe(1);
			expect(vaultOf(s).calls).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("leaves a failed open to the first search, which reports it", async () => {
		const app = new App();
		const feeder = { progress: null, ensure: () => Promise.reject(new Error("no worker")) } as unknown as Feeder;
		const data = normalizeData(null);
		const s = new Search(app, notesSearched(app), {} as JetClient, feeder, () => data);
		expect(() => s.warm()).not.toThrow();
		await Promise.resolve();
	});
});

describe("Tier 0 on a phone with a large vault", () => {
	afterEach(() => {
		Platform.isMobile = false;
		vi.restoreAllMocks();
	});

	/** 400 notes and a clock that moves 10 ms per reading, so one slice of 8 ms holds a single chunk. */
	const large = () => {
		Platform.isMobile = true;
		let t = 0;
		vi.spyOn(performance, "now").mockImplementation(() => (t += 10));
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		for (let i = 0; i < 400; i++) files.set(`Notes/Note ${i}.md`, new TFile(`Notes/Note ${i}.md`));
		files.set("Notes/Garden plan.md", new TFile("Notes/Garden plan.md"));
		const feeder = {
			progress: { done: 1, total: 2 },
			ensure: () => new Promise<void>(() => {}),
		} as unknown as Feeder;
		const data = normalizeData(null);
		const s = new Search(app, notesSearched(app), {} as JetClient, feeder, () => data);
		const paints: Item[][] = [];
		const paint = (entries: Entry[]): void => {
			paints.push(entries.filter((e): e is Item => e.type === "item"));
		};
		return { files, s, paints, paint };
	};

	it("does not hold up the first search, and shows the names once they are ready", async () => {
		const { s, paints, paint } = large();
		s.list("garden", paint);
		expect(paints.at(-1)).toEqual([]);
		await vi.waitFor(() => expect(paints.at(-1)?.map((e) => e.path)).toEqual(["Notes/Garden plan.md"]));
	});

	it("keeps a note created, renamed or deleted while the names are being built", async () => {
		const { files, s, paints, paint } = large();
		s.list("garden", paint);
		const created = new TFile("Notes/Garden shed.md");
		files.set(created.path, created);
		s.nameChanged(created);
		const doomed = files.get("Notes/Garden plan.md") as TFile;
		files.delete(doomed.path);
		s.nameDeleted(doomed.path);
		await vi.waitFor(() => expect(paints.at(-1)?.length).toBeGreaterThan(0));
		expect(paints.at(-1)?.map((e) => e.path)).toEqual(["Notes/Garden shed.md"]);
	});

	it("builds at once, in the first slice, when the vault is small", () => {
		Platform.isMobile = true;
		const s = setup(true);
		expect(first(s, "garden").map((e) => e.path)).toEqual(["Projects/Garden.md"]);
	});
});

describe("searching inside a scope", () => {
	/** Three notes, two in a "Garden" scope; the worker answers with all three. */
	const scoped = () => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		for (const p of ["Garden/Beds.md", "Garden/Bean poles.md", "Trips/Beaufort.md"]) files.set(p, new TFile(p));
		const queries: Array<{ text: string; scope?: string | string[] }> = [];
		const client = {
			query: (text: string, opts: { scope?: string | string[] }) => {
				queries.push({ text, scope: opts.scope });
				return Promise.resolve({
					seq: 1,
					terms: ["be"],
					hits: ["Garden/Beds.md", "Trips/Beaufort.md"]
						.filter((p) => !opts.scope || p.startsWith("Garden/"))
						.map((path) => ({ path, score: 1, matched: 1 })),
				});
			},
		} as unknown as JetClient;
		const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
		const data = normalizeData(null);
		data.indexedAt = 1;
		data.settings.excerpts = false;
		let ensured = 0;
		const members = new Set(["Garden/Beds.md", "Garden/Bean poles.md"]);
		const keeper = {
			ensure: () => {
				ensured++;
			},
			membersOf: (id: string) =>
				id === "garden" ? members : id === "trips" ? new Set(["Trips/Beaufort.md"]) : new Set<string>(),
		};
		const s = new Search(app, notesSearched(app), client, feeder, () => data, keeper);
		return { s, queries, ensured: () => ensured };
	};
	const settle = () => new Promise((r) => setTimeout(r, 0));

	it("names match only the scope's notes in the first frame; the worker is asked with the scope", async () => {
		const { s, queries, ensured } = scoped();
		const paints: Entry[][] = [];
		s.list("bea", (e) => paints.push(e), "garden");
		const items = (e: Entry[] | undefined) =>
			(e ?? []).filter((x): x is Item => x.type === "item").map((x) => x.path);
		expect(items(paints[0])).toEqual(["Garden/Bean poles.md"]);
		expect(ensured()).toBe(1);
		await settle();
		await settle();
		expect(queries).toEqual([{ text: "bea", scope: "garden" }]);
		expect(items(paints.at(-1))).not.toContain("Trips/Beaufort.md");
	});

	it("several scopes: names from either, the worker asked with both", async () => {
		const { s, queries } = scoped();
		const paints: Entry[][] = [];
		s.list("bea", (e) => paints.push(e), ["garden", "trips"]);
		const items = (e: Entry[] | undefined) =>
			(e ?? []).filter((x): x is Item => x.type === "item").map((x) => x.path);
		expect(items(paints[0]).sort()).toEqual(["Garden/Bean poles.md", "Trips/Beaufort.md"]);
		await settle();
		await settle();
		expect(queries).toEqual([{ text: "bea", scope: ["garden", "trips"] }]);
	});

	it("without a scope, everything", async () => {
		const { s, queries } = scoped();
		const paints: Entry[][] = [];
		s.list("bea", (e) => paints.push(e));
		await settle();
		await settle();
		expect(queries).toEqual([{ text: "bea", scope: undefined }]);
		expect((paints.at(-1) ?? []).filter((x): x is Item => x.type === "item").map((x) => x.path)).toContain(
			"Trips/Beaufort.md",
		);
	});
});

describe("searching with filters", () => {
	const filtered = () => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		const paths = ["a/Draft one.md", "a/Draft two.md", "b/Done.md"];
		paths.forEach((p, i) => {
			const f = new TFile(p);
			f.stat.mtime = (i + 1) * 1000;
			files.set(p, f);
		});
		const queries: Array<{ text: string; allow?: string[] }> = [];
		const client = {
			query: (text: string, opts: { allow?: string[] }) => {
				queries.push({ text, allow: opts.allow });
				return Promise.resolve({
					seq: 1,
					terms: [],
					hits: (opts.allow ?? paths).map((path) => ({ path, score: 1, matched: 1 })),
				});
			},
		} as unknown as JetClient;
		const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
		const data = normalizeData(null);
		data.indexedAt = 1;
		data.settings.excerpts = false;
		const drafts = new Set(["a/Draft one.md", "a/Draft two.md"]);
		const s = new Search(app, notesSearched(app), client, feeder, () => data, undefined, { notes: () => drafts });
		return { s, queries };
	};
	const settle = () => new Promise((r) => setTimeout(r, 0));
	const items = (e: Entry[] | undefined) => (e ?? []).filter((x): x is Item => x.type === "item").map((x) => x.path);
	const DRAFT = { kind: "prop", key: "status", value: "draft" } as const;

	it("the worker is asked for the filters' notes only; names too", async () => {
		const { s, queries } = filtered();
		const paints: Entry[][] = [];
		s.list("do", (e) => paints.push(e), undefined, [DRAFT]);
		expect(items(paints[0])).toEqual([]);
		await settle();
		await settle();
		expect(queries[0]?.allow?.sort()).toEqual(["a/Draft one.md", "a/Draft two.md"]);
		expect(items(paints.at(-1)).sort()).toEqual(["a/Draft one.md", "a/Draft two.md"]);
	});

	it("filters and no text: their notes, most recently changed first", () => {
		const { s, queries } = filtered();
		let shown: Entry[] = [];
		s.list("", (e) => (shown = e), undefined, [DRAFT]);
		expect(items(shown)).toEqual(["a/Draft two.md", "a/Draft one.md"]);
		expect(queries).toEqual([]);
	});

	it("Title only: names alone, no full text", async () => {
		const { s, queries } = filtered();
		let shown: Entry[] = [];
		s.list("draft", (e) => (shown = e), undefined, [{ kind: "title" }]);
		await settle();
		expect(queries).toEqual([]);
		expect(items(shown).sort()).toEqual(["a/Draft one.md", "a/Draft two.md"]);
	});
});

describe("match reasons", () => {
	it("a row says what its filters found, and which property holds a hit outside the body", async () => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		const caches = (app.metadataCache as unknown as { caches: Map<string, unknown> }).caches;
		files.set("a/Note.md", new TFile("a/Note.md"));
		caches.set("a/Note.md", { frontmatter: { summary: "The garden plan of the system", status: "draft" } });
		const client = {
			query: () =>
				Promise.resolve({ seq: 1, terms: ["garden"], hits: [{ path: "a/Note.md", score: 1, matched: 1 }] }),
		} as unknown as JetClient;
		const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
		const data = normalizeData(null);
		data.indexedAt = 1;
		const s = new Search(app, notesSearched(app), client, feeder, () => data, undefined, {
			notes: () => new Set(["a/Note.md"]),
			reason: () => "status = draft",
		});
		const paints: Entry[][] = [];
		s.list("garden", (e) => paints.push(e), undefined, [{ kind: "prop", key: "status", value: "draft" }]);
		for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
		const row = (paints.at(-1) ?? []).find((e): e is Item => e.type === "item");
		expect(row?.reasons).toEqual(["status = draft", "summary"]);
		expect(row?.excerpt?.text).toBe("The garden plan of the system");
	});
});

describe("handing structural queries to Obsidian Search", () => {
	it("line:, section:, block:, task: and a /regex/ offer core Search first; plain words do not", async () => {
		const { wantsCoreSearch } = await import("../src/search");
		for (const q of [
			"line:(alpha beta)",
			"notes section:intro",
			"block:quote",
			"task:call",
			"-task-todo:x",
			"/foo.*bar/ note",
			// Where the box's reader starts a word: after a bracket too (#133).
			"(line:(a b) or #home)",
			"(/a b/ or #home)",
		])
			expect(wantsCoreSearch(q), q).toBe(true);
		for (const q of ["status:draft", "path:a", "a/b/c", "http://x/y", "plain words"])
			expect(wantsCoreSearch(q), q).toBe(false);
		const s = setup(true);
		const rows = (() => {
			let shown: Entry[] = [];
			s.list("line:(garden)", (e) => {
				if (!shown.length) shown = e;
			});
			return shown;
		})();
		expect(rows[0]).toMatchObject({ type: "core", query: "line:(garden)" });
	});
});

describe("titles and a rare exact word in the text", () => {
	const run = async (rare: boolean): Promise<string[]> => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		for (const p of ["Trips/Lyon.md", "Trips/Rome.md", "Trips/Oslo.md", "Gear/Lens guide.md"])
			files.set(p, new TFile(p));
		const client = {
			query: () =>
				Promise.resolve({
					seq: 1,
					terms: ["trips"],
					hits: [{ path: "Gear/Lens guide.md", score: 1, matched: 1, edits: 0 }],
					rare,
				}),
		};
		const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
		const data = normalizeData(null);
		data.indexedAt = 1;
		data.settings.excerpts = false;
		const s = new Search(app, notesSearched(app), client as unknown as JetClient, feeder, () => data);
		let last: Entry[] = [];
		s.list("trips", (e) => (last = e));
		for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
		return last.filter((e): e is Item => e.type === "item").map((e) => e.path);
	};

	it("lists notes that match only by their folder after the note that holds the exact word", async () => {
		const rows = await run(true);
		expect(rows[0]).toBe("Gear/Lens guide.md");
		expect(rows.slice(1).sort()).toEqual(["Trips/Lyon.md", "Trips/Oslo.md", "Trips/Rome.md"]);
	});

	it("keeps folder matches first when the word is not rare", async () => {
		const rows = await run(false);
		expect(rows.at(-1)).toBe("Gear/Lens guide.md");
	});
});

describe("excluded words and titles", () => {
	it("leaves out a title row whose note the search left out for an excluded word", async () => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		for (const p of ["Tarte Tatin.md", "Tarte au citron.md"]) files.set(p, new TFile(p));
		const client = {
			query: () =>
				Promise.resolve({
					seq: 1,
					terms: ["tarte"],
					hits: [{ path: "Tarte au citron.md", score: 1, matched: 1, edits: 0, exact: 1 }],
					left: ["Tarte Tatin.md"],
				}),
		};
		const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
		const data = normalizeData(null);
		data.indexedAt = 1;
		data.settings.excerpts = false;
		const s = new Search(app, notesSearched(app), client as unknown as JetClient, feeder, () => data);
		let last: Entry[] = [];
		s.list("tarte -pommes", (e) => (last = e));
		for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
		const rows = last.filter((e): e is Item => e.type === "item").map((e) => e.path);
		expect(rows).toEqual(["Tarte au citron.md"]);
	});
});

describe("rows found only by a near spelling", () => {
	const run = async (hits: Array<{ path: string; edits: number }>, titled = true): Promise<string[]> => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		for (const p of [
			"Ideas for the server.md",
			"Cats.md",
			"Costs.md",
			"Plays.md",
			...(titled ? ["Cast list.md"] : []),
		])
			files.set(p, new TFile(p));
		const client = {
			query: () =>
				Promise.resolve({
					seq: 1,
					terms: ["cast"],
					hits: hits.map((h) => ({ ...h, score: 1, matched: 1, exact: h.edits ? 0 : 1 })),
				}),
		};
		const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
		const data = normalizeData(null);
		data.indexedAt = 1;
		data.settings.excerpts = false;
		const s = new Search(app, notesSearched(app), client as unknown as JetClient, feeder, () => data);
		let last: Entry[] = [];
		s.list("cast ", (e) => (last = e));
		for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
		return last.filter((e): e is Item => e.type === "item").map((e) => e.path);
	};

	it("are left out when a row holds the word as typed", async () => {
		const rows = await run([
			{ path: "Plays.md", edits: 0 },
			{ path: "Cats.md", edits: 1 },
			{ path: "Costs.md", edits: 1 },
		]);
		expect(rows).toContain("Plays.md");
		expect(rows).toContain("Cast list.md");
		expect(rows).not.toContain("Cats.md");
		expect(rows).not.toContain("Costs.md");
	});

	it("stay when they are all there is", async () => {
		const rows = await run(
			[
				{ path: "Cats.md", edits: 1 },
				{ path: "Costs.md", edits: 1 },
			],
			false,
		);
		expect(rows).toEqual(expect.arrayContaining(["Cats.md", "Costs.md"]));
	});
});

describe("a title that is a near spelling of the search", () => {
	const run = async (titles: readonly string[]): Promise<string[]> => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		for (const p of [...titles, "Cobalt kitchen.md", "Amber Studio menu.md", "Moonbridge.md"])
			files.set(p, new TFile(p));
		const client = {
			query: () =>
				Promise.resolve({
					seq: 1,
					terms: ["recipe", "ideas"],
					hits: [
						{ path: "Cobalt kitchen.md", score: 2, matched: 2, edits: 0, exact: 2 },
						{ path: "Amber Studio menu.md", score: 1, matched: 2, edits: 0, exact: 2 },
						{ path: "Moonbridge.md", score: 3, matched: 1, edits: 0, exact: 1 },
					],
				}),
		};
		const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
		const data = normalizeData(null);
		data.indexedAt = 1;
		data.settings.excerpts = false;
		const s = new Search(app, notesSearched(app), client as unknown as JetClient, feeder, () => data);
		let last: Entry[] = [];
		s.list("Recipe ideas", (e) => (last = e));
		for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
		return last.filter((e): e is Item => e.type === "item").map((e) => e.path);
	};

	it("stays after the notes that hold every word as typed", async () => {
		expect(await run(["Recipie ideas.md"])).toEqual([
			"Cobalt kitchen.md",
			"Amber Studio menu.md",
			"Recipie ideas.md",
			"Moonbridge.md",
		]);
	});

	it("is left out when it only comes close another way", async () => {
		const rows = await run(["Recipie ideas.md", "Receipt pile ideas.md", "Recipient ideas.md"]);
		expect(rows).toContain("Recipie ideas.md");
		expect(rows).not.toContain("Receipt pile ideas.md");
		expect(rows).not.toContain("Recipient ideas.md");
	});

	it("with a word searched with another first letter, comes after the notes that hold every word", async () => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		for (const p of ["Kitchin ideas.md", "Cobalt.md", "Moonbridge.md"]) files.set(p, new TFile(p));
		const client = {
			query: () =>
				Promise.resolve({
					seq: 1,
					terms: ["kitchen", "ideas"],
					hits: [
						{ path: "Cobalt.md", score: 2, matched: 2, edits: 0, exact: 2 },
						{ path: "Moonbridge.md", score: 3, matched: 1, edits: 0, exact: 1 },
					],
					fixes: [{ word: "bitchen", to: ["kitchen"] }],
				}),
		};
		const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
		const data = normalizeData(null);
		data.indexedAt = 1;
		data.settings.excerpts = false;
		const s = new Search(app, notesSearched(app), client as unknown as JetClient, feeder, () => data);
		let last: Entry[] = [];
		s.list("bitchen ideas", (e) => (last = e));
		for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
		const items = last.filter((e): e is Item => e.type === "item");
		// Kitchin is a near spelling of kitchen, the word bitchen was searched as: a guess the list still names.
		expect(items.map((i) => i.path)).toEqual(["Cobalt.md", "Kitchin ideas.md", "Moonbridge.md"]);
		expect(items[1]).toMatchObject({ near: true, fixes: ["kitchen"] });
	});

	it("leaves a title that matches as typed first", async () => {
		expect(await run(["Recipe ideas.md"])).toEqual([
			"Recipe ideas.md",
			"Cobalt kitchen.md",
			"Amber Studio menu.md",
			"Moonbridge.md",
		]);
	});
});

describe("titles that only hold another form of a rare word", () => {
	const run = async (rare: boolean): Promise<string[]> => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		for (const p of ["Trip to Lyon.md", "Trip budget.md", "Day trip ideas.md", "Gear/Lens guide.md"])
			files.set(p, new TFile(p));
		const hit = (path: string, score: number) => ({ path, score, matched: 1, edits: 0 });
		const client = {
			query: () =>
				Promise.resolve({
					seq: 1,
					terms: ["trips", "trip"],
					hits: [
						hit("Gear/Lens guide.md", 9),
						hit("Trip to Lyon.md", 5),
						hit("Trip budget.md", 4),
						hit("Day trip ideas.md", 3),
					],
					rare,
				}),
		};
		const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
		const data = normalizeData(null);
		data.indexedAt = 1;
		data.settings.excerpts = false;
		const s = new Search(app, notesSearched(app), client as unknown as JetClient, feeder, () => data);
		let last: Entry[] = [];
		s.list("trips", (e) => (last = e));
		for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
		return last.filter((e): e is Item => e.type === "item").map((e) => e.path);
	};

	it("shows the note that holds the exact word before names that hold only its other form", async () => {
		expect((await run(true))[0]).toBe("Gear/Lens guide.md");
	});

	it("keeps names first when the word is not rare", async () => {
		expect((await run(false))[0]).not.toBe("Gear/Lens guide.md");
	});
});
