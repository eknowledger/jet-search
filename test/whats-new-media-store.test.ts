import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";
import { MediaStore, mediaUrl, purgeMedia, type MediaHost } from "../src/whats-new/media-store";
import type { Media } from "../src/whats-new/notes";

const PINS: Media = { file: "pins.mp4", kind: "rec", w: 560, h: 362, bytes: 6 };
const SHOT: Media = { file: "ranked.webp", kind: "shot", w: 1120, h: 794, bytes: 4 };
const body = (n: number): ArrayBuffer => new Uint8Array(n).fill(7).buffer;

/** A host whose GETs answer from `files` (by address), or fail. */
const host = (files: Record<string, ArrayBuffer | Error> = {}, idb: IDBFactory | null = new IDBFactory()) => {
	const h = {
		get: vi.fn(async (url: string) => {
			const f = files[url];
			if (!f) throw new Error("offline");
			if (f instanceof Error) throw f;
			return f.slice(0);
		}),
		idb,
		dbName: "jet-search-whats-new-test",
		kept: vi.fn(),
	};
	return h satisfies MediaHost;
};
const done = async (s: MediaStore, version: string, m: Media): Promise<string> => {
	for (let i = 0; i < 100 && s.state(version, m) === "loading"; i++) await new Promise((r) => setTimeout(r, 5));
	return s.state(version, m);
};

describe("What's new: a release's media", () => {
	it("comes from that version's GitHub release, by its name", () => {
		expect(mediaUrl("0.9.0", "files-on.mp4")).toBe(
			"https://github.com/eknowledger/jet-search/releases/download/0.9.0/files-on.mp4",
		);
	});

	it("downloads every file asked for at once, and has each as a Blob of its kind once it lands", async () => {
		const h = host({ [mediaUrl("1.0.0", "pins.mp4")]: body(6), [mediaUrl("1.0.0", "ranked.webp")]: body(4) });
		const s = new MediaStore(h);
		expect(s.state("1.0.0", PINS)).toBe("none");
		s.fetch("1.0.0", [PINS, SHOT]);
		expect([s.state("1.0.0", PINS), s.state("1.0.0", SHOT)]).toEqual(["loading", "loading"]);
		expect(await done(s, "1.0.0", PINS)).toBe("loaded");
		expect(await done(s, "1.0.0", SHOT)).toBe("loaded");
		expect(s.blob("1.0.0", PINS)?.type).toBe("video/mp4");
		expect(s.blob("1.0.0", SHOT)?.type).toBe("image/webp");
		expect(s.blob("1.0.0", PINS)?.size).toBe(6);
		expect(h.get).toHaveBeenCalledTimes(2);
	});

	it("asks once for a file already loading or loaded", async () => {
		const h = host({ [mediaUrl("1.0.0", "pins.mp4")]: body(6) });
		const s = new MediaStore(h);
		s.fetch("1.0.0", [PINS]);
		s.fetch("1.0.0", [PINS]);
		await done(s, "1.0.0", PINS);
		s.fetch("1.0.0", [PINS]);
		expect(h.get).toHaveBeenCalledTimes(1);
	});

	it("keeps what it downloaded, so the next window downloads nothing", async () => {
		const idb = new IDBFactory();
		const first = host({ [mediaUrl("1.0.0", "pins.mp4")]: body(6) }, idb);
		const a = new MediaStore(first);
		a.fetch("1.0.0", [PINS]);
		await done(a, "1.0.0", PINS);
		expect(first.kept).toHaveBeenCalled();
		const again = host({}, idb);
		const b = new MediaStore(again);
		b.fetch("1.0.0", [PINS]);
		expect(await done(b, "1.0.0", PINS)).toBe("loaded");
		expect(again.get).not.toHaveBeenCalled();
		expect(b.blob("1.0.0", PINS)?.size).toBe(6);
	});

	it("keeps a file per release: the same name in another release is another file", async () => {
		const h = host({ [mediaUrl("1.0.0", "pins.mp4")]: body(6), [mediaUrl("2.0.0", "pins.mp4")]: body(6) });
		const s = new MediaStore(h);
		s.fetch("1.0.0", [PINS]);
		s.fetch("2.0.0", [PINS]);
		await done(s, "1.0.0", PINS);
		await done(s, "2.0.0", PINS);
		expect(h.get.mock.calls.map((c) => c[0])).toEqual([
			mediaUrl("1.0.0", "pins.mp4"),
			mediaUrl("2.0.0", "pins.mp4"),
		]);
	});

	it("fails a file that does not come, or comes at another size, keeps nothing of it, and tries again on Retry", async () => {
		const files: Record<string, ArrayBuffer | Error> = { [mediaUrl("1.0.0", "ranked.webp")]: body(9) };
		const h = host(files);
		const s = new MediaStore(h);
		s.fetch("1.0.0", [PINS, SHOT]);
		expect(await done(s, "1.0.0", PINS)).toBe("failed");
		expect(await done(s, "1.0.0", SHOT)).toBe("failed");
		expect(s.blob("1.0.0", SHOT)).toBeNull();
		expect(h.kept).not.toHaveBeenCalled();
		files[mediaUrl("1.0.0", "pins.mp4")] = body(6);
		s.retry("1.0.0", PINS);
		expect(s.state("1.0.0", PINS)).toBe("loading");
		expect(await done(s, "1.0.0", PINS)).toBe("loaded");
	});

	it("tells its listeners each time a file changes state, until they leave", async () => {
		const h = host({ [mediaUrl("1.0.0", "pins.mp4")]: body(6) });
		const s = new MediaStore(h);
		const seen: string[] = [];
		const off = s.onChange((v, m) => seen.push(`${v}/${m.file} ${s.state(v, m)}`));
		s.fetch("1.0.0", [PINS]);
		await done(s, "1.0.0", PINS);
		off();
		s.retry("1.0.0", PINS);
		expect(seen).toEqual(["1.0.0/pins.mp4 loading", "1.0.0/pins.mp4 loaded"]);
	});

	it("still shows a file it cannot keep, with no IndexedDB", async () => {
		const h = host({ [mediaUrl("1.0.0", "pins.mp4")]: body(6) }, null);
		const s = new MediaStore(h);
		s.fetch("1.0.0", [PINS]);
		expect(await done(s, "1.0.0", PINS)).toBe("loaded");
		expect(h.kept).not.toHaveBeenCalled();
	});

	it("removes everything kept", async () => {
		const idb = new IDBFactory();
		const a = new MediaStore(host({ [mediaUrl("1.0.0", "pins.mp4")]: body(6) }, idb));
		a.fetch("1.0.0", [PINS]);
		await done(a, "1.0.0", PINS);
		await purgeMedia(idb, "jet-search-whats-new-test");
		const again = host({}, idb);
		const b = new MediaStore(again);
		b.fetch("1.0.0", [PINS]);
		expect(await done(b, "1.0.0", PINS)).toBe("failed");
		expect(again.get).toHaveBeenCalledOnce();
	});
});
