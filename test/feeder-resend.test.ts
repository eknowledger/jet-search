/**
 * The first build and the notes Obsidian reports as changed while it runs. On a vault Obsidian opens for the
 * first time, its metadata cache parses every note and reports each one as changed; a note the build reads
 * after that report is already current and is not sent again. A note that really changes after the build
 * read it (an edit, a rename, a delete, its metadata parsed late) is still brought up to date.
 *
 * Harness: the real Router behind a JetClient that counts what is sent, the real Feeder on the Obsidian mock.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { Feeder } from "../src/index/feeder";
import type { QueryReply, Request } from "../src/worker/protocol";
import { Router } from "../src/worker/router";
import { memoryStore } from "../src/worker/store";

const still = { set: () => 0, clear: () => {} };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Long enough for a change to be flushed after the build (it waits 500 ms while the build runs). */
const SETTLE_MS = 750;

const waitFor = async (ok: () => boolean, ms = 2000): Promise<void> => {
	const t0 = Date.now();
	while (!ok()) {
		if (Date.now() - t0 > ms) throw new Error("timed out waiting");
		await sleep(2);
	}
};

type Cache = Record<string, unknown>;

/** Notes `Note 0` … `Note n-1`; the higher the number, the newer (the build reads newest first, 100 a batch). */
const setup = (n: number) => {
	const app = new App();
	const files = app.vault.files;
	const texts = new Map<string, string>();
	const holds = new Map<string, { promise: Promise<void>; started: () => void }>();
	const add = (path: string, text: string, mtime: number): TFile => {
		const f = new TFile(path);
		f.stat = { mtime, ctime: mtime, size: text.length };
		files.set(path, f);
		texts.set(path, text);
		return f;
	};
	for (let i = 0; i < n; i++) add(`Note ${i}.md`, `plain words ${i}`, 1000 + i);
	(app.vault as unknown as { cachedRead: (f: TFile) => Promise<string> }).cachedRead = async (f) => {
		const h = holds.get(f.path);
		if (h) {
			holds.delete(f.path);
			h.started();
			await h.promise;
		}
		const text = texts.get(f.path);
		if (text === undefined) throw new Error(`ENOENT: ${f.path}`);
		return text;
	};
	const store = memoryStore();
	const router = new Router(() => store, still);
	/** Every note sent to the worker after its first build, by path. */
	const resent: string[] = [];
	let built = false;
	const client = {
		running: true,
		call: async (req: Request) => {
			if (built && req.op === "upsert") for (const note of req.notes) resent.push(note.path);
			const out = await router.handle(req);
			if (req.op === "batch" && req.last) built = true;
			return out;
		},
	};
	const feeder = new Feeder(
		app as never,
		client as never,
		"test vault",
		() => [],
		() => [],
	);
	const file = (path: string) => files.get(path) as TFile;
	return {
		app,
		feeder,
		router,
		resent,
		add,
		file,
		/** Obsidian's metadata cache for a note, as it is once parsed. */
		parse(path: string, cache: Cache = {}): void {
			app.metadataCache.caches.set(path, cache);
		},
		/** Obsidian parsed a note: its cache and the "changed" report Jet listens to. */
		changed(path: string, cache: Cache = {}): void {
			app.metadataCache.caches.set(path, cache);
			feeder.touch(file(path), "upsert");
		},
		edit(path: string, text: string, mtime: number): TFile {
			const f = file(path);
			f.stat = { mtime, ctime: f.stat.ctime, size: text.length };
			texts.set(path, text);
			return f;
		},
		remove(path: string): TFile {
			const f = file(path);
			files.delete(path);
			texts.delete(path);
			app.metadataCache.caches.delete(path);
			return f;
		},
		/** The mock's TFile path is fixed: a renamed note is a new TFile with the same text and stat. */
		rename(from: string, to: string): TFile {
			const old = file(from);
			const text = texts.get(from) ?? "";
			files.delete(from);
			texts.delete(from);
			const f = new TFile(to);
			f.stat = old.stat;
			files.set(to, f);
			texts.set(to, text);
			return f;
		},
		/** The next read of `path` waits for `release()`. */
		holdNext(path: string): { release: () => void; started: () => boolean } {
			let release!: () => void;
			const promise = new Promise<void>((r) => (release = r));
			let began = false;
			holds.set(path, { promise, started: () => (began = true) });
			return { release, started: () => began };
		},
		/** Obsidian's "metadata cache is clean" hook: the callbacks it holds, run by `clean()`. */
		cleanHook(): { clean: () => void; waiting: () => number } {
			const waiting: Array<() => void> = [];
			let clean = false;
			(app.metadataCache as unknown as { onCleanCache: (cb: () => void) => void }).onCleanCache = (cb) => {
				if (clean) cb();
				else waiting.push(cb);
			};
			return {
				clean: () => {
					clean = true;
					for (const cb of waiting.splice(0)) cb();
				},
				waiting: () => waiting.length,
			};
		},
	};
};

