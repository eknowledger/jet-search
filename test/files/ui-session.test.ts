import { describe, expect, it } from "vitest";
import type { Entry } from "../../src/modal/jet-modal";
import type { FilesApi, IndexState } from "../../src/files/ui/api";
import { FilesSearch, JOIN_MS, REFRESH_MS, wantsOf } from "../../src/files/ui/session";
import type { DocQueryReply } from "../../src/files/worker/protocol";
import { hasFilesCue } from "../../src/files/ui/layout";

/** A clock and timers the test moves by hand. */
const clock = () => {
	let now = 0;
	let id = 0;
	const due = new Map<number, { at: number; fn: () => void }>();
	return {
		set: (fn: () => void, ms: number) => {
			due.set(++id, { at: now + ms, fn });
			return id;
		},
		clear: (h: unknown) => void due.delete(h as number),
		async to(t: number) {
			for (;;) {
				const next = [...due.entries()].filter(([, x]) => x.at <= t).sort((a, b) => a[1].at - b[1].at)[0];
				if (!next) break;
				due.delete(next[0]);
				now = next[1].at;
				next[1].fn();
				await Promise.resolve();
			}
			now = t;
			await new Promise((r) => setTimeout(r, 0));
		},
		now: () => now,
	};
};

const READY: IndexState = { phase: "ready", files: 3, done: 3, waiting: 0, bytes: 0, skipped: 0, updatedAt: 0 };

const fakeApi = (o: { warm: boolean; answer: () => Promise<DocQueryReply | null>; state?: IndexState }): FilesApi =>
	({
		on: () => true,
		warm: () => o.warm,
		wake: () => {},
		state: () => o.state ?? READY,
		refresh: async () => o.state ?? READY,
		query: () => o.answer(),
		excerpts: async () => [],
		onChange: null,
	}) as unknown as FilesApi;

const reply = (paths: string[]): DocQueryReply => ({
	seq: 1,
	hits: paths.map((path) => ({ path, kind: "pdf", score: 1, matched: 1, pages: 4, units: [{ n: 2, score: 1 }] })),
	terms: ["tax"],
	ms: 1,
});

const NOTES: Entry[] = [
	{ type: "header", label: "Results", count: 1 },
	{ type: "item", path: "A.md", title: "A", titleRanges: [], crumb: "", meta: "", icon: "file-text" },
];

const session = (api: FilesApi, c: ReturnType<typeof clock>) =>
	new FilesSearch({
		api,
		layout: () => "block",
		stat: () => ({ mtime: 0, ctime: 0, size: 1 }),
		scopeFolders: () => null,
		timers: { set: c.set, clear: c.clear },
		now: c.now,
		weekStart: () => 0,
	});

const later = (c: ReturnType<typeof clock>, ms: number, v: DocQueryReply) =>
	new Promise<DocQueryReply>((resolve) => c.set(() => resolve(v), ms));

