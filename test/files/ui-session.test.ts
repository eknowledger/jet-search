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

	it("the names finding nothing yet is not the notes' answer: the files wait for their rows, and come below them", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const s = session(fakeApi({ warm: true, answer: () => later(c, 3, reply(["x.pdf"])) }), c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => {
				// The names find nothing (the full text is on its way), then the full text finds a note.
				p([], "Searching…", true);
				c.set(() => p(NOTES), 20);
			},
		);
		// Not drawn at once: the first paint waits for the notes' rows as it waits for the files.
		expect(paints).toEqual([]);
		await c.to(10);
		// Drawn after the wait, the line searching: no file is drawn where the notes will come.
		expect(paints.length).toBeGreaterThan(0);
		expect(paints.every((e) => !e.some((x) => x.type === "item"))).toBe(true);
		expect(paints.at(-1)?.[0]).toMatchObject({ type: "files", line: { text: "searching…" } });
		await c.to(20);
		const last = paints.at(-1) ?? [];
		const first = last.find((x) => x.type === "item");
		expect(first).toMatchObject({ path: "A.md" });
		expect(last.some((x) => x.type === "item" && x.path === "x.pdf")).toBe(true);
		expect(last[0]).toMatchObject({ line: { n: "1 found", text: "below the notes" } });
	});

	it("the names finding nothing, the full text in within 6 ms: one paint, its rows first, never an empty list", async () => {
		const c = clock();
		const paints: Array<{ at: number; e: Entry[] }> = [];
		const s = session(fakeApi({ warm: true, answer: () => later(c, 20, reply(["x.pdf"])) }), c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push({ at: c.now(), e }),
			(p) => {
				p([], "Searching…", true);
				c.set(() => p(NOTES), 4);
			},
		);
		await c.to(4);
		expect(paints).toEqual([]);
		await c.to(JOIN_MS);
		expect(paints.map((p) => p.at)).toEqual([JOIN_MS]);
		expect(paints[0]?.e.find((x) => x.type === "item")).toMatchObject({ path: "A.md" });
		expect(paints[0]?.e.some((x) => x.type === "item" && x.path === "x.pdf")).toBe(false);
		await c.to(20);
		expect(paints.length).toBe(2);
		expect(paints[1]?.e.find((x) => x.type === "item")).toMatchObject({ path: "A.md" });
		expect(paints[1]?.e.some((x) => x.type === "item" && x.path === "x.pdf")).toBe(true);
	});

	it("the files in within the wait, the notes' rows after them: one paint as the rows come, the notes first", async () => {
		const c = clock();
		const paints: Array<{ at: number; e: Entry[] }> = [];
		const s = session(fakeApi({ warm: true, answer: () => later(c, 3, reply(["x.pdf"])) }), c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push({ at: c.now(), e }),
			(p) => {
				p([], "Searching…", true);
				c.set(() => p(NOTES), 4);
			},
		);
		await c.to(3);
		expect(paints).toEqual([]);
		await c.to(JOIN_MS);
		expect(paints.map((p) => p.at)).toEqual([4]);
		const items = (paints[0]?.e ?? []).filter((x) => x.type === "item").map((x) => x.path);
		expect(items).toEqual(["A.md", "x.pdf"]);
	});

	it("searching by meaning: its empty header is not the notes' answer either", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const s = session(fakeApi({ warm: false, answer: () => later(c, 3, reply(["x.pdf"])) }), c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => {
				p([{ type: "header", label: "By meaning", count: 0, mode: "meaning" }], "Searching by meaning…", true);
				c.set(() => p(NOTES), 20);
			},
		);
		await c.to(10);
		expect(paints.every((e) => !e.some((x) => x.type === "item"))).toBe(true);
		await c.to(20);
		expect((paints.at(-1) ?? []).find((x) => x.type === "item")).toMatchObject({ path: "A.md" });
	});

	it("Title only: no name found is the notes' whole answer, and the files come at once", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		// The file's name holds the word (page 0).
		const named = reply(["x.pdf"]);
		const hit = named.hits[0];
		if (hit) hit.units = [{ n: 0, score: 1 }];
		const s = session(fakeApi({ warm: false, answer: () => later(c, 3, named) }), c);
		s.run(
			"tax",
			[{ kind: "title" }],
			undefined,
			(e) => paints.push(e),
			(p) => p([]),
		);
		await c.to(3);
		expect(paints.at(-1)?.some((x) => x.type === "item" && x.path === "x.pdf")).toBe(true);
	});

	it("a notes search that says nothing matches lets the files in", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const s = session(fakeApi({ warm: false, answer: () => later(c, 3, reply(["x.pdf"])) }), c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => {
				p([], "Searching…", true);
				c.set(() => p([{ type: "notice", title: "No notes match" }]), 5);
			},
		);
		await c.to(5);
		expect(paints.at(-1)?.some((x) => x.type === "item" && x.path === "x.pdf")).toBe(true);
	});

	it("a notes search that could not run, its status saying so, lets the files in: it is its answer", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const s = session(fakeApi({ warm: false, answer: () => later(c, 3, reply(["x.pdf"])) }), c);
		s.run(
			"tax",
			[],
			undefined,
			(e) => paints.push(e),
			(p) => {
				p([], "Searching…", true);
				c.set(() => p([], "Full text unavailable (see console)"), 5);
			},
		);
		await c.to(4);
		expect(paints.every((e) => !e.some((x) => x.type === "item"))).toBe(true);
		await c.to(5);
		expect(paints.at(-1)?.some((x) => x.type === "item" && x.path === "x.pdf")).toBe(true);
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

describe("a refresh of the files while the notes are still searching", () => {
	/** The names find nothing and say more is coming; the full text finds A.md `ms` later. */
	const slowNotes =
		(c: ReturnType<typeof clock>, ms: number, calls: number[]) =>
		(p: (e: Entry[], st?: string, more?: boolean) => void) => {
			calls.push(c.now());
			p([], "Searching…", true);
			c.set(() => p(NOTES), ms);
		};
	const fileFirst = (paints: Entry[][]) =>
		paints.findIndex((e) => e.some((x) => x.type === "item" && x.path === "x.pdf"));
	const notesFirst = (paints: Entry[][]) =>
		paints.findIndex((e) => e.some((x) => x.type === "item" && x.path === "A.md"));

	it("keeps the files waiting for the notes: a refresh soon after does not count them as answered", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const calls: number[] = [];
		const s = session(fakeApi({ warm: false, answer: () => later(c, 3, reply(["x.pdf"])) }), c);
		s.run("tax", [], undefined, (e) => paints.push(e), slowNotes(c, 20, calls));
		await c.to(10);
		s.refresh();
		await c.to(60);
		expect(calls).toEqual([0, 10]);
		expect(notesFirst(paints)).toBeGreaterThanOrEqual(0);
		expect(fileFirst(paints)).toBeGreaterThanOrEqual(notesFirst(paints));
		const last = paints.at(-1) ?? [];
		expect(last.find((x) => x.type === "item")).toMatchObject({ path: "A.md" });
	});

	it("a refresh after a second, the notes still searching, searches them again, and their answer is drawn", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const calls: number[] = [];
		const s = session(fakeApi({ warm: false, answer: () => later(c, 3, reply(["x.pdf"])) }), c);
		s.run("tax", [], undefined, (e) => paints.push(e), slowNotes(c, 1500, calls));
		await c.to(1100);
		s.refresh();
		// The first search's answer (at 1500) paints an old run; the one searched again answers at 2600.
		await c.to(3000);
		expect(calls).toEqual([0, 1100]);
		expect(notesFirst(paints)).toBeGreaterThanOrEqual(0);
		expect(fileFirst(paints)).toBeGreaterThanOrEqual(notesFirst(paints));
		expect((paints.at(-1) ?? []).find((x) => x.type === "item")).toMatchObject({ path: "A.md" });
	});

	it("a refresh soon after the notes answered keeps them drawn while they are searched again", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const calls: number[] = [];
		// The first search answers at 20 ms; searched again by the refresh, the notes take 2 s.
		const notes = (p: (e: Entry[], st?: string, more?: boolean) => void) => {
			calls.push(c.now());
			p([], "Searching…", true);
			c.set(() => p(NOTES), calls.length === 1 ? 20 : 2000);
		};
		const s = session(fakeApi({ warm: false, answer: () => later(c, 3, reply(["x.pdf"])) }), c);
		s.run("tax", [], undefined, (e) => paints.push(e), notes);
		await c.to(100);
		const answered = paints.length;
		expect((paints.at(-1) ?? []).find((x) => x.type === "item")).toMatchObject({ path: "A.md" });
		s.refresh();
		await c.to(200);
		// A second refresh (held back to 1.5 s after the first) lands while the notes are searched again.
		s.refresh();
		await c.to(1700);
		expect(calls).toEqual([0, 100]);
		await c.to(3000);
		// From the notes' answer on, A.md is first in every paint: the files never come above it.
		for (const e of paints.slice(answered - 1))
			expect(e.find((x) => x.type === "item")).toMatchObject({ path: "A.md" });
		expect((paints.at(-1) ?? []).some((x) => x.type === "item" && x.path === "x.pdf")).toBe(true);
	});

	it("a refresh after the notes answered draws them again, the files under them, without searching them", async () => {
		const c = clock();
		const paints: Entry[][] = [];
		const calls: number[] = [];
		const s = session(fakeApi({ warm: false, answer: () => later(c, 3, reply(["x.pdf"])) }), c);
		s.run("tax", [], undefined, (e) => paints.push(e), slowNotes(c, 20, calls));
		await c.to(1100);
		s.refresh();
		await c.to(1200);
		expect(calls).toEqual([0]);
		const last = paints.at(-1) ?? [];
		expect(last.find((x) => x.type === "item")).toMatchObject({ path: "A.md" });
		expect(last.some((x) => x.type === "item" && x.path === "x.pdf")).toBe(true);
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