const ask = async (r: Router, text: string): Promise<string[]> =>
	((await r.handle({ op: "query", seq: 1, text, limit: 50, now: 0 })) as QueryReply).hits.map((h) => h.path).sort();

const feeders: Feeder[] = [];
afterEach(() => {
	for (const f of feeders.splice(0)) f.stop();
});

describe("Obsidian reports every note as changed while the first build runs", () => {
	it("sends no note again when none changed (reported before the build read it)", async () => {
		const v = setup(250);
		feeders.push(v.feeder);
		const ready = v.feeder.ensure();
		// Obsidian parses the vault while Jet lists it: every note reported before its batch is read.
		for (let i = 0; i < 250; i++) v.changed(`Note ${i}.md`);
		await ready;
		await sleep(SETTLE_MS);
		expect(v.resent).toEqual([]);
		expect(await ask(v.router, "plain ")).toHaveLength(50);
	});

	it("waits for Obsidian to finish reading the metadata, so a note's properties go in with its first read", async () => {
		const v = setup(3);
		feeders.push(v.feeder);
		const hook = v.cleanHook();
		const ready = v.feeder.ensure();
		await waitFor(() => hook.waiting() > 0);
		expect(await ask(v.router, "plain ")).toEqual([]); // nothing read yet
		v.changed("Note 0.md", { frontmatter: { aliases: ["Moonbridge"] } });
		v.changed("Note 1.md", { tags: [{ tag: "#cobalt" }] });
		v.changed("Note 2.md");
		hook.clean();
		await ready;
		await sleep(SETTLE_MS);
		expect(v.resent).toEqual([]);
		expect({ alias: await ask(v.router, "moonbridge "), tag: await ask(v.router, "cobalt ") }).toEqual({
			alias: ["Note 0.md"],
			tag: ["Note 1.md"],
		});
	});

	it("does not wait when Obsidian's metadata is already read", async () => {
		const v = setup(2);
		feeders.push(v.feeder);
		v.cleanHook().clean();
		await v.feeder.ensure();
		expect(await ask(v.router, "plain ")).toHaveLength(2);
	});
});

