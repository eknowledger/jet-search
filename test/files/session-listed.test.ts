/**
 * Filters alone, nothing typed, with Files on: the files they keep are listed, the most recently changed first
 * (or in the order chosen), as the notes they keep are. A word typed ranks by it, as before.
 */
import { describe, expect, it } from "vitest";
import type { Entry, Sort } from "../../src/modal/jet-modal";
import type { FilesApi, IndexState } from "../../src/files/ui/api";
import { FilesSearch, REFRESH_MS } from "../../src/files/ui/session";
import { FILTERED_LIST } from "../../src/filters/filter";
import type { DocListReply, DocQueryReply, ListFilesAsk } from "../../src/files/worker/protocol";
import type { Listable } from "../../src/files/worker/list";
import { indexOf, workerList } from "./list-fake";
import type { Filter } from "../../src/filters/filter";
import type { Where } from "../../src/scopes/where";
import { type RankLists, Ranks } from "../../src/pins/ranks";

const READY: IndexState = { phase: "ready", files: 6, done: 6, waiting: 0, bytes: 0, skipped: 0, updatedAt: 0 };

/** The vault's files and their stats: mtime by the number, ctime the other way round. */
const VAULT: Record<string, { mtime: number; ctime: number; size: number }> = {
	"Cobalt/Atlas.pdf": { mtime: 3000, ctime: 1, size: 1 },
	"Cobalt/Budget.csv": { mtime: 6000, ctime: 2, size: 1 },
	"Walnut/Hazel.pdf": { mtime: 5000, ctime: 3, size: 1 },
	"Walnut/Kiosk.docx": { mtime: 4000, ctime: 4, size: 1 },
	"Archive/Nebula.pdf": { mtime: 1000, ctime: 5, size: 1 },
	"Moonbridge.pdf": { mtime: 2000, ctime: 6, size: 1 },
};

const NONE: DocQueryReply = { seq: 1, hits: [], terms: [], ms: 0 };

const KIND_PDF: Filter = { kind: "kind", value: "pdf" };

const search = (
	o: {
		/** The index's files (the vault's by default). */
		index?: Listable[];
		/** The worker's answer, for a list held in flight. */
		list?: (ask: ListFilesAsk) => Promise<DocListReply>;
		vault?: typeof VAULT;
		state?: () => IndexState;
		ranks?: RankLists;
		ranksApply?: "every" | "best";
		folders?: string[][] | null;
		layout?: "block" | "list";
		notes?: Entry[];
	} = {},
) => {
	const asked: string[] = [];
	const asks: ListFilesAsk[] = [];
	const vault = o.vault ?? VAULT;
	const ranks = o.ranks ? Ranks.of(o.ranks) : null;
	const stats: string[] = [];
	let clock = 10_000;
	const api = {
		on: () => true,
		warm: () => false,
		wake: () => {},
		state: o.state ?? (() => READY),
		refresh: async () => READY,
		query: async (text: string) => (asked.push(`query ${text}`), NONE),
		list: async (ask: ListFilesAsk) => {
			asked.push("list");
			asks.push(ask);
			return o.list ? o.list(ask) : workerList(o.index ?? indexOf(vault), ranks)(ask);
		},
		excerpts: async () => (asked.push("excerpts"), []),
		onChange: null,
	} as unknown as FilesApi;
	const s = new FilesSearch({
		api,
		layout: () => o.layout ?? "block",
		stat: (p) => (stats.push(p), vault[p] ?? null),
		scopeFolders: (scope) => (scope ? (o.folders ?? null) : null),
		timers: { set: () => 0, clear: () => {} },
		now: () => clock,
		weekStart: () => 0,
		ranks: () => ranks,
		ranksApply: () => o.ranksApply ?? "every",
		notesRanks: () => ranks,
	});
	let last: Entry[] = [];
	let paints = 0;
	const run = async (
		text: string,
		filters: readonly Filter[],
		order: Sort = "best",
		scope?: Where,
	): Promise<Entry[]> => {
		s.run(
			text,
			filters,
			scope,
			(e) => {
				last = e;
				paints++;
			},
			(p) => p(o.notes ?? []),
			false,
			undefined,
			order,
		);
		await new Promise((r) => setTimeout(r, 0));
		return last;
	};
	const later = (ms: number): void => {
		clock += ms;
	};
	return { s, run, asked, asks, stats, later, last: () => last, paints: () => paints };
};

const rows = (entries: Entry[]): string[] => entries.flatMap((e) => (e.type === "item" && e.file ? [e.path] : []));

