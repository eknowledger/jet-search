import { describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import type { RawNote } from "../src/engine/fields";
import type { Filter } from "../src/filters/filter";
import type { Feeder } from "../src/index/feeder";
import type { Entry } from "../src/modal/jet-modal";
import { rankRows } from "../src/modal/ranked";
import { Ranks, type RankLists } from "../src/pins/ranks";
import { Search } from "../src/search";
import type { JetClient } from "../src/worker/jet-client";
import type { QueryReply, Request } from "../src/worker/protocol";
import { Router } from "../src/worker/router";
import { memoryStore } from "../src/worker/store";
import { notesSearched } from "./searched-notes";

const timers = {
	set: (fn: () => void, ms: number) => setTimeout(fn, ms),
	clear: (h: unknown) => clearTimeout(h as number),
};

const NOTES = [
	{ path: "Archive/Moving to Lisbon/Moving to Lisbon.md", text: "lisbon lisbon lisbon move", mtime: 5 },
	{ path: "Archive/Moving to Lisbon/First week in Lisbon.md", text: "lisbon lisbon week", mtime: 4 },
	{ path: "Projects/Race Lisbon.md", text: "lisbon race", mtime: 9 },
	{ path: "Resources/Earthquake.md", text: "the lisbon earthquake", mtime: 7 },
	{ path: "Templates/Meeting.md", text: "meeting agenda", mtime: 1 },
	{ path: "Meetings/Kickoff meeting.md", text: "meeting with the team", mtime: 2 },
	{ path: "Meetings/Weekly meeting.md", text: "meeting notes", mtime: 3 },
	{ path: "Meetings/Budget meeting.md", text: "the budget meeting", mtime: 3 },
];

const vault = async (lists: RankLists) => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	for (const n of NOTES) {
		const f = new TFile(n.path);
		f.stat.mtime = n.mtime;
		files.set(n.path, f);
	}
	const router = new Router(() => memoryStore(), timers);
	await router.handle({ op: "open", vaultId: "v", stemming: ["en"] });
	const raw = (n: (typeof NOTES)[number]): RawNote => ({
		path: n.path,
		mtime: n.mtime,
		text: n.text,
		bodyStart: 0,
		aliases: [],
		headings: [],
		tags: [],
		links: [],
		inLinks: 0,
	});
	await router.handle({ op: "batch", notes: NOTES.map(raw), last: true });
	await router.handle({ op: "ranks", lists });
	const asked: Array<Extract<Request, { op: "query" }>> = [];
	const client = {
		running: true,
		query: async (text: string, opts: Record<string, unknown> = {}) => {
			const req = { op: "query", seq: 1, text, limit: 50, now: 0, ...opts } as Extract<Request, { op: "query" }>;
			asked.push(req);
			return (await router.handle(req)) as QueryReply;
		},
		call: async (req: Request) => router.handle(req),
	} as unknown as JetClient;
	const feeder = { progress: null, ensure: () => Promise.resolve() } as unknown as Feeder;
	const data = normalizeData(null);
	data.indexedAt = 1;
	data.settings.excerpts = false;
	data.settings.ranks = lists;
	let ranks = Ranks.of(lists);
	const archive = new Set(NOTES.filter((n) => n.path.startsWith("Archive/")).map((n) => n.path));
	const s = new Search(
		app as never,
		notesSearched(app as never),
		client,
		feeder,
		() => data,
		undefined,
		{ notes: (f: Filter) => (f.kind === "path" && f.prefix === "Archive" ? archive : new Set<string>()) },
		() => ranks,
	);
	return { s, asked, data, set: (l: RankLists) => (ranks = Ranks.of(l)) };
};