describe("a note that changes after the build read it", () => {
	it("metadata parsed late (the note was read before Obsidian parsed it) is still indexed", async () => {
		const v = setup(2);
		feeders.push(v.feeder);
		await v.feeder.ensure();
		v.changed("Note 1.md", { frontmatter: { aliases: ["Hazel"] }, tags: [{ tag: "#amber" }] });
		await sleep(SETTLE_MS);
		expect(v.resent).toEqual(["Note 1.md"]);
		expect({ alias: await ask(v.router, "hazel "), tag: await ask(v.router, "amber ") }).toEqual({
			alias: ["Note 1.md"],
			tag: ["Note 1.md"],
		});
	});

	it("an edit during the build: before the note's read it is read once, after it it is sent again", async () => {
		const v = setup(250);
		feeders.push(v.feeder);
		// The build reads Note 249 … 150, then 149 … 50, then 49 … 0: held in the second batch.
		const hold = v.holdNext("Note 50.md");
		const ready = v.feeder.ensure();
		await waitFor(hold.started);
		// Note 200 was read already; Note 10 is read in the third batch.
		v.edit("Note 200.md", "atlas moved", 5000);
		v.changed("Note 200.md");
		v.edit("Note 10.md", "cobalt moved", 5001);
		v.changed("Note 10.md");
		hold.release();
		await ready;
		await sleep(SETTLE_MS);
		expect(v.resent).toEqual(["Note 200.md"]);
		expect({ atlas: await ask(v.router, "atlas "), cobalt: await ask(v.router, "cobalt ") }).toEqual({
			atlas: ["Note 200.md"],
			cobalt: ["Note 10.md"],
		});
	});

	it("an edit right after the build is sent", async () => {
		const v = setup(3);
		feeders.push(v.feeder);
		await v.feeder.ensure();
		v.feeder.touch(v.edit("Note 2.md", "studio lamp", 9000), "upsert");
		await sleep(SETTLE_MS);
		expect(v.resent).toEqual(["Note 2.md"]);
		expect(await ask(v.router, "lamp ")).toEqual(["Note 2.md"]);
	});

	it("a property-only change (same body, new frontmatter) is sent, during the build and after it", async () => {
		const v = setup(250);
		feeders.push(v.feeder);
		const hold = v.holdNext("Note 50.md");
		const ready = v.feeder.ensure();
		await waitFor(hold.started);
		// Read before the change (Note 200) and after it (Note 5): both end with the new alias.
		for (const [path, alias, at] of [
			["Note 200.md", "Moonbridge", 7000],
			["Note 5.md", "Cobaltline", 7001],
		] as const) {
			v.edit(path, `---\naliases: [${alias}]\n---\nplain words`, at);
			v.feeder.touch(v.file(path), "upsert");
			v.changed(path, { frontmatter: { aliases: [alias] }, frontmatterPosition: { end: { offset: 28 } } });
		}
		hold.release();
		await ready;
		await sleep(SETTLE_MS);
		expect(v.resent).toEqual(["Note 200.md"]);
		expect({ a: await ask(v.router, "moonbridge "), b: await ask(v.router, "cobaltline ") }).toEqual({
			a: ["Note 200.md"],
			b: ["Note 5.md"],
		});
		// Right after the build too.
		v.edit("Note 7.md", "---\naliases: [Hazelnut]\n---\nplain words", 8000);
		v.changed("Note 7.md", {
			frontmatter: { aliases: ["Hazelnut"] },
			frontmatterPosition: { end: { offset: 28 } },
		});
		await sleep(SETTLE_MS);
		expect(await ask(v.router, "hazelnut ")).toEqual(["Note 7.md"]);
	});

	it("a rename during the build, before and after the note's read, leaves only the new path", async () => {
		const v = setup(250);
		feeders.push(v.feeder);
		const hold = v.holdNext("Note 50.md");
		const ready = v.feeder.ensure();
		await waitFor(hold.started);
		v.feeder.rename(v.rename("Note 230.md", "Amber Studio.md"), "Note 230.md"); // read already
		v.feeder.rename(v.rename("Note 20.md", "Moonbridge.md"), "Note 20.md"); // not read yet
		hold.release();
		await ready;
		await sleep(SETTLE_MS);
		expect({ amber: await ask(v.router, "amber "), moon: await ask(v.router, "moonbridge ") }).toEqual({
			amber: ["Amber Studio.md"],
			moon: ["Moonbridge.md"],
		});
		// Their text ("plain words 230") is found under the new path only.
		expect({ a: await ask(v.router, "230 "), b: await ask(v.router, "20 ") }).toEqual({
			a: ["Amber Studio.md"],
			b: ["Moonbridge.md"],
		});
	});

	it("a delete during the build, before and after the note's read, leaves the index", async () => {
		const v = setup(250);
		feeders.push(v.feeder);
		const hold = v.holdNext("Note 50.md");
		const ready = v.feeder.ensure();
		await waitFor(hold.started);
		v.feeder.touch(v.remove("Note 240.md"), "delete"); // read already
		v.feeder.touch(v.remove("Note 30.md"), "delete"); // not read yet
		hold.release();
		await ready;
		await sleep(SETTLE_MS);
		expect({ a: await ask(v.router, "240 "), b: await ask(v.router, "30 ") }).toEqual({ a: [], b: [] });
		expect(v.resent).toEqual([]);
	});

	it("a delete right after the build leaves the index", async () => {
		const v = setup(3);
		feeders.push(v.feeder);
		await v.feeder.ensure();
		v.feeder.touch(v.remove("Note 1.md"), "delete");
		await sleep(SETTLE_MS);
		expect(await ask(v.router, "1 ")).toEqual([]);
	});
});