describe("a file filter alone", () => {
	it("lists the files it keeps, the most recently changed first, from the index's list, never a search", async () => {
		const { run, asked } = search();
		const out = await run("", [KIND_PDF]);
		expect(rows(out)).toEqual(["Walnut/Hazel.pdf", "Cobalt/Atlas.pdf", "Moonbridge.pdf", "Archive/Nebula.pdf"]);
		expect(out[0]).toMatchObject({ type: "header", label: "Results", count: 4 });
		expect(asked).toEqual(["list"]);
	});

	it("lists by extension, and every file for kind:files", async () => {
		const { run } = search();
		expect(rows(await run("", [{ kind: "ext", value: "csv" }]))).toEqual(["Cobalt/Budget.csv"]);
		expect(rows(await run("", [{ kind: "kind", value: "files" }]))).toHaveLength(6);
	});

	it("keeps to the other filters and the scope beside it", async () => {
		const { run } = search({ folders: [["Walnut"]] });
		expect(rows(await run("", [KIND_PDF, { kind: "path", prefix: "Cobalt" }]))).toEqual(["Cobalt/Atlas.pdf"]);
		expect(rows(await run("", [{ kind: "kind", value: "files" }], "best", { ids: ["walnut"] } as never))).toEqual([
			"Walnut/Hazel.pdf",
			"Walnut/Kiosk.docx",
		]);
	});

	it("a folder filter alone lists its files under its notes, the Files line counting them", async () => {
		const { run } = search();
		const out = await run("", [{ kind: "path", prefix: "Cobalt" }]);
		expect(out[0]).toMatchObject({ type: "files", line: { n: "2 found" } });
		expect(out.find((e) => e.type === "header" && e.label === "Files")).toMatchObject({ count: 2 });
		expect(rows(out)).toEqual(["Cobalt/Budget.csv", "Cobalt/Atlas.pdf"]);
	});

	it("in one list, puts its notes and files together by their last change", async () => {
		const note = (name: string, mtime: number): Entry => ({
			type: "item",
			path: `Cobalt/${name}.md`,
			title: name,
			titleRanges: [],
			crumb: "",
			meta: "",
			icon: "file-text",
			mtime,
		});
		const notes: Entry[] = [{ type: "header", label: "Results", count: 2 }, note("Plan", 7000), note("Old", 500)];
		const { run } = search({ layout: "list", notes });
		const out = await run("", [{ kind: "path", prefix: "Cobalt" }]);
		expect(out.flatMap((e) => (e.type === "item" ? [e.path] : []))).toEqual([
			"Cobalt/Plan.md",
			"Cobalt/Budget.csv",
			"Cobalt/Atlas.pdf",
			"Cobalt/Old.md",
		]);
	});

	it("in one list, stops where the notes cut short run out, so no file older than a note left out is listed", async () => {
		const note = (name: string, mtime: number): Entry => ({
			type: "item",
			path: `Cobalt/${name}.md`,
			title: name,
			titleRanges: [],
			crumb: "",
			meta: "",
			icon: "file-text",
			mtime,
		});
		// Seventy notes kept, two listed (the notes search lists its first ones).
		const notes: Entry[] = [{ type: "header", label: "Results", count: 70 }, note("Plan", 7000), note("Old", 4000)];
		const { run } = search({ layout: "list", notes });
		const out = await run("", [{ kind: "path", prefix: "Cobalt" }]);
		expect(out.flatMap((e) => (e.type === "item" ? [e.path] : []))).toEqual([
			"Cobalt/Plan.md",
			"Cobalt/Budget.csv",
			"Cobalt/Old.md",
		]);
		expect(out[0]).toMatchObject({ type: "files", line: { n: "2 found" } });
		// The header counts the seventy notes and the two files, as the notes' own header counted its notes.
		expect(out[1]).toMatchObject({ type: "header", label: "Results", count: 72 });
	});

	it("in one list, keeps every note drawn before the files came, when the files listed are cut short", async () => {
		const note = (name: string, mtime: number): Entry => ({
			type: "item",
			path: `Cobalt/${name}.md`,
			title: name,
			titleRanges: [],
			crumb: "",
			meta: "",
			icon: "file-text",
			mtime,
		});
		const notes: Entry[] = [{ type: "header", label: "Results", count: 2 }, note("Plan", 900), note("Old", 500)];
		// The worker answers late, and lists one file of the forty it keeps, newer than both notes.
		let answer: (r: DocListReply) => void = () => {};
		const held = new Promise<DocListReply>((r) => (answer = r));
		const { run, last } = search({ layout: "list", notes, list: () => held });
		const first = await run("", [{ kind: "path", prefix: "Cobalt" }]);
		expect(first.flatMap((e) => (e.type === "item" ? [e.path] : []))).toEqual(["Cobalt/Plan.md", "Cobalt/Old.md"]);
		answer({ files: [{ path: "Cobalt/Budget.csv", pages: 1 }], total: 40, ms: 0, listed: 0 });
		await new Promise((r) => setTimeout(r, 0));
		expect(last().flatMap((e) => (e.type === "item" ? [e.path] : []))).toEqual([
			"Cobalt/Budget.csv",
			"Cobalt/Plan.md",
			"Cobalt/Old.md",
		]);
	});

	it("in one list, keeps a pinned note first, above files changed since", async () => {
		const notes: Entry[] = [
			{ type: "header", label: "Results", count: 2 },
			{
				type: "item",
				path: "Cobalt/Plan.md",
				title: "Plan",
				titleRanges: [],
				crumb: "",
				meta: "",
				icon: "",
				mtime: 10,
			},
			{
				type: "item",
				path: "Cobalt/Log.md",
				title: "Log",
				titleRanges: [],
				crumb: "",
				meta: "",
				icon: "",
				mtime: 9000,
			},
		];
		const { run } = search({
			layout: "list",
			notes,
			ranks: { pinned: ["Cobalt/Plan.md"], notes: [], folders: [] },
		});
		const out = await run("", [{ kind: "path", prefix: "Cobalt" }]);
		expect(out.flatMap((e) => (e.type === "item" ? [e.path] : []))).toEqual([
			"Cobalt/Plan.md",
			"Cobalt/Log.md",
			"Cobalt/Budget.csv",
			"Cobalt/Atlas.pdf",
		]);
	});

	it("lists a file the vault no longer has nowhere", async () => {
		const { run } = search({ index: [...indexOf(VAULT), { path: "Gone.pdf", mtime: 9000, pages: 1 }] });
		expect(rows(await run("", [KIND_PDF]))).not.toContain("Gone.pdf");
	});

	it("sorts in the order chosen before the first rows are taken, as many rows as the notes listed", async () => {
		const many: typeof VAULT = Object.fromEntries(
			Array.from({ length: FILTERED_LIST + 10 }, (_, i) => [
				`Docs/f${i}.pdf`,
				{ mtime: 1000 + i, ctime: 9000 - i, size: 1 },
			]),
		);
		const { run } = search({ vault: many });
		const oldest = await run("", [KIND_PDF], "edited-old");
		expect(rows(oldest)).toHaveLength(FILTERED_LIST);
		expect(rows(oldest)[0]).toBe("Docs/f0.pdf");
		expect(oldest[0]).toMatchObject({ count: FILTERED_LIST + 10 });
		expect(rows(await run("", [KIND_PDF], "best"))[0]).toBe(`Docs/f${FILTERED_LIST + 9}.pdf`);
		expect(rows(await run("", [KIND_PDF], "created-new"))[0]).toBe("Docs/f0.pdf");
		expect(rows(await run("", [KIND_PDF], "title")).slice(0, 3)).toEqual([
			"Docs/f0.pdf",
			"Docs/f1.pdf",
			"Docs/f2.pdf",
		]);
	});

	it("sorts by title as the window does: numbers by value, case and accents aside", async () => {
		const names = ["Éclair 10.pdf", "eclair 9.pdf", "Banana.pdf", "apple.pdf"];
		const vault = Object.fromEntries(names.map((p) => [p, { mtime: 1, ctime: 1, size: 1 }]));
		const { run } = search({ vault });
		expect(rows(await run("", [KIND_PDF], "title"))).toEqual([
			"apple.pdf",
			"Banana.pdf",
			"eclair 9.pdf",
			"Éclair 10.pdf",
		]);
	});

	it("puts a pinned file first, as the notes listed by filters", async () => {
		const { run } = search({ ranks: { pinned: ["Archive/Nebula.pdf"], notes: [], folders: [] } });
		expect(rows(await run("", [KIND_PDF]))[0]).toBe("Archive/Nebula.pdf");
	});

	it("puts a lowered file last, after the files that rank normally", async () => {
		const { run } = search({ ranks: { pinned: [], notes: ["Walnut/Hazel.pdf"], folders: [] } });
		expect(rows(await run("", [KIND_PDF]))).toEqual([
			"Cobalt/Atlas.pdf",
			"Moonbridge.pdf",
			"Archive/Nebula.pdf",
			"Walnut/Hazel.pdf",
		]);
	});

	it("in Best match only, another order asks the worker for the plain list: a lowered file keeps its place", async () => {
		const { run, asks } = search({
			ranks: { pinned: [], notes: ["Walnut/Hazel.pdf"], folders: [] },
			ranksApply: "best",
		});
		expect(rows(await run("", [KIND_PDF], "edited-new"))[0]).toBe("Walnut/Hazel.pdf");
		expect(asks[0]).toMatchObject({ plain: true });
		await run("", [KIND_PDF]);
		expect(asks[1]).not.toHaveProperty("plain");
	});

	it("a lowered folder the list lies wholly inside ranks normally for it, as for a search", async () => {
		const { run, asks } = search({ ranks: { pinned: [], notes: [], folders: ["Walnut"] } });
		const out = rows(await run("", [KIND_PDF, { kind: "path", prefix: "Walnut" }]));
		expect(out).toEqual(["Walnut/Hazel.pdf"]);
		expect(asks[0]).toMatchObject({ normal: ["Walnut"] });
	});

	it("asks the worker for the first rows only, the filters sent as data, and looks up only those in the vault", async () => {
		const many: typeof VAULT = Object.fromEntries(
			Array.from({ length: 300 }, (_, i) => [`Docs/f${i}.pdf`, { mtime: 1000 + i, ctime: 1, size: 1 }]),
		);
		const { run, asks, stats } = search({ vault: many });
		const out = await run("", [KIND_PDF], "title");
		expect(asks).toHaveLength(1);
		expect(asks[0]).toMatchObject({ order: "title", limit: FILTERED_LIST, keep: { kinds: ["pdf"] } });
		expect(structuredClone(asks[0])).toEqual(asks[0]);
		expect(rows(out)).toHaveLength(FILTERED_LIST);
		expect(out[0]).toMatchObject({ type: "header", count: 300 });
		expect(stats.length).toBeLessThanOrEqual(FILTERED_LIST);
	});

	it("drops an answer a newer search overtook: its rows and what Explain says of them", async () => {
		let answer: (r: DocListReply) => void = () => {};
		let held: ListFilesAsk | null = null;
		const { s, run, last } = search({
			list: (ask) => {
				held ??= ask;
				return held === ask
					? new Promise<DocListReply>((r) => (answer = r))
					: Promise.resolve(workerList(indexOf(VAULT))(ask));
			},
		});
		await run("", [KIND_PDF]);
		const csv = await run("", [{ kind: "ext", value: "csv" }]);
		expect(rows(csv)).toEqual(["Cobalt/Budget.csv"]);
		answer(workerList(indexOf(VAULT))(held as unknown as ListFilesAsk));
		await new Promise((r) => setTimeout(r, 0));
		expect(rows(last())).toEqual(["Cobalt/Budget.csv"]);
		expect(s.factsOf("Walnut/Hazel.pdf")).toBeNull();
		expect(s.factsOf("Cobalt/Budget.csv")).toMatchObject({ listed: true });
	});

	it("follows a build: a refresh lists again, a file read since joins, and one that finds the same draws nothing", async () => {
		const index = indexOf(VAULT).filter((f) => f.path !== "Walnut/Hazel.pdf");
		const { s, run, asked, last, paints, later } = search({
			index,
			state: () => ({ ...READY, phase: "building", done: 5 }),
		});
		const before = await run("", [KIND_PDF]);
		expect(rows(before)).toEqual(["Cobalt/Atlas.pdf", "Moonbridge.pdf", "Archive/Nebula.pdf"]);
		index.push({ path: "Walnut/Hazel.pdf", mtime: 5000, ctime: 3, pages: 2 });
		s.refresh();
		await new Promise((r) => setTimeout(r, 0));
		expect(asked).toEqual(["list", "list"]);
		expect(rows(last())[0]).toBe("Walnut/Hazel.pdf");
		const drawn = paints();
		later(REFRESH_MS);
		s.refresh();
		await new Promise((r) => setTimeout(r, 0));
		expect(asked).toHaveLength(3);
		expect(paints()).toBe(drawn);
	});

	it("draws each file as its row, with no page and no reason, and asks for no line", async () => {
		const { run, asked } = search();
		const row = (await run("", [KIND_PDF])).find((e) => e.type === "item" && e.path === "Walnut/Hazel.pdf");
		expect(row).toMatchObject({ title: "Hazel", badge: "PDF", reasons: [], excerpt: null });
		expect(row?.type === "item" && row.file).toMatchObject({ page: 0, pages: 4, units: [] });
		expect(asked).not.toContain("excerpts");
	});

	it("tells Explain the file was listed by the filters, not ranked by a word", async () => {
		const { s, run } = search();
		await run("", [KIND_PDF]);
		expect(s.factsOf("Walnut/Hazel.pdf")).toMatchObject({ listed: true, rank: 1, of: 4, matched: 0 });
	});

	it("is searched by the word once one is typed, as before", async () => {
		const { s, run, asked } = search();
		await run("invoice", [KIND_PDF]);
		expect(asked).toEqual(["query invoice"]);
		expect(s.factsOf("Walnut/Hazel.pdf")).toBeNull();
	});
});