const settle = async (): Promise<void> => {
	for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const paths = (e: Entry[]): string[] => e.filter((x) => x.type === "item").map((x) => (x as { path: string }).path);

describe("pins and lower ranks in a search", () => {
	it("ranks the names first by the same rule, so the rows do not jump when the text results come", async () => {
		const { s } = await vault({ pinned: ["Resources/Earthquake.md"], notes: [], folders: ["Archive"] });
		const paints: Entry[][] = [];
		s.list("lisbon", (e) => paints.push(e));
		const first = rankRows(paints[0] ?? [], () => s.rankView, true);
		await settle();
		const last = rankRows(paints.at(-1) ?? [], () => s.rankView, true);
		// The names: the race first, the Archive notes after it, from the first paint on.
		expect(paths(first)).toEqual([
			"Projects/Race Lisbon.md",
			"Archive/Moving to Lisbon/Moving to Lisbon.md",
			"Archive/Moving to Lisbon/First week in Lisbon.md",
		]);
		const names = paths(first);
		// The pinned note holds the word in its text only: first in that section.
		const text = last.slice(last.findIndex((e) => e.type === "header" && e.label === "In text"));
		expect(paths(text)[0]).toBe("Resources/Earthquake.md");
		expect(paths(last).filter((p) => names.includes(p))).toEqual(names);
	});

	it("ranks the notes of a lowered folder normally for a path filter wholly inside it", async () => {
		const { s, asked } = await vault({ pinned: [], notes: [], folders: ["Archive"] });
		let last: Entry[] = [];
		s.list("lisbon", (e) => (last = e), undefined, [{ kind: "path", prefix: "Archive" }]);
		await settle();
		expect(asked.at(-1)?.normal).toEqual(["Archive"]);
		expect(s.rankView).toBeNull();
		expect(rankRows(last, () => s.rankView, true).some((e) => e.type === "header" && e.lower)).toBe(false);
		s.list("lisbon", (e) => (last = e));
		await settle();
		expect(asked.at(-1)?.normal).toBeUndefined();
		expect(rankRows(last, () => s.rankView, true).some((e) => e.type === "header" && e.lower)).toBe(true);
	});

	it("puts real meeting notes before the Meeting template ranked lower", async () => {
		const { s } = await vault({ pinned: [], notes: [], folders: ["Templates"] });
		let last: Entry[] = [];
		s.list("meeting", (e) => (last = e));
		await settle();
		const got = rankRows(last, () => s.rankView, true);
		expect(paths(got).at(-1)).toBe("Templates/Meeting.md");
		expect(got.some((e) => e.type === "header" && e.label === "Ranked lower: Templates")).toBe(true);
	});

	it("lists the notes a filter keeps with nothing typed, the pinned first, before the first ones are taken", async () => {
		const { s } = await vault({
			pinned: ["Archive/Moving to Lisbon/First week in Lisbon.md"],
			notes: [],
			folders: [],
		});
		let last: Entry[] = [];
		s.list("", (e) => (last = e), undefined, [{ kind: "path", prefix: "Archive" }]);
		expect(paths(last)).toEqual([
			"Archive/Moving to Lisbon/First week in Lisbon.md",
			"Archive/Moving to Lisbon/Moving to Lisbon.md",
		]);
	});

	it("groups the rows by the lists as they are now, so a pin made after the search shows at once", async () => {
		const { s, set } = await vault({ pinned: [], notes: [], folders: [] });
		let last: Entry[] = [];
		s.list("lisbon", (e) => (last = e), undefined, [{ kind: "path", prefix: "Archive" }]);
		await settle();
		expect(s.rankView).toBeNull();
		set({ pinned: ["Archive/Moving to Lisbon/First week in Lisbon.md"], notes: [], folders: ["Archive"] });
		// The search lies inside Archive: the folder ranks normally for it, the pin applies.
		expect(s.rankView?.pinned("Archive/Moving to Lisbon/First week in Lisbon.md")).toBe(true);
		expect(s.rankView?.group("Archive/Moving to Lisbon/Moving to Lisbon.md")).toBe(1);
		expect(paths(rankRows(last, () => s.rankView, true))[0]).toBe(
			"Archive/Moving to Lisbon/First week in Lisbon.md",
		);
	});

	it("ranks plainly in Best match only when the window sorts otherwise, and by the groups in Best match", async () => {
		const { s, asked, data } = await vault({
			pinned: ["Resources/Earthquake.md"],
			notes: [],
			folders: ["Archive"],
		});
		data.settings.ranksApply = "best";
		s.list("lisbon", () => {}, undefined, [], undefined, "edited-new");
		await settle();
		expect(asked.at(-1)?.plain).toBe(true);
		s.list("lisbon", () => {}, undefined, [], undefined, "best");
		await settle();
		expect(asked.at(-1)?.plain).toBeUndefined();
		data.settings.ranksApply = "every";
		s.list("lisbon", () => {}, undefined, [], undefined, "edited-new");
		await settle();
		expect(asked.at(-1)?.plain).toBeUndefined();
	});
});
