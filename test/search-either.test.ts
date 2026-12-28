import { describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import type { RawNote } from "../src/engine/fields";
import type { Filter } from "../src/filters/filter";
import type { Feeder } from "../src/index/feeder";
import type { Entry } from "../src/modal/jet-modal";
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
const vault = async (notes: Array<{ path: string; text: string; tags?: string[]; mtime?: number }>) => {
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
	const every = new Set(notes.map((n) => n.path));
	const keeps = (f: Filter): Set<string> =>
		f.kind === "tag"
			? tagged(f.tag)
			: f.kind === "kind" || f.kind === "ext"
				? f.value === "note" || f.value === "md"
					? every
					: new Set<string>()
				: f.kind === "either"
					? new Set(
							f.choices.flatMap((c) =>
								"filter" in c
									? [...keeps(c.filter)]
									: "all" in c && !c.words
										? [...keeps(c.all[0] as Filter)].filter((p) =>
												c.all.every((x) => keeps(x).has(p)),
											)
										: [],
							),
						)
					: new Set<string>();
	const s = new Search(app, notesSearched(app), client, feeder, () => data, undefined, { notes: keeps });
	return { s, asked };
};

const settle = async (): Promise<void> => {
	for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const items = (e: Entry[] | undefined): string[] =>
	(e ?? []).filter((x): x is Item => x.type === "item").map((x) => x.path);

/** The list once every answer is in. */
const settled = async (s: Search, text: string, filters: Filter[]): Promise<Entry[]> => {
	let last: Entry[] = [];
	s.list(text, (e) => (last = e), undefined, filters);
	await settle();
	return last;
};

const either = (...choices: Array<string | Filter>): Filter => ({
	kind: "either",
	choices: choices.map((c) => (typeof c === "string" ? { text: c } : { filter: c })),
});
const HOME: Filter = { kind: "tag", tag: "#home" };
const GARDEN: Filter = { kind: "tag", tag: "#garden" };

describe("searching with either-or chips", () => {
	const notes = [
		{ path: "Kitchen invoice.md", text: "the kitchen invoice", mtime: 3 },
		{ path: "Kitchen receipt.md", text: "the kitchen receipt and its invoice", mtime: 2 },
		{ path: "Bathroom receipt.md", text: "the bathroom receipt", mtime: 1 },
		{ path: "Kitchen plan.md", text: "the kitchen plan", mtime: 4 },
	];

	it("finds kitchen notes with an invoice or a receipt; the others still need every word", async () => {
		const { s } = await vault(notes);
		const rows = items(await settled(s, "kitchen ", [either("invoice", "receipt")]));
		expect(rows.sort()).toEqual(["Kitchen invoice.md", "Kitchen receipt.md"]);
	});

	it("searches a chip alone, with nothing typed, the notes with more of the choices first", async () => {
		const { s } = await vault(notes);
		const rows = items(await settled(s, "", [either("invoice", "receipt")]));
		expect(rows[0]).toBe("Kitchen receipt.md");
		expect(rows.sort()).toEqual(["Bathroom receipt.md", "Kitchen invoice.md", "Kitchen receipt.md"]);
	});

	it("sends the chip's words and its filters' notes to the worker beside the text", async () => {
		const { s, asked } = await vault([
			{ path: "Boiler.md", text: "boiler budget", tags: ["#home"] },
			{ path: "Lamp.md", text: "a lamp", tags: ["#home"] },
			{ path: "Plan.md", text: "the budget" },
		]);
		const rows = items(await settled(s, "", [either(HOME, "budget")]));
		// The word first (with the tag too, then alone), then the notes only the tag keeps.
		expect(rows).toEqual(["Boiler.md", "Plan.md", "Lamp.md"]);
		expect(asked.at(-1)?.either).toEqual([[{ paths: ["Boiler.md", "Lamp.md"] }, { text: "budget" }]]);
		expect(asked.at(-1)?.allow).toBeUndefined();
	});

	it("a choice of filters with words needs them all: (#home budget) or a lamp", async () => {
		const { s, asked } = await vault([
			{ path: "Boiler.md", text: "boiler budget", tags: ["#home"] },
			{ path: "Plan.md", text: "the budget" },
			{ path: "Lamp.md", text: "a lamp" },
			{ path: "Rug.md", text: "a rug", tags: ["#home"] },
		]);
		const chip: Filter = { kind: "either", choices: [{ all: [HOME], words: "budget" }, { text: "lamp" }] };
		const rows = items(await settled(s, "", [chip]));
		expect(rows.sort()).toEqual(["Boiler.md", "Lamp.md"]);
		expect(asked.at(-1)?.either).toEqual([[{ text: "budget", paths: ["Boiler.md", "Rug.md"] }, { text: "lamp" }]]);
	});

	it("narrows to the notes of a chip of filters, as a filter does", async () => {
		const { s, asked } = await vault([
			{ path: "a.md", text: "budget lines", tags: ["#garden"] },
			{ path: "b.md", text: "budget lines", tags: ["#home"] },
			{ path: "c.md", text: "budget lines" },
		]);
		const rows = items(await settled(s, "budget ", [either(GARDEN, HOME)]));
		expect(rows.sort()).toEqual(["a.md", "b.md"]);
		expect(asked.at(-1)?.allow?.sort()).toEqual(["a.md", "b.md"]);
		// No text, no word in the chip: its notes are listed, newest first, as for filters.
		expect(items(await settled(s, "", [either(GARDEN, HOME)])).sort()).toEqual(["a.md", "b.md"]);
	});

	it("a chip of filters narrows only: no note without the words comes back when none has them all", async () => {
		const { s, asked } = await vault([
			{ path: "a.md", text: "lines", tags: ["#garden"] },
			{ path: "b.md", text: "lines", tags: ["#home"] },
			{ path: "c.md", text: "budget lines" },
		]);
		expect(items(await settled(s, "budget ", [either(GARDEN, HOME)]))).toEqual([]);
		expect(asked.at(-1)?.either).toBeUndefined();
	});

	it("keeps a note for a phrase choice only when its text holds the phrase", async () => {
		const { s } = await vault([
			{ path: "a.md", text: "floor tiles in the hall" },
			{ path: "b.md", text: "tiles on the floor" },
			{ path: "c.md", text: "the countertop" },
		]);
		const rows = items(await settled(s, "", [either('"floor tiles"', "countertop")]));
		expect(rows.sort()).toEqual(["a.md", "c.md"]);
	});

	it("lists names that match a choice in the first frame", async () => {
		const { s } = await vault(notes);
		let firstPaint: Entry[] = [];
		s.list("kitch", (e) => (firstPaint = firstPaint.length ? firstPaint : e), undefined, [
			either("invoice", "receipt"),
		]);
		expect(items(firstPaint).sort()).toEqual(["Kitchen invoice.md", "Kitchen receipt.md"]);
	});

	it("leaves out notes with a word typed with a minus", async () => {
		const { s } = await vault(notes);
		expect(items(await settled(s, "-kitchen", [either("invoice", "receipt")]))).toEqual(["Bathroom receipt.md"]);
	});
});

describe("handing a search with chips to Obsidian's Search", () => {
	it("writes an either-or chip with OR, and names one it cannot write", async () => {
		const { s } = await vault([{ path: "a.md", text: "garden" }]);
		let rows: Entry[] = [];
		s.list("line:(garden)", (e) => (rows = e), undefined, [either(HOME, "budget")]);
		expect(rows[0]).toMatchObject({ type: "core", query: "(tag:#home OR budget) line:(garden)" });
		s.list("line:(garden)", (e) => (rows = e), undefined, [either({ kind: "edited", days: 7 }, "budget")]);
		expect(rows[0]).toMatchObject({ type: "core", query: "line:(garden)" });
		expect((rows[0] as { detail: string }).detail).toContain("without edited past 7 days or budget");
	});

	it("offers it for an operator that is one of the choices, written with OR (#133)", async () => {
		const { s } = await vault([{ path: "a.md", text: "garden" }]);
		let rows: Entry[] = [];
		s.list("", (e) => (rows = e), undefined, [either("line:(a b)", HOME)]);
		expect(rows[0]).toMatchObject({ type: "core", query: "(line:(a b) OR tag:#home)" });
		s.list("", (e) => (rows = e), undefined, [either("garden", HOME)]);
		expect(rows[0]?.type).not.toBe("core");
	});
});

describe("several kind: or ext: filters keep what any of them keeps", () => {
	const notes = [
		{ path: "a.md", text: "alpha", mtime: 2 },
		{ path: "b.md", text: "beta", mtime: 1 },
	];

	it("kind:image kind:note lists the notes (and the files the pictures are), not nothing", async () => {
		const { s } = await vault(notes);
		const kinds: Filter[] = [
			{ kind: "kind", value: "image" },
			{ kind: "kind", value: "note" },
		];
		expect(items(await settled(s, "", kinds)).sort()).toEqual(["a.md", "b.md"]);
		expect(items(await settled(s, "", [{ kind: "kind", value: "image" }]))).toEqual([]);
	});

	it("ext:jpg ext:md lists the notes; a tag beside them still narrows", async () => {
		const { s } = await vault(notes.map((n) => ({ ...n, tags: n.path === "a.md" ? ["#home"] : [] })));
		const exts: Filter[] = [
			{ kind: "ext", value: "jpg" },
			{ kind: "ext", value: "md" },
		];
		expect(items(await settled(s, "", exts)).sort()).toEqual(["a.md", "b.md"]);
		expect(items(await settled(s, "", [...exts, HOME]))).toEqual(["a.md"]);
	});
});
