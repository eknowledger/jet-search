/**
 * A file filter alone, nothing typed, with Files on: the window lists the files it keeps, and Explain says a
 * listed file is there because the filter keeps it, not that it was ranked by a word.
 */
import { describe, expect, it } from "vitest";
import { App } from "obsidian";
import { normalizeData } from "../src/data";
import { Explainer } from "../src/explain/explainer";
import type { Filter } from "../src/filters/filter";
import type { FilesApi, IndexState } from "../src/files/ui/api";
import { FilesSearch } from "../src/files/ui/session";
import { JetHost } from "../src/host";
import type { Entry } from "../src/modal/jet-modal";
import type { Search } from "../src/search";
import type { ExplainReply } from "../src/worker/protocol";
import type { ListFilesAsk } from "../src/files/worker/protocol";
import { indexOf, workerList } from "./files/list-fake";
import { notesSearched } from "./searched-notes";

const READY: IndexState = { phase: "ready", files: 3, done: 3, waiting: 0, bytes: 0, skipped: 0, updatedAt: 0 };

const STATS: Record<string, { mtime: number; ctime: number; size: number }> = {
	"Cobalt/Atlas.pdf": { mtime: 1000, ctime: 1, size: 1 },
	"Walnut/Hazel.pdf": { mtime: 3000, ctime: 1, size: 1 },
	"Walnut/Kiosk.docx": { mtime: 2000, ctime: 1, size: 1 },
};

const NO_WORD: ExplainReply = {
	kind: "words",
	words: [],
	excluded: [],
	list: { total: 0, withAll: 0, relaxed: false, question: false, limit: 50 },
	note: null,
};

const setup = () => {
	const app = new App();
	const asked: string[] = [];
	const explainer = new Explainer({
		app: app as never,
		client: { explain: async () => NO_WORD } as never,
		ensure: async () => {},
		progress: () => null,
		excluded: () => [],
	});
	const host = new JetHost(
		app as never,
		notesSearched(app as never),
		() => normalizeData(null),
		() => {},
		() => false,
		() => ({}) as Search,
		undefined,
		undefined,
		undefined,
		explainer,
	);
	const api = {
		on: () => true,
		warm: () => false,
		wake: () => {},
		state: () => READY,
		refresh: async () => READY,
		query: async (text: string) => (asked.push(`query ${text}`), { seq: 1, hits: [], terms: [], ms: 0 }),
		list: async (ask: ListFilesAsk) => (asked.push("list"), workerList(indexOf(STATS))(ask)),
		excerpts: async () => [],
		fileState: async () => ({ state: "indexed", size: 1 }),
		neverRules: () => [],
		onChange: null,
	} as unknown as FilesApi;
	host.filesApi = api;
	host.filesSearch = new FilesSearch({
		api,
		layout: () => "block",
		stat: (p) => STATS[p] ?? null,
		scopeFolders: () => null,
		timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as never) },
		now: () => 10_000,
		weekStart: () => 0,
	});
	return { host, asked };
};

const KIND_PDF: Filter = { kind: "kind", value: "pdf" };

const listed = async (host: JetHost, filters: readonly Filter[]): Promise<Entry[]> => {
	let last: Entry[] = [];
	host.list("", (e) => (last = e), undefined, filters);
	await new Promise((r) => setTimeout(r, 0));
	return last;
};

describe("a file filter alone in the window", () => {
	it("lists the files it keeps, the most recently changed first", async () => {
		const { host, asked } = setup();
		const out = await listed(host, [KIND_PDF]);
		expect(out.flatMap((e) => (e.type === "item" ? [e.path] : []))).toEqual([
			"Walnut/Hazel.pdf",
			"Cobalt/Atlas.pdf",
		]);
		expect(out.some((e) => e.type === "notice")).toBe(false);
		expect(asked).toEqual(["list"]);
	});

	it("Explain says a listed file is there because the filter keeps it, the last changed first", async () => {
		const { host } = setup();
		await listed(host, [KIND_PDF]);
		const r = await host.explain?.run({
			text: "",
			filters: [KIND_PDF],
			mode: "words",
			sort: "best",
			path: "Walnut/Hazel.pdf",
			name: "Hazel",
			shown: "Results",
		});
		expect(r?.note).toMatchObject({
			tone: "ok",
			head: "Listed: this filter keeps it.",
			detail: "No word typed: with no word to rank by, the ones edited last come first.",
		});
	});

	it("Explain's search says the files the filter keeps are listed, not the notes", async () => {
		const { host } = setup();
		await listed(host, [KIND_PDF]);
		const r = await host.explain?.run({
			text: "",
			filters: [KIND_PDF],
			mode: "words",
			sort: "best",
			path: null,
			name: "",
			shown: null,
		});
		expect(r?.search.head).toBe("No word typed: the files this filter keeps are listed.");
	});

	it("Explain names the order chosen for a file listed in it", async () => {
		const { host } = setup();
		await listed(host, [KIND_PDF]);
		const r = await host.explain?.run({
			text: "",
			filters: [KIND_PDF],
			mode: "words",
			sort: "title",
			path: "Walnut/Hazel.pdf",
			name: "Hazel",
			shown: "Results",
		});
		expect(r?.note?.detail).toBe("No word typed: listed in the order you chose, Title: A → Z.");
	});
});
