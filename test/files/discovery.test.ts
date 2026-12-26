import { describe, expect, it } from "vitest";
import { DocFeeder, type DiscoveryHost, type FileLike, SETTLE_MS } from "../../src/files/discovery/feeder";
import { FILE_EXTENSIONS, IMAGE_EXTENSIONS, LEGACY_EXTENSIONS } from "../../src/files/readers/exts";
import { defaultRegistry } from "../../src/files/readers/registry";
import type { DocItem } from "../../src/files/worker/protocol";

/** A host with a clock and timers the test moves by hand. */
const setup = () => {
	let now = 0;
	const timers = new Map<number, { at: number; fn: () => void }>();
	let nextTimer = 1;
	const files = new Map<string, FileLike>();
	const sent: Array<[string, unknown]> = [];
	let listed = 0;
	const host: DiscoveryHost = {
		files: () => {
			listed++;
			return [...files.values()];
		},
		file: (p) => files.get(p) ?? null,
		url: (p) => `app://x/${p}`,
		excluded: (p) => p.startsWith("Archive/"),
		timers: {
			set: (fn, ms) => {
				const id = nextTimer++;
				timers.set(id, { at: now + ms, fn });
				return id;
			},
			clear: (h) => void timers.delete(h as number),
		},
		now: () => now,
		yieldNow: () => Promise.resolve(),
	};
	const record =
		(op: string) =>
		(...a: unknown[]): Promise<void> => {
			sent.push([op, a.length === 1 ? a[0] : a]);
			return Promise.resolve();
		};
	const feeder = new DocFeeder(host, {
		diff: record("diff"),
		changed: record("changed"),
		deleted: record("deleted"),
		renamed: record("renamed"),
	});
	const put = (path: string, size: number, mtime: number): void => {
		files.set(path, { path, extension: path.split(".").pop() ?? "", stat: { size, mtime } });
	};
	const advance = (ms: number): void => {
		const end = now + ms;
		for (;;) {
			const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
			if (!due) break;
			timers.delete(due[0]);
			now = Math.max(now, due[1].at);
			due[1].fn();
		}
		now = end;
	};
	return { feeder, host, files, sent, put, advance, listed: () => listed, timers };
};

const paths = (x: unknown): string[] => (x as DocItem[]).map((i) => i.path);

