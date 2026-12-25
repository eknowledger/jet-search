/**
 * Filters alone, nothing typed, with Files on: the files they keep are listed, the most recently changed first
 * (or in the order chosen), as the notes they keep are. A word typed ranks by it, as before.
 */
import { describe, expect, it } from "vitest";
import type { Entry, Sort } from "../../src/modal/jet-modal";
import type { FilesApi, IndexState } from "../../src/files/ui/api";
import { FILE_ROWS, FilesSearch } from "../../src/files/ui/session";
import type { DocListReply, DocQueryReply } from "../../src/files/worker/protocol";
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

const LIST: DocListReply = { paths: Object.keys(VAULT), pages: Object.keys(VAULT).map(() => 4) };

const NONE: DocQueryReply = { seq: 1, hits: [], terms: [], ms: 0 };

const KIND_PDF: Filter = { kind: "kind", value: "pdf" };

const search = (
	o: {
		list?: DocListReply;
		vault?: typeof VAULT;
		ranks?: RankLists;
		folders?: string[][] | null;
		layout?: "block" | "list";
		notes?: Entry[];
	} = {},
) => {
	const asked: string[] = [];
	const vault = o.vault ?? VAULT;
	const api = {
		on: () => true,
		warm: () => false,
		wake: () => {},
		state: () => READY,
		refresh: async () => READY,
		query: async (text: string) => (asked.push(`query ${text}`), NONE),
		list: async () => (asked.push("list"), o.list ?? LIST),
		excerpts: async () => (asked.push("excerpts"), []),
		onChange: null,
	} as unknown as FilesApi;
	const ranks = o.ranks ? Ranks.of(o.ranks) : null;
	const s = new FilesSearch({
		api,
		layout: () => o.layout ?? "block",
		stat: (p) => vault[p] ?? null,
		scopeFolders: (scope) => (scope ? (o.folders ?? null) : null),
		timers: { set: () => 0, clear: () => {} },
		now: () => 10_000,
		weekStart: () => 0,
		ranks: () => ranks,
	});
	let last: Entry[] = [];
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
			(e) => (last = e),
			(p) => p(o.notes ?? []),
			false,
			undefined,
			order,
		);
		await new Promise((r) => setTimeout(r, 0));
		return last;
	};
	return { s, run, asked };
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

	it("lists a file the vault no longer has nowhere", async () => {
		const { run } = search({ list: { paths: [...LIST.paths, "Gone.pdf"], pages: [...LIST.pages, 1] } });
		expect(rows(await run("", [KIND_PDF]))).not.toContain("Gone.pdf");
	});

	it("sorts in the order chosen before the first rows are taken", async () => {
		const many: typeof VAULT = Object.fromEntries(
			Array.from({ length: FILE_ROWS + 10 }, (_, i) => [
				`Docs/f${i}.pdf`,
				{ mtime: 1000 + i, ctime: 9000 - i, size: 1 },
			]),
		);
		const list = { paths: Object.keys(many), pages: Object.keys(many).map(() => 1) };
		const { run } = search({ vault: many, list });
		const oldest = await run("", [KIND_PDF], "edited-old");
		expect(rows(oldest)).toHaveLength(FILE_ROWS);
		expect(rows(oldest)[0]).toBe("Docs/f0.pdf");
		expect(oldest[0]).toMatchObject({ count: FILE_ROWS + 10 });
		expect(rows(await run("", [KIND_PDF], "best"))[0]).toBe(`Docs/f${FILE_ROWS + 9}.pdf`);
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
		const { run } = search({ vault, list: { paths: names, pages: names.map(() => 1) } });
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
