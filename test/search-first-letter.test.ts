import { describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import type { RawNote } from "../src/engine/fields";
import type { Filter } from "../src/filters/filter";
import type { Feeder } from "../src/index/feeder";
import type { Entry } from "../src/modal/jet-modal";
import { Ranks, type RankLists } from "../src/pins/ranks";
import { searchedOf } from "../src/modal/searched";
import { Search } from "../src/search";
import type { JetClient } from "../src/worker/jet-client";
import type { QueryReply, Request } from "../src/worker/protocol";
import { Router } from "../src/worker/router";
import { memoryStore } from "../src/worker/store";
import { notesSearched } from "./searched-notes";

type Item = Extract<Entry, { type: "item" }>;

const timers = {
	set: (fn: () => void, ms: number) => setTimeout(fn, ms),
	clear: (h: unknown) => clearTimeout(h as number),
};

/** A vault whose index is a real worker router (no Worker): what Search asks it, it answers. */
const vault = async (
	notes: Array<{ path: string; text: string; tags?: string[]; mtime?: number }>,
	lists: RankLists | null = null,
) => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	const texts = new Map<string, string>();
	for (const n of notes) {
		const f = new TFile(n.path);
		f.stat.mtime = n.mtime ?? 0;
		files.set(n.path, f);
		texts.set(n.path, n.text);
	}
	(app.vault as unknown as { cachedRead: (f: TFile) => Promise<string> }).cachedRead = async (f) =>
		texts.get(f.path) ?? "";
	const router = new Router(() => memoryStore(), timers);
	await router.handle({ op: "open", vaultId: "v", stemming: ["en"] });
	const raw = (n: (typeof notes)[number]): RawNote => ({
		path: n.path,
		mtime: n.mtime ?? 0,
		text: n.text,
		bodyStart: 0,
		aliases: [],
		headings: [],
		tags: n.tags ?? [],
		links: [],
		inLinks: 0,
	});
	await router.handle({ op: "batch", notes: notes.map(raw), last: true });
	if (lists) await router.handle({ op: "ranks", lists });
	const asked: Array<Extract<Request, { op: "query" }>> = [];
	const client = {
		running: true,
		query: async (text: string, opts: Record<string, unknown> = {}) => {
			const req = { op: "query", seq: 1, text, limit: 50, now: 0, ...opts } as Extract<Request, { op: "query" }>;
			asked.push(req);
			return (await router.handle(req)) as QueryReply;
		},
		call: async (req: Request) => router.handle(req),
		count: async (text: string) => router.handle({ op: "query", seq: 0, text, limit: 50, now: 0 }),
	} as unknown as JetClient;
	const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
	const data = normalizeData(null);
	data.indexedAt = 1;
	data.settings.excerpts = false;
	const tagged = (tag: string): Set<string> => new Set(notes.filter((n) => n.tags?.includes(tag)).map((n) => n.path));
	// As FilterSets has them: a chip of filters keeps what any of its filters keeps.
	const keeps = (f: Filter): Set<string> =>
		f.kind === "tag"
			? tagged(f.tag)
			: f.kind === "either"
				? new Set(f.choices.flatMap((c) => ("filter" in c ? [...keeps(c.filter)] : [])))
				: new Set<string>();
	if (lists) data.settings.ranks = lists;
	const ranks = lists ? Ranks.of(lists) : null;
	const s = new Search(
		app,
		notesSearched(app),
		client,
		feeder,
		() => data,
		undefined,
		{ notes: keeps },
		() => ranks,
	);
	return { s, asked };
};