describe("the notes' first paint and the files", () => {
	it("a warm worker answering within 6 ms: one paint, the files in it", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const s = session(fakeApi({ warm: true, answer: () => later(c, 3, reply(["x.pdf"])) }), c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => p(NOTES),
		);
		expect(paints).toEqual([]);
		await c.to(3);
		expect(paints.length).toBe(1);
		expect(paints[0]?.[0]).toMatchObject({ type: "files", line: { n: "1 found" } });
		expect(paints[0]?.some((e) => e.type === "item" && e.path === "x.pdf")).toBe(true);
	});

	it("an answer later than 6 ms: the notes at 6 ms with the line searching, the files when they come", async () => {
		const c = clock();
		const paints: Array<{ at: number; e: Entry[] }> = [];
		const s = session(fakeApi({ warm: true, answer: () => later(c, 20, reply(["x.pdf"])) }), c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push({ at: c.now(), e }),
			(p) => p(NOTES),
		);
		await c.to(JOIN_MS);
		expect(paints.map((p) => p.at)).toEqual([JOIN_MS]);
		expect(paints[0]?.e[0]).toMatchObject({ type: "files", line: { text: "searching…" } });
		await c.to(20);
		expect(paints.length).toBe(2);
		expect(paints[1]?.e[0]).toMatchObject({ line: { n: "1 found", text: "below the notes" } });
		expect(paints.every((p) => hasFilesCue(p.e))).toBe(true);
	});

	it("a cold worker never holds the notes", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const s = session(fakeApi({ warm: false, answer: () => later(c, 40, reply(["x.pdf"])) }), c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => p(NOTES),
		);
		expect(paints.length).toBe(1);
		expect(paints[0]?.[0]).toMatchObject({ type: "files", line: { text: "searching…" } });
	});

	it("an older search's answer draws nothing", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		let n = 0;
		const s = session(
			fakeApi({
				warm: false,
				answer: () => later(c, ++n === 1 ? 30 : 10, reply([n === 1 ? "old.pdf" : "new.pdf"])),
			}),
			c,
		);
		s.run(
			"ta",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => p(NOTES),
		);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => p(NOTES),
		);
		await c.to(40);
		const files = paints.flatMap((e) => e.filter((x) => x.type === "item" && x.path.endsWith(".pdf")));
		expect(files.map((x) => (x as { path: string }).path)).toEqual(["new.pdf"]);
	});

	it("kind:note is a notes search: no line; kind:files is files only: one block", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const s = session(fakeApi({ warm: false, answer: () => later(c, 1, reply(["x.pdf", "y.docx"])) }), c);
		s.run(
			"tax",
			[{ kind: "kind", value: "note" }],
			undefined,
			(e) => paints.push(e),
			(p) => p(NOTES),
		);
		expect(paints[0]).toEqual(NOTES);
		paints.length = 0;
		s.run(
			"tax",
			[{ kind: "kind", value: "pdf" }],
			undefined,
			(e) => paints.push(e),
			() => {
				throw new Error("no notes search");
			},
		);
		await c.to(5);
		const last = paints.at(-1) ?? [];
		expect(last[0]).toMatchObject({ type: "header", label: "Results", count: 1 });
		expect(last.filter((e) => e.type === "item").map((e) => (e as { path: string }).path)).toEqual(["x.pdf"]);
	});
});

describe("files found by meaning", () => {
	it("a meaning-only hit gets its badge, and Explain gets its mark and the answer's meaning", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const info = {
			used: true as const,
			model: "potion-base-8M",
			dims: 128,
			files: 2,
			waiting: 0,
			pages: 8,
			allPages: 8,
			blocks: 12,
			scanMs: 1,
			lastCloseness: 0.4,
			words: "deposit back",
		};
		const mark = (by: "meaning" | "words") => ({
			by,
			closeness: 0.6,
			page: 2,
			block: 0,
			ofBlocks: 1,
			meaningZ: 1,
			wordsZ: 0,
			fused: 1,
		});
		const answer: DocQueryReply = {
			seq: 1,
			hits: [
				{
					path: "h.pdf",
					kind: "pdf",
					score: 2,
					matched: 0,
					pages: 4,
					units: [{ n: 2, score: 0.6 }],
					meaning: mark("meaning"),
				},
				{
					path: "w.pdf",
					kind: "pdf",
					score: 1,
					matched: 1,
					pages: 4,
					units: [{ n: 1, score: 1 }],
					meaning: mark("words"),
				},
			],
			terms: [],
			ms: 1,
			meaning: info,
		};
		const s = session(fakeApi({ warm: true, answer: async () => answer }), c);
		s.run(
			"how do I get my deposit back",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => p(NOTES),
		);
		await c.to(10);
		const rows = (paints.at(-1) ?? []).filter((e) => e.type === "item" && e.path.endsWith(".pdf")) as Array<
			Extract<Entry, { type: "item" }>
		>;
		expect(rows.map((r) => [r.path, r.badge, r.meaning])).toEqual([
			["h.pdf", "by meaning", true],
			["w.pdf", "PDF", undefined],
		]);
		expect(s.factsOf("h.pdf")?.meaning?.by).toBe("meaning");
		expect(s.factsOf("h.pdf")?.info).toEqual(info);
	});
});

