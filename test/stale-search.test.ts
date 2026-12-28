/**
 * The box emptied after a search: nothing changing in the vault runs that search again, and nothing kept
 * from it is used. A search typed afterwards refreshes as before; closing leaves nothing live.
 */
import { describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import { FilterSets } from "../src/filters/sets";
import type { FilesApi, IndexState } from "../src/files/ui/api";
import { FilesSearch } from "../src/files/ui/session";
import type { DocQueryReply } from "../src/files/worker/protocol";
import { type HostScopes, JetHost } from "../src/host";
import { type Entry, JetModal } from "../src/modal/jet-modal";
import type { Scope } from "../src/scopes/model";
import { Search } from "../src/search";
import { edit } from "./box";
import { notesSearched } from "./searched-notes";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const scope = (id: string, name: string): Scope => ({
	id,
	name,
	aliases: [],
	kind: "Areas",
	rules: [{ kind: "folder", path: name }],
	combine: "any",
	mode: "suggest",
	source: "generated",
});

const READY: IndexState = { phase: "ready", files: 1, done: 1, waiting: 0, bytes: 0, skipped: 0, updatedAt: 0 };

const setup = () => {
	const app = new App();
	const members: Record<string, string[]> = { cobalt: ["Cobalt/Plan.md"], walnut: ["Walnut/Hazel.md"] };
	for (const p of Object.values(members).flat()) app.vault.files.set(p, new TFile(p));
	const data = normalizeData(null);
	/** The texts the notes' worker was asked. */
	const asked: string[] = [];
	const client = {
		running: true,
		query: async (text: string) => {
			asked.push(text);
			return null;
		},
	};
	const feeder = { ensure: async () => {}, progress: null, meaningProgress: null };
	const access: HostScopes = {
		all: () => [scope("cobalt", "Cobalt"), scope("walnut", "Walnut")],
		ensure: () => {},
		count: (id) => members[id]?.length ?? 0,
		membersOf: (id) => new Set(members[id] ?? []),
		ruleCount: () => 1,
		edit: () => {},
		ambiguity: () => null,
		measure: () => {},
	};
	const search = new Search(
		app as never,
		notesSearched(app as never),
		client as never,
		feeder as never,
		() => data,
		access,
	);
	const host = new JetHost(
		app as never,
		notesSearched(app as never),
		() => data,
		() => {},
		() => false,
		() => search,
		undefined,
		access,
		new FilterSets(app as never, notesSearched(app as never)),
	);
	/** What a painter was given, by name. */
	const painted = new Map<string, Entry[][]>();
	const paint = (name: string) => (e: Entry[]) => painted.set(name, [...(painted.get(name) ?? []), e]);
	const times = (name: string) => painted.get(name)?.length ?? 0;
	return { app, host, search, asked, paint, times };
};

/** The scope and filters the last search's rows are explained by. */
const kept = (s: Search) => (s as unknown as { why: unknown }).why;

describe("a note changing after the box is emptied", () => {
	it("does not run the last search again, and nothing of it is kept", async () => {
		const { host, search, asked, paint, times } = setup();
		host.list("cobalt", paint("search"), "cobalt");
		await wait(0);
		expect(asked).toEqual(["cobalt"]);
		const before = times("search");
		host.list("", paint("empty"));
		expect(times("empty")).toBe(1);
		search.refresh();
		await wait(0);
		expect(asked).toEqual(["cobalt"]);
		expect(times("search")).toBe(before);
		expect(kept(search)).toEqual({ filters: [] });
	});

	it("does not run it again while scopes joined by “and” share no note", async () => {
		const { host, search, asked, paint, times } = setup();
		host.list("cobalt", paint("search"));
		await wait(0);
		host.list("cobalt", paint("joined"), { all: ["cobalt", "walnut"] });
		expect(times("joined")).toBe(1);
		search.refresh();
		await wait(0);
		expect(asked).toEqual(["cobalt"]);
		expect(kept(search)).toEqual({ filters: [] });
	});

	it("does not run it again while the window holds only an unfinished filter", async () => {
		const { app, host, search, asked } = setup();
		const m = new JetModal(app as never, host);
		m.open();
		const type = (text: string) => {
			edit(m, text);
		};
		type("cobalt");
		await wait(0);
		type("tag:wal");
		await wait(0);
		const before = [...asked];
		search.refresh();
		await wait(0);
		expect(before).toContain("cobalt");
		expect(asked).toEqual(before);
		m.close();
	});

	it("a search typed afterwards refreshes as before", async () => {
		const { host, search, asked, paint, times } = setup();
		host.list("cobalt", paint("search"));
		host.list("", paint("empty"));
		host.list("hazel", paint("typed"));
		await wait(0);
		const before = times("typed");
		search.refresh();
		await wait(0);
		expect(asked.filter((t) => t === "hazel")).toEqual(["hazel", "hazel"]);
		expect(times("typed")).toBeGreaterThan(before);
	});

	it("closing the window leaves nothing live", async () => {
		const { host, search, asked, paint } = setup();
		host.list("cobalt", paint("search"));
		await wait(0);
		host.closed("cobalt", false);
		search.refresh();
		await wait(0);
		expect(asked).toEqual(["cobalt"]);
	});
});

describe("the files index moving on after the box is emptied", () => {
	const withFiles = () => {
		const s = setup();
		/** The texts the files' worker was asked. */
		const files: string[] = [];
		const reply: DocQueryReply = {
			seq: 1,
			hits: [
				{ path: "Cobalt/Atlas.pdf", kind: "pdf", score: 1, matched: 1, pages: 2, units: [{ n: 1, score: 1 }] },
			],
			terms: ["cobalt"],
			ms: 1,
		};
		s.app.vault.files.set("Cobalt/Atlas.pdf", new TFile("Cobalt/Atlas.pdf"));
		const api = {
			on: () => true,
			warm: () => true,
			wake: () => {},
			state: () => READY,
			refresh: async () => READY,
			query: async (text: string) => {
				files.push(text);
				return reply;
			},
			excerpts: async () => [],
			onChange: null,
		} as unknown as FilesApi;
		const fs = new FilesSearch({
			api,
			layout: () => "block",
			stat: () => ({ mtime: 0, ctime: 0, size: 1 }),
			scopeFolders: () => null,
			timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as never) },
			now: () => performance.now(),
			weekStart: () => 0,
		});
		s.host.filesSearch = fs;
		return { ...s, fs, files };
	};

	it("asks neither worker the last search again", async () => {
		const { host, search, fs, asked, files, paint } = withFiles();
		host.list("cobalt", paint("search"));
		await wait(20);
		expect(files).toEqual(["cobalt"]);
		expect(asked).toEqual(["cobalt"]);
		host.list("", paint("empty"));
		fs.refresh();
		search.refresh();
		await wait(20);
		expect(files).toEqual(["cobalt"]);
		expect(asked).toEqual(["cobalt"]);
	});

	it("a files search typed afterwards refreshes as before", async () => {
		const { host, fs, files, paint } = withFiles();
		host.list("cobalt", paint("search"));
		await wait(20);
		host.list("", paint("empty"));
		host.list("atlas", paint("typed"));
		await wait(20);
		fs.refresh();
		await wait(20);
		expect(files).toEqual(["cobalt", "atlas", "atlas"]);
	});

	it("keeps nothing of it for Explain", async () => {
		const { host, fs, paint } = withFiles();
		host.list("cobalt", paint("search"));
		await wait(20);
		expect(fs.factsOf("Cobalt/Atlas.pdf")).not.toBeNull();
		host.list("", paint("empty"));
		expect(fs.factsOf("Cobalt/Atlas.pdf")).toBeNull();
	});
});
