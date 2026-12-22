import { describe, expect, it } from "vitest";
import type { Entry, Sort } from "../../src/modal/jet-modal";
import type { FilesApi, IndexState } from "../../src/files/ui/api";
import { FILE_ROWS, FilesSearch } from "../../src/files/ui/session";
import type { DocQueryReply } from "../../src/files/worker/protocol";
import { type RankLists, Ranks } from "../../src/pins/ranks";

const READY: IndexState = { phase: "ready", files: 25, done: 25, waiting: 0, bytes: 0, skipped: 0, updatedAt: 0 };

/** 25 files about a boiler, best match first: five in Archive, then Docs/d5 to Docs/d24. */
const HITS = [
	...Array.from({ length: 5 }, (_, i) => `Archive/a${i}.pdf`),
	...Array.from({ length: 20 }, (_, i) => `Docs/d${i + 5}.pdf`),
];
const reply = (): DocQueryReply => ({
	seq: 1,
	hits: HITS.map((path, i) => ({
		path,
		kind: "pdf",
		score: 100 - i,
		matched: 1,
		pages: 1,
		units: [{ n: 1, score: 1 }],
	})),
	terms: ["boiler"],
	ms: 1,
});

type Asked = { plain?: true; normal?: string[] };

const search = (lists: RankLists | null, apply: () => "every" | "best") => {
	const asked: Asked[] = [];
	const api = {
		on: () => true,
		warm: () => false,
		wake: () => {},
		state: () => READY,
		refresh: async () => READY,
		query: async (_text: string, opts: Asked) => {
			asked.push(opts);
			return reply();
		},
		excerpts: async () => [],
		onChange: null,
	} as unknown as FilesApi;
	const ranks = lists ? Ranks.of(lists) : null;
	const s = new FilesSearch({
		api,
		layout: () => "block",
		stat: () => ({ mtime: 0, ctime: 0, size: 1 }),
		scopeFolders: () => null,
		timers: { set: () => 0, clear: () => {} },
		now: () => 0,
		weekStart: () => 0,
		ranks: () => ranks,
		ranksApply: apply,
	});
	let last: Entry[] = [];
	const run = async (order: Sort): Promise<string[]> => {
		s.run(
			"boiler",
			[],
			undefined,
			(e) => (last = e),
			(p) => p([]),
			false,
			undefined,
			order,
		);
		await new Promise((r) => setTimeout(r, 0));
		return last.flatMap((e) => (e.type === "item" && e.path.endsWith(".pdf") ? [e.path] : []));
	};
	return { s, run, asked };
};

const LISTS: RankLists = { pinned: ["Docs/d24.pdf"], notes: [], folders: ["Archive"] };

describe("files with pins and lower ranks in Best match only", () => {
	it("keeps exactly the files the plain search keeps when sorted by date or name, and asks the worker plainly", async () => {
		const none = search(null, () => "best");
		const plain = await none.run("edited-new");
		expect(plain).toEqual(HITS.slice(0, FILE_ROWS));
		// Nothing pinned or lowered: asked as it always was.
		expect(none.asked.at(-1)).not.toHaveProperty("plain");
		for (const order of ["edited-new", "created-old", "title"] as const) {
			const { run, asked } = search(LISTS, () => "best");
			expect(await run(order)).toEqual(plain);
			expect(asked.at(-1)?.plain).toBe(true);
		}
	});

	it("still ranks by the groups in Best match, and in every order when they apply in every order", async () => {
		const best = search(LISTS, () => "best");
		const grouped = await best.run("best");
		expect(grouped[0]).toBe("Docs/d24.pdf");
		expect(grouped).not.toContain("Archive/a0.pdf");
		expect(best.asked.at(-1)?.plain).toBeUndefined();
		const every = search(LISTS, () => "every");
		expect(await every.run("edited-new")).toEqual(grouped);
		expect(every.asked.at(-1)?.plain).toBeUndefined();
	});

	it("follows a change of the setting at the next search, and a refresh keeps the order chosen", async () => {
		let apply: "every" | "best" = "every";
		const { s, run, asked } = search(LISTS, () => apply);
		await run("title");
		expect(asked.at(-1)?.plain).toBeUndefined();
		apply = "best";
		await run("title");
		expect(asked.at(-1)?.plain).toBe(true);
		s.refresh();
		await new Promise((r) => setTimeout(r, 0));
		expect(asked.length).toBe(3);
		expect(asked.at(-1)?.plain).toBe(true);
	});
});
