/**
 * Each paint of a search says whether more of it is to come: the names drawn while the full text is searched are
 * not its answer, the full text's list is, and so is a search that could not run. Title only searches the names
 * alone: they are its answer.
 */
import { describe, expect, it, vi } from "vitest";
import { App, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import type { RawNote } from "../src/engine/fields";
import { Cancelled, type Feeder } from "../src/index/feeder";
import type { Entry } from "../src/modal/jet-modal";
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

type Painted = { entries: Entry[]; status?: string; more?: boolean };

/** A vault of one note, "Plan.md", whose text holds "quartz"; its index a real worker router. */
const vault = async (
	opts: { opens?: boolean | "cancelled"; fails?: boolean; excerpts?: boolean; unreadable?: boolean } = {},
) => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	files.set("Plan.md", new TFile("Plan.md"));
	(app.vault as unknown as { cachedRead: (f: TFile) => Promise<string> }).cachedRead = async () => {
		// The note can no longer be read (deleted, or its disk gone) once it is listed.
		if (opts.unreadable) throw new Error("the note could not be read");
		return "the quartz countertop";
	};
	const router = new Router(() => memoryStore(), timers);
	await router.handle({ op: "open", vaultId: "v", stemming: ["en"] });
	const note: RawNote = {
		path: "Plan.md",
		mtime: 0,
		text: "the quartz countertop",
		bodyStart: 0,
		aliases: [],
		headings: [],
		tags: [],
		links: [],
		inLinks: 0,
	};
	await router.handle({ op: "batch", notes: [note], last: true });
	const client = {
		running: true,
		query: async (text: string, o: Record<string, unknown> = {}) => {
			if (opts.fails) throw new Error("the worker stopped");
			return (await router.handle({
				op: "query",
				seq: 1,
				text,
				limit: 50,
				now: 0,
				...o,
			} as Request)) as QueryReply;
		},
		nearest: async () => {
			if (opts.fails) throw new Error("the worker stopped");
			return { near: [{ path: "Plan.md", score: 0.9 }], ms: 0 };
		},
		call: async (req: Request) => router.handle(req),
	} as unknown as JetClient;
	const ensure =
		opts.opens === false
			? () => Promise.reject(new Error("no index"))
			: opts.opens === "cancelled"
				? () => Promise.reject(new Cancelled())
				: () => Promise.resolve();
	const feeder = { progress: null, ensure, ensureMeaning: () => Promise.resolve() } as unknown as Feeder;
	const data = normalizeData(null);
	data.indexedAt = 1;
	data.settings.excerpts = !!opts.excerpts;
	return new Search(app, notesSearched(app), client, feeder, () => data);
};

const settle = async (): Promise<void> => {
	for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

const record = (): { paints: Painted[]; paint: (e: Entry[], status?: string, more?: boolean) => void } => {
	const paints: Painted[] = [];
	return { paints, paint: (entries, status, more) => paints.push({ entries, status, more }) };
};

describe("a search's paints say whether more is to come", () => {
	it("the names finding nothing say more is coming; the full text's list is the answer", async () => {
		const s = await vault();
		const { paints, paint } = record();
		s.list("quartz", paint);
		expect(paints[0]).toMatchObject({ entries: [], status: "Searching…", more: true });
		await settle();
		const last = paints.at(-1);
		expect(last?.more).toBeFalsy();
		expect(last?.entries.some((e) => e.type === "item" && e.path === "Plan.md")).toBe(true);
	});

	it("Title only: the names are the answer, even when they find nothing", async () => {
		const s = await vault();
		const { paints, paint } = record();
		s.list("quartz", paint, undefined, [{ kind: "title" }]);
		await settle();
		expect(paints.length).toBeGreaterThan(0);
		expect(paints.every((p) => !p.more)).toBe(true);
	});

	it("an index that cannot open: the list that says so is the answer", async () => {
		const s = await vault({ opens: false });
		const { paints, paint } = record();
		s.list("quartz", paint);
		await settle();
		expect(paints.at(-1)).toMatchObject({ status: "Full text unavailable (see console)" });
		expect(paints.at(-1)?.more).toBeFalsy();
	});

	it("by meaning: its empty header says more is coming, and an index that cannot open ends it, said so", async () => {
		const s = await vault({ opens: false });
		const { paints, paint } = record();
		s.list("quartz", paint, undefined, [], { on: true, offered: false });
		expect(paints[0]?.more).toBe(true);
		await settle();
		expect(paints.at(-1)).toMatchObject({ status: "Search by meaning unavailable (see console)" });
		expect(paints.at(-1)?.more).toBeFalsy();
	});

	it("a full text search that fails ends the search, said so: the names are its answer", async () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const s = await vault({ fails: true });
		const { paints, paint } = record();
		s.list("quartz", paint);
		await settle();
		expect(paints.at(-1)).toMatchObject({ status: "Full text unavailable (see console)" });
		expect(paints.at(-1)?.more).toBeFalsy();
		error.mockRestore();
	});

	it("by meaning: a search that fails ends it, said so", async () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const s = await vault({ fails: true });
		const { paints, paint } = record();
		s.list("quartz", paint, undefined, [], { on: true, offered: false });
		await settle();
		expect(paints.at(-1)).toMatchObject({ status: "Search by meaning unavailable (see console)" });
		expect(paints.at(-1)?.more).toBeFalsy();
		error.mockRestore();
	});

	it("a failure after the answer is drawn leaves the answer: a note listed that can no longer be read", async () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const s = await vault({ excerpts: true, unreadable: true });
		const { paints, paint } = record();
		s.list("quartz", paint);
		await settle();
		error.mockRestore();
		expect(paints.at(-1)?.entries.some((e) => e.type === "item" && e.path === "Plan.md")).toBe(true);
		expect(paints.some((p) => p.status?.includes("unavailable"))).toBe(false);
	});

	it("by meaning: a failure after its rows are drawn leaves them", async () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const s = await vault({ excerpts: true, unreadable: true });
		const { paints, paint } = record();
		s.list("quartz", paint, undefined, [], { on: true, offered: false });
		await settle();
		error.mockRestore();
		expect(paints.at(-1)?.entries.some((e) => e.type === "item" && e.path === "Plan.md")).toBe(true);
		expect(paints.some((p) => p.status?.includes("unavailable"))).toBe(false);
	});

	it("an index cleared or rebuilt while the search waits for it: the names found are the answer", async () => {
		const s = await vault({ opens: "cancelled" });
		const { paints, paint } = record();
		s.list("quartz", paint);
		await settle();
		expect(paints[0]?.more).toBe(true);
		expect(paints.at(-1)?.more).toBeFalsy();
	});

	it("by meaning: an index cleared or rebuilt while it waits ends it too", async () => {
		const s = await vault({ opens: "cancelled" });
		const { paints, paint } = record();
		s.list("quartz", paint, undefined, [], { on: true, offered: false });
		await settle();
		expect(paints[0]?.more).toBe(true);
		expect(paints.at(-1)?.more).toBeFalsy();
	});
});