describe("what the filters say", () => {
	it("tags and properties are about notes; folders, dates and kinds narrow the files", () => {
		expect(wantsOf([{ kind: "tag", tag: "#a" }], null, 0).files).toBe(false);
		expect(wantsOf([], [[]], 0).files).toBe(false);
		const w = wantsOf(
			[
				{ kind: "path", prefix: "Finance" },
				{ kind: "ext", value: "pdf" },
			],
			[["Finance/2025"]],
			0,
		);
		expect(w.notes).toBe(false);
		expect(w.keep("Finance/2025/a.pdf", { mtime: 0, ctime: 0 })).toBe(true);
		expect(w.keep("Finance/2024/a.pdf", { mtime: 0, ctime: 0 })).toBe(false);
		expect(w.keep("Finance/2025/a.docx", { mtime: 0, ctime: 0 })).toBe(false);
		const e = wantsOf([{ kind: "edited", days: 7 }], null, 10 * 86_400_000);
		expect(e.keep("a.pdf", { mtime: 9 * 86_400_000, ctime: 0 })).toBe(true);
		expect(e.keep("a.pdf", { mtime: 1, ctime: 0 })).toBe(false);
	});

	it("keeps a file under any scope's folders, or under every scope's when the search is in all of them", () => {
		const folders = [["Home"], ["Home/Kitchen", "Cooking"]];
		const any = wantsOf([], folders, 0);
		expect(any.keep("Home/a.pdf", null)).toBe(true);
		expect(any.keep("Cooking/b.pdf", null)).toBe(true);
		const all = wantsOf([], folders, 0, true);
		expect(all.keep("Home/a.pdf", null)).toBe(false);
		expect(all.keep("Home/Kitchen/c.pdf", null)).toBe(true);
		// A scope with no folder holds no file: in all of them, none is kept.
		expect(wantsOf([], [["Home"], []], 0, true).files).toBe(false);
		expect(wantsOf([], [["Home"], []], 0).files).toBe(true);
	});
});

describe("either-or chips and the files", () => {
	it("a chip of filters keeps a file any of them keeps; a chip of note filters leaves files out", () => {
		const kinds = wantsOf(
			[
				{
					kind: "either",
					choices: [{ filter: { kind: "ext", value: "pdf" } }, { filter: { kind: "ext", value: "docx" } }],
				},
			],
			null,
			0,
		);
		expect(kinds.files).toBe(true);
		expect(kinds.keep("a.pdf", null)).toBe(true);
		expect(kinds.keep("a.docx", null)).toBe(true);
		expect(kinds.keep("a.xlsx", null)).toBe(false);
		const tags = wantsOf(
			[
				{
					kind: "either",
					choices: [{ filter: { kind: "tag", tag: "#a" } }, { filter: { kind: "tag", tag: "#b" } }],
				},
			],
			null,
			0,
		);
		expect(tags.files).toBe(false);
		// A word among the choices: files are searched by it.
		const mixed = wantsOf(
			[{ kind: "either", choices: [{ filter: { kind: "tag", tag: "#a" } }, { text: "budget" }] }],
			null,
			0,
		);
		expect(mixed.files).toBe(true);
		expect(mixed.keep("a.pdf", null)).toBe(true);
	});
});

describe("the window's words-only choice reaches the files", () => {
	it("a search the window shows by words only asks the files by words only, and so does its live refresh", async () => {
		const c = clock();
		const asked: Array<Record<string, unknown>> = [];
		const api = fakeApi({ warm: false, answer: async () => reply(["x.pdf"]) });
		api.query = async (_t, o) => {
			asked.push({ ...o });
			return reply(["x.pdf"]);
		};
		const s = session(api, c);
		s.run(
			"what did the lease say",
			[],
			undefined,
			() => {},
			(p) => p(NOTES),
			false,
			false,
		);
		await c.to(10);
		s.refresh();
		await c.to(20);
		s.run(
			"what did the lease say",
			[],
			undefined,
			() => {},
			(p) => p(NOTES),
		);
		await c.to(30);
		expect(asked.map((a) => a.meaning)).toEqual([false, false, undefined]);
	});
});