describe("files discovery", () => {
	it("sends a path 1.5 s after its last event, once, and nothing for kinds it does not read", () => {
		const t = setup();
		t.put("Docs/a.txt", 10, 1);
		t.feeder.touch("Docs/a.txt", "txt", "upsert");
		t.feeder.touch("Notes/n.md", "md", "upsert");
		t.feeder.touch("Pics/p.png", "png", "upsert");
		t.advance(1000);
		t.feeder.touch("Docs/a.txt", "txt", "upsert");
		t.advance(SETTLE_MS - 1);
		expect(t.sent).toEqual([]);
		t.advance(1);
		expect(t.sent).toEqual([["changed", [{ path: "Docs/a.txt", size: 10, mtime: 1, url: "app://x/Docs/a.txt" }]]]);
		t.advance(10_000);
		expect(t.sent).toHaveLength(1);
		expect(t.feeder.waiting).toBe(0);
	});

	it("waits again while the file's stat still moves (a file being written)", () => {
		const t = setup();
		t.put("Docs/big.csv", 10, 1);
		t.feeder.touch("Docs/big.csv", "csv", "upsert");
		t.advance(1000);
		t.put("Docs/big.csv", 500, 2);
		t.advance(SETTLE_MS);
		expect(t.sent).toEqual([]);
		t.advance(SETTLE_MS);
		expect(paths(t.sent[0]?.[1])).toEqual(["Docs/big.csv"]);
		expect((t.sent[0] as [string, DocItem[]])[1][0]?.size).toBe(500);
	});

	it("sends deletes, renames, a rename to a kind it does not read as a delete, and excluded paths as deletes", () => {
		const t = setup();
		t.feeder.touch("Docs/gone.txt", "txt", "delete");
		t.put("Docs/new name.json", 5, 3);
		t.feeder.rename("Docs/new name.json", "json", "Docs/old name.json");
		t.feeder.rename("Docs/pic.png", "png", "Docs/was.txt");
		t.put("Archive/x.txt", 1, 1);
		t.feeder.touch("Archive/x.txt", "txt", "upsert");
		t.advance(SETTLE_MS);
		expect(t.sent).toContainEqual([
			"renamed",
			[
				"Docs/old name.json",
				{ path: "Docs/new name.json", size: 5, mtime: 3, url: "app://x/Docs/new name.json" },
			],
		]);
		const deleted = t.sent.filter(([op]) => op === "deleted").flatMap(([, x]) => x as string[]);
		expect(deleted.sort()).toEqual(["Archive/x.txt", "Docs/gone.txt", "Docs/was.txt"]);
	});

	it("a new file renamed before it settled is sent once under its new name", () => {
		const t = setup();
		t.put("Docs/b.txt", 3, 1);
		t.feeder.touch("Docs/a.txt", "txt", "upsert");
		t.feeder.rename("Docs/b.txt", "txt", "Docs/a.txt");
		t.advance(SETTLE_MS);
		expect(t.sent.map(([op]) => op)).toEqual(["renamed"]);
	});

	it("catches up with the vault's files of enabled kinds in batches of 2,000, the last one marked done", async () => {
		const t = setup();
		for (let i = 0; i < 4500; i++) t.put(`Docs/f${i}.txt`, i, i);
		t.put("Notes/n.md", 1, 1);
		t.put("Archive/old.txt", 1, 1);
		await t.feeder.catchUp();
		expect(t.sent.map(([op, a]) => [op, ((a as unknown[])[0] as DocItem[]).length, (a as unknown[])[1]])).toEqual([
			["diff", 2000, false],
			["diff", 2000, false],
			["diff", 500, true],
		]);
		expect(t.listed()).toBe(1);
	});

	it("sends each file's creation time with its size and last change, so the index can list by it", async () => {
		const t = setup();
		t.files.set("Docs/a.txt", { path: "Docs/a.txt", extension: "txt", stat: { size: 3, mtime: 20, ctime: 10 } });
		await t.feeder.catchUp();
		t.feeder.touch("Docs/a.txt", "txt", "upsert");
		t.advance(SETTLE_MS);
		const item = { path: "Docs/a.txt", size: 3, mtime: 20, ctime: 10, url: "app://x/Docs/a.txt" };
		expect(t.sent).toEqual([
			["diff", [[item], true]],
			["changed", [item]],
		]);
	});

	it("gives the window a turn before it lists the vault, so a search waiting for the same open goes first", async () => {
		const t = setup();
		t.put("Docs/a.txt", 1, 1);
		const order: string[] = [];
		t.host.yieldNow = () => (order.push("turn"), Promise.resolve());
		const files = t.host.files;
		t.host.files = () => (order.push("list"), files());
		await t.feeder.catchUp();
		expect(order.slice(0, 2)).toEqual(["turn", "list"]);
	});

	it("follows the settings' extensions: the older formats only when they are on", async () => {
		const t = setup();
		t.put("Docs/a.doc", 1, 1);
		t.put("Docs/b.pdf", 1, 1);
		let legacy = false;
		t.host.wants = (e) => e === "pdf" || (legacy && e === "doc");
		await t.feeder.catchUp();
		legacy = true;
		await t.feeder.catchUp();
		const listed = t.sent.map(([, a]) => ((a as unknown[])[0] as DocItem[]).map((i) => i.path));
		expect(listed).toEqual([["Docs/b.pdf"], ["Docs/a.doc", "Docs/b.pdf"]]);
		t.feeder.touch("Docs/c.DOC", "DOC", "upsert");
		expect(t.feeder.waiting).toBe(1);
	});

	it("stops: nothing waits and nothing more is sent", () => {
		const t = setup();
		t.feeder.touch("Docs/a.txt", "txt", "upsert");
		t.feeder.stop();
		t.feeder.touch("Docs/b.txt", "txt", "upsert");
		t.advance(SETTLE_MS * 2);
		expect(t.sent).toEqual([]);
		expect(t.timers.size).toBe(0);
	});

	it("knows the same extensions as the reader registry, without loading a reader", () => {
		expect([...FILE_EXTENSIONS].sort()).toEqual(defaultRegistry().extensions.sort());
		expect([...FILE_EXTENSIONS, ...LEGACY_EXTENSIONS].sort()).toEqual(
			defaultRegistry({ legacy: true }).extensions.sort(),
		);
		expect([...FILE_EXTENSIONS, ...IMAGE_EXTENSIONS].sort()).toEqual(
			defaultRegistry({ images: true }).extensions.sort(),
		);
		expect(FILE_EXTENSIONS.has("md")).toBe(false);
		expect(["pdf", "docx", "epub", "fodt"].every((e) => FILE_EXTENSIONS.has(e))).toBe(true);
		expect(FILE_EXTENSIONS.has("doc")).toBe(false);
	});
});