const settle = async (): Promise<void> => {
	for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
/** The list once every answer is in. */
const settled = async (s: Search, text: string, filters: Filter[]): Promise<Entry[]> => {
	let last: Entry[] = [];
	s.list(text, (e) => (last = e), undefined, filters);
	await settle();
	return last;
};

type Header = Extract<Entry, { type: "header" }>;
const headers = (e: Entry[]): Header[] => e.filter((x): x is Header => x.type === "header");
/** The line the window draws for the list, the words searched for in **bold**; null when there is none. */
const line = (e: Entry[]): string | null => {
	const s = searchedOf(e);
	return s ? s.map((p) => (p.fix ? `**${p.text}**` : p.text)).join("") : null;
};
const sections = (e: Entry[]): Array<[string, string[]]> => {
	const out: Array<[string, string[]]> = [];
	for (const x of e)
		if (x.type === "header") out.push([x.label, []]);
		else if (x.type === "item") out.at(-1)?.[1].push(x.path);
	return out;
};

const NOTES = [
	{ path: "Projects/Kitchen Renovation.md", text: "# Kitchen Renovation\nA kitchen we can cook in." },
	{ path: "Resources/Sharpen a kitchen knife.md", text: "A whetstone and patience." },
	{ path: "Projects/Floor tiles.md", text: "The kitchen floor keeps its terracotta tiles." },
	{ path: "Projects/Budget.md", text: "Budget for the whole kitchen, tiles included." },
	{ path: "Bathroom.md", text: "New tiles for the bathroom wall." },
	{ path: "Pets/Adopting a kitten.md", text: "A grey tabby kitten comes home." },
	{ path: "Crafts/Knitting mittens.md", text: "Wool mittens, and a mitten pattern." },
	{ path: "Journal/Weekend in Witten.md", text: "A walk by the river." },
];

describe("a word searched with another first letter, in the list", () => {
	it("lists the corrected word's names and notes, and says what it searched for on the first header", async () => {
		const { s } = await vault(NOTES);
		const e = await settled(s, "bitchen", []);
		const [titles, text] = sections(e);
		expect(titles?.[0]).toBe("Titles");
		expect([...(titles?.[1] ?? [])].sort()).toEqual([
			"Projects/Kitchen Renovation.md",
			"Resources/Sharpen a kitchen knife.md",
		]);
		expect(text?.[0]).toBe("In text");
		expect([...(text?.[1] ?? [])].sort()).toEqual(["Projects/Budget.md", "Projects/Floor tiles.md"]);
		expect(line(e)).toBe("**kitchen**");
		expect(headers(e).filter((h) => h.corrected).length).toBe(1);
		expect(headers(e)[0]?.corrected).toBeDefined();
	});

	it("keeps the words found as typed as typed, and names several corrections with a count", async () => {
		const { s } = await vault(NOTES);
		expect(line(await settled(s, "bitchen tiles", []))).toBe("**kitchen** tiles");
		expect(line(await settled(s, "bitchen biles", []))).toBe("**kitchen tiles**");
		const e = await settled(s, "bitten", []);
		expect(line(e)).toMatch(/^\*\*\w+\*\*, \*\*\w+\*\* and 1 more$/u);
		expect(e.filter((x) => x.type === "item").length).toBe(3);
	});

	it("says nothing when the word finds something itself", async () => {
		const { s } = await vault(NOTES);
		const e = await settled(s, "kitchen", []);
		expect(line(e)).toBeNull();
		expect(sections(e)[0]?.[0]).toBe("Titles");
		expect(line(await settled(s, "bat", []))).toBeNull();
		expect(await settled(s, "zqxwv ", [])).not.toContainEqual(
			expect.objectContaining({ corrected: expect.anything() }),
		);
	});

	it("says nothing when every row that held the correction goes, as a guess beside a word found as typed", async () => {
		const { s } = await vault(NOTES);
		const e = await settled(s, "bitchen bathroom", []);
		expect(sections(e)).toEqual([["Results", ["Bathroom.md"]]]);
		expect(line(e)).toBeNull();
		const chip: Filter = { kind: "either", choices: [{ text: "bitchen" }, { text: "bathroom" }] } as Filter;
		const c = await settled(s, "tiles", [chip]);
		expect(c.filter((x) => x.type === "item").map((x) => (x as Item).path)).toEqual(["Bathroom.md"]);
		expect(line(c)).toBeNull();
	});

	it("names only the corrections the listed rows hold", async () => {
		const { s } = await vault(NOTES);
		const e = await settled(s, "bitten", []);
		const rows = e.filter((x): x is Item => x.type === "item");
		expect(rows.every((r) => (r.fixes?.length ?? 0) > 0)).toBe(true);
		expect(line(e)).toMatch(/and 1 more$/u);
		// Without the rows holding two of them, only the third is named.
		const one = e.filter((x) => x.type !== "item" || (x.fixes ?? []).includes("witten"));
		expect(line(one)).toBe("**witten**");
	});

	it("puts the line on the first section when no name matches", async () => {
		const { s } = await vault(NOTES);
		const e = await settled(s, "terracotta biles", []);
		expect(sections(e).map(([l]) => l)).toEqual(["Results"]);
		expect(line(e)).toBe("terracotta **tiles**");
	});

	it("corrects a chip's choice word too", async () => {
		const { s } = await vault(NOTES);
		const chip: Filter = { kind: "either", choices: [{ text: "bitchen" }, { text: "garage" }] } as Filter;
		const e = await settled(s, "tiles", [chip]);
		expect(
			e
				.filter((x) => x.type === "item")
				.map((x) => (x as Item).path)
				.sort(),
		).toEqual(["Projects/Budget.md", "Projects/Floor tiles.md"]);
		expect(line(e)).toBe("**kitchen** tiles");
	});

	it("lists a chip's corrected choice under the names too", async () => {
		const { s } = await vault(NOTES);
		const chip: Filter = { kind: "either", choices: [{ text: "bitchen" }, { text: "garage" }] } as Filter;
		const [titles] = sections(await settled(s, "renovation", [chip]));
		expect(titles).toEqual(["Titles", ["Projects/Kitchen Renovation.md"]]);
	});

	it("keeps a row with an ordinary typo of another word, and marks no corrected row as typed", async () => {
		const { s } = await vault([
			{ path: "Kitchen.md", text: "kitchen sink" },
			{ path: "T.md", text: "tiles" },
			{ path: "T2.md", text: "tiles" },
		]);
		const e = await settled(s, "bitchen tilse", []);
		const rows = e.filter((x): x is Item => x.type === "item");
		expect(rows.map((r) => r.path).sort()).toEqual(["Kitchen.md", "T.md", "T2.md"]);
		const k = await settled(s, "bitchen", []);
		const named = k.filter((x): x is Item => x.type === "item");
		expect(named.map((r) => r.path)).toEqual(["Kitchen.md"]);
		expect(named.every((r) => r.asTyped !== true && r.near === true)).toBe(true);
		expect(sections(k)[0]?.[0]).toBe("Titles");
	});

	it("ranks a name the correction matches best first, beside names the typed letters match", async () => {
		const { s } = await vault([
			{ path: "Projects/Kitchen Renovation/Kitchen Renovation.md", text: "A kitchen we can cook in." },
			{ path: "Projects/Kitchen Renovation/Renovation log.md", text: "What was done each week." },
			{ path: "Projects/Kitchen Renovation/Floor tiles.md", text: "Terracotta, kept." },
		]);
		const [titles] = sections(await settled(s, "itchen renovation", []));
		expect(titles?.[0]).toBe("Titles");
		expect(titles?.[1][0]).toBe("Projects/Kitchen Renovation/Kitchen Renovation.md");
	});

	it("ranks the corrected names and notes by the pins and lower ranks, as for the word typed right", async () => {
		const lists: RankLists = { pinned: ["Resources/Sharpen a kitchen knife.md"], notes: [], folders: ["Projects"] };
		const { s } = await vault(NOTES, lists);
		const typo = sections(await settled(s, "bitchen", []));
		const right = sections(await settled(s, "kitchen", []));
		expect(typo[0]?.[1][0]).toBe("Resources/Sharpen a kitchen knife.md");
		expect(typo.map(([, rows]) => rows)).toEqual(right.map(([, rows]) => rows));
	});
});