describe("the open search while a build runs", () => {
	const withLines = (answer: () => DocQueryReply) => {
		const api = fakeApi({ warm: false, answer: async () => answer() });
		let asked = 0;
		api.query = async () => {
			asked++;
			return answer();
		};
		api.excerpts = async (_t, items) =>
			items.map((i) => ({
				path: i.path,
				n: i.n,
				label: `page ${i.n}`,
				text: `the tax line of ${i.path}`,
				marks: [],
			}));
		return { api, asked: () => asked };
	};
	const lineOf = (e: Entry[], path: string): string | undefined => {
		const row = e.find((x) => x.type === "item" && x.path === path);
		return row?.type === "item" ? row.excerpt?.text : undefined;
	};

	it("a refresh that finds what is shown draws nothing and does not search the notes again", async () => {
		const c = clock();
		const { api } = withLines(() => reply(["x.pdf", "y.pdf"]));
		const paints: Entry[][] = [];
		let notesRuns = 0;
		const s = session(api, c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => {
				notesRuns++;
				p(NOTES);
			},
		);
		await c.to(50);
		const settled = paints.length;
		expect(lineOf(paints.at(-1)!, "x.pdf")).toBe("the tax line of x.pdf");
		for (let t = 2000; t <= 20000; t += 2000) {
			await c.to(t);
			s.refresh();
		}
		await c.to(22000);
		expect(paints.length).toBe(settled);
		expect(notesRuns).toBe(1);
	});

	it("a refresh that finds a new file draws once, and no row loses its line meanwhile", async () => {
		const c = clock();
		let paths = ["x.pdf"];
		const { api } = withLines(() => reply(paths));
		const paints: Entry[][] = [];
		const s = session(api, c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => p(NOTES),
		);
		await c.to(50);
		const before = paints.length;
		paths = ["x.pdf", "new.pdf"];
		s.refresh();
		await c.to(2000);
		const after = paints.slice(before);
		expect(after.length).toBeGreaterThanOrEqual(1);
		expect(after.length).toBeLessThanOrEqual(2);
		for (const e of after) expect(lineOf(e, "x.pdf")).toBe("the tax line of x.pdf");
		expect(lineOf(after.at(-1)!, "new.pdf")).toBe("the tax line of new.pdf");
	});

	it("asks again at most once in 1.5 s however often the index moves", async () => {
		const c = clock();
		const { api, asked } = withLines(() => reply(["x.pdf"]));
		const s = session(api, c);
		s.run(
			"tax",
			[],
			undefined,
			() => {},
			(p) => p(NOTES),
		);
		await c.to(10);
		const first = asked();
		for (let t = 20; t <= 3000; t += 20) {
			s.refresh();
			await c.to(t);
		}
		// 3 s of steady news: the first refresh at once, then one per REFRESH_MS.
		expect(asked() - first).toBeLessThanOrEqual(Math.ceil(3000 / REFRESH_MS) + 1);
		// The window closed: a refresh waiting draws nothing and asks nothing.
		s.refresh();
		s.idle();
		const n = asked();
		await c.to(10000);
		expect(asked()).toBe(n);
	});
});

describe("a date filter on the files", () => {
	it("places this week by the first day of the week it is given, as the notes do", async () => {
		// Sunday 13 Dec 2026; the file was edited on Thursday 10 Dec.
		const NOW = new Date(2026, 11, 13, 15).getTime();
		const edited = new Date(2026, 11, 10, 12).getTime();
		const shown = async (weekStart: number): Promise<boolean> => {
			const c = clock();
			const paints: Entry[][] = [];
			const s = new FilesSearch({
				api: fakeApi({ warm: true, answer: () => later(c, 3, reply(["x.pdf"])) }),
				layout: () => "block",
				stat: () => ({ mtime: edited, ctime: 0, size: 1 }),
				scopeFolders: () => null,
				timers: { set: c.set, clear: c.clear },
				now: () => NOW + c.now(),
				weekStart: () => weekStart,
			});
			s.run(
				"tax",
				[{ kind: "edited", when: "this-week" }],
				undefined,
				(e) => paints.push(e),
				(p) => p(NOTES),
			);
			await c.to(3);
			return paints.some((e) => e.some((x) => x.type === "item" && x.path === "x.pdf"));
		};
		expect(await shown(1)).toBe(true);
		expect(await shown(0)).toBe(false);
	});
});

describe("the words a file's line is marked with", () => {
	it("are the ones the search found, the either-or chips' words included, as on its drawn page", async () => {
		const c = clock();
		// "budget" typed, with a chip (report | summary): the reply's terms hold the chip's words.
		const answer = (): DocQueryReply => ({ ...reply(["x.pdf"]), terms: ["budget", "report", "summary"] });
		const api = fakeApi({ warm: false, answer: async () => answer() });
		const asked: Array<readonly string[] | undefined> = [];
		api.excerpts = async (_t, items, _w, terms) => {
			asked.push(terms);
			return items.map((i) => ({ path: i.path, n: i.n, label: `page ${i.n}`, text: "budget report", marks: [] }));
		};
		const paints: Entry[][] = [];
		session(api, c).run(
			"budget",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => p(NOTES),
		);
		await c.to(50);
		expect(asked).toEqual([["budget", "report", "summary"]]);
		const row = paints.at(-1)?.find((e) => e.type === "item" && e.path === "x.pdf");
		expect(row?.type === "item" ? row.hit?.terms : null).toEqual(["budget", "report", "summary"]);
	});
});
