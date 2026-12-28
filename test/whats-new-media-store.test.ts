import "fake-indexeddb/auto";
import { createHash } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";
import { HttpError, TRIES } from "../src/retry";
import { ANSWER_MS, GITHUB_TRIES } from "../src/whats-new/media-store";
import { AT_ONCE, MediaStore, mediaUrl, mirrorUrl, purgeMedia, type MediaHost } from "../src/whats-new/media-store";
import type { Media } from "../src/whats-new/notes";

const body = (n: number): ArrayBuffer => new Uint8Array(n).fill(7).buffer;
/** The SHA-256 the manifest records for a body of `n` bytes from `body`. */
const sha = (n: number): string =>
	createHash("sha256")
		.update(new Uint8Array(body(n)))
		.digest("hex");
const PINS: Media = { file: "pins.mp4", kind: "rec", w: 560, h: 362, bytes: 6, sha256: sha(6) };
const SHOT: Media = { file: "ranked.webp", kind: "shot", w: 1120, h: 794, bytes: 4, sha256: sha(4) };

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
		ref: "1.0.0",
		dbName: "jet-search-whats-new-test",
		kept: vi.fn(),
		// The waits between tries end at once here; the wait for an answer never does, unless a test says so.
		wait: vi.fn((ms: number) => (ms === ANSWER_MS ? new Promise<void>(() => {}) : Promise.resolve())),
	};
	return h satisfies MediaHost;
};
const done = async (s: MediaStore, version: string, m: Media): Promise<string> => {
	for (let i = 0; i < 100 && s.state(version, m) === "loading"; i++) await new Promise((r) => setTimeout(r, 5));
	return s.state(version, m);
};

describe("What's new: a release's media", () => {
	it("comes from the repository as it is at the installed version's tag, by its name, never from a release", () => {
		expect(mediaUrl("0.10.0", "files-on.mp4")).toBe(
			"https://raw.githubusercontent.com/eknowledger/jet-search/0.10.0/docs/media/whats-new/files-on.mp4",
		);
	});

	it("asks for an earlier release's file at the installed version's tag, which holds every release's files", async () => {
		const h = { ...host({ [mediaUrl("2.0.0", "pins.mp4")]: body(6) }), ref: "2.0.0" };
		const s = new MediaStore(h);
		s.fetch("1.0.0", [PINS]);
		expect(await done(s, "1.0.0", PINS)).toBe("loaded");
		expect(h.get).toHaveBeenCalledWith(mediaUrl("2.0.0", "pins.mp4"));
	});

	it("downloads the files asked for, and has each as a Blob of its kind once it lands", async () => {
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

	it("keeps a file that lands after its window has closed", async () => {
		const idb = new IDBFactory();
		let land: () => void = () => {};
		const slow = {
			...host({}, idb),
			get: vi.fn(() => new Promise<ArrayBuffer>((r) => (land = () => r(body(6))))),
		};
		const a = new MediaStore(slow);
		a.fetch("1.0.0", [PINS]);
		await new Promise((r) => setTimeout(r, 20));
		a.close();
		land();
		expect(await done(a, "1.0.0", PINS)).toBe("loaded");
		expect(slow.kept).toHaveBeenCalled();
		const again = host({}, idb);
		const b = new MediaStore(again);
		b.fetch("1.0.0", [PINS]);
		expect(await done(b, "1.0.0", PINS)).toBe("loaded");
		expect(again.get).not.toHaveBeenCalled();
	});

	it("still shows a file it has no room to keep", async () => {
		const idb = new IDBFactory();
		const open = idb.open.bind(idb);
		// A database whose writes fail, as on a full disk.
		idb.open = ((name: string, v?: number) => {
			const r = open(name, v);
			r.addEventListener("success", () => {
				const db = r.result;
				const tx = db.transaction.bind(db);
				db.transaction = ((names: string | string[], mode?: IDBTransactionMode) => {
					if (mode === "readwrite") throw new DOMException("full", "QuotaExceededError");
					return tx(names, mode);
				}) as typeof db.transaction;
			});
			return r;
		}) as typeof idb.open;
		const h = host({ [mediaUrl("1.0.0", "pins.mp4")]: body(6) }, idb);
		const s = new MediaStore(h);
		s.fetch("1.0.0", [PINS]);
		expect(await done(s, "1.0.0", PINS)).toBe("loaded");
		expect(h.kept).not.toHaveBeenCalled();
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
		expect(again.get).toHaveBeenCalledWith(mediaUrl("1.0.0", "pins.mp4"));
	});

	describe("when the server is busy", () => {
		const n = (i: number): Media => ({ file: `f${i}.webp`, kind: "shot", w: 10, h: 10, bytes: 4, sha256: sha(4) });
		/** A host whose GETs wait until `answer(url)` lets them go, so what is asked at once can be counted. */
		const held = () => {
			const open = new Map<string, () => void>();
			const h = {
				...host(),
				get: vi.fn(
					(url: string) =>
						new Promise<ArrayBuffer>((r) => open.set(url, () => (open.delete(url), r(body(4))))),
				),
			};
			const asked = () => h.get.mock.calls.map(([u]) => u.split("/").pop());
			const answer = async (file: string) => {
				await vi.waitFor(() => expect(open.has(mediaUrl("1.0.0", file))).toBe(true));
				open.get(mediaUrl("1.0.0", file))?.();
			};
			return { h, asked, answer };
		};

		it("asks again for a file the server was too busy for, a little later each time, and keeps it once it comes", async () => {
			const url = mediaUrl("1.0.0", "pins.mp4");
			const h = host();
			h.get
				.mockRejectedValueOnce(new HttpError(url, null))
				.mockRejectedValueOnce(new HttpError(url, 503, 0))
				.mockResolvedValueOnce(body(6));
			const s = new MediaStore(h);
			s.fetch("1.0.0", [PINS]);
			expect(await done(s, "1.0.0", PINS)).toBe("loaded");
			expect(h.get).toHaveBeenCalledTimes(3);
			const [first, second] = h.wait.mock.calls.map(([ms]) => ms).filter((ms) => ms !== ANSWER_MS);
			expect(first).toBeGreaterThanOrEqual(500);
			expect(first).toBeLessThan(1500);
			expect(second).toBeGreaterThanOrEqual(1000);
			expect(second).toBeLessThan(3000);
			expect(h.kept).toHaveBeenCalled();
		});

		it(`asks GitHub ${GITHUB_TRIES} times, then the mirror at the same tag ${TRIES} times, before it shows it failed; Retry asks again`, async () => {
			const h = host();
			h.get.mockImplementation(async (url: string) => {
				throw new HttpError(url, 503);
			});
			const s = new MediaStore(h);
			const seen: string[] = [];
			s.onChange((v, m) => seen.push(s.state(v, m)));
			s.fetch("1.0.0", [PINS]);
			expect(await done(s, "1.0.0", PINS)).toBe("failed");
			expect(h.get.mock.calls.map(([u]) => u)).toEqual([
				...Array<string>(GITHUB_TRIES).fill(mediaUrl("1.0.0", "pins.mp4")),
				...Array<string>(TRIES).fill(mirrorUrl("1.0.0", "pins.mp4")),
			]);
			expect(seen).toEqual(["loading", "failed"]);
			h.get.mockResolvedValueOnce(body(6));
			s.retry("1.0.0", PINS);
			expect(await done(s, "1.0.0", PINS)).toBe("loaded");
		});

		it("does not ask again for a file that is not there: once on GitHub, once on the mirror", async () => {
			const h = host();
			h.get.mockImplementation(async (url: string) => {
				throw new HttpError(url, 404);
			});
			const s = new MediaStore(h);
			s.fetch("1.0.0", [PINS]);
			expect(await done(s, "1.0.0", PINS)).toBe("failed");
			expect(h.get.mock.calls.map(([u]) => u)).toEqual([
				mediaUrl("1.0.0", "pins.mp4"),
				mirrorUrl("1.0.0", "pins.mp4"),
			]);
			expect(h.wait.mock.calls.filter(([ms]) => ms !== ANSWER_MS)).toEqual([]);
		});

		it("gives up soon with no answer at all, as offline: twice on GitHub, twice on the mirror, one short wait each", async () => {
			const h = host();
			h.get.mockImplementation(async (url: string) => {
				throw new HttpError(url, null);
			});
			const s = new MediaStore(h);
			s.fetch("1.0.0", [PINS]);
			expect(await done(s, "1.0.0", PINS)).toBe("failed");
			expect(h.get).toHaveBeenCalledTimes(4);
			const waits = h.wait.mock.calls.map(([ms]) => ms).filter((ms) => ms !== ANSWER_MS);
			expect(waits).toHaveLength(2);
			for (const ms of waits) expect(ms).toBeLessThan(1500);
		});

		it("counts a request that has not answered in time as no answer, and lets its turn go", async () => {
			const late: Array<() => void> = [];
			const h = host({ [mirrorUrl("1.0.0", "pins.mp4")]: body(6) });
			const answers = h.get.getMockImplementation() as (u: string) => Promise<ArrayBuffer>;
			// GitHub never answers.
			h.get.mockImplementation((url: string) =>
				url.startsWith("https://raw.") ? new Promise<ArrayBuffer>(() => {}) : answers(url),
			);
			h.wait.mockImplementation((ms: number) =>
				ms === ANSWER_MS ? new Promise<void>((r) => late.push(r)) : Promise.resolve(),
			);
			const s = new MediaStore(h);
			s.fetch("1.0.0", [PINS]);
			await vi.waitFor(() => expect(late).toHaveLength(1));
			expect(s.state("1.0.0", PINS)).toBe("loading");
			// Time runs out on GitHub's first try, then on its second; the mirror answers.
			late[0]?.();
			await vi.waitFor(() => expect(late).toHaveLength(2));
			late[1]?.();
			expect(await done(s, "1.0.0", PINS)).toBe("loaded");
			expect(h.get.mock.calls.map(([u]) => u)).toEqual([
				mediaUrl("1.0.0", "pins.mp4"),
				mediaUrl("1.0.0", "pins.mp4"),
				mirrorUrl("1.0.0", "pins.mp4"),
			]);
		});

		it("fails again on Retry when the file still does not come, with Retry offered again", async () => {
			const h = host();
			const s = new MediaStore(h);
			s.fetch("1.0.0", [PINS]);
			expect(await done(s, "1.0.0", PINS)).toBe("failed");
			s.retry("1.0.0", PINS);
			expect(s.state("1.0.0", PINS)).toBe("loading");
			expect(await done(s, "1.0.0", PINS)).toBe("failed");
		});

		it("takes the file from the mirror when GitHub stays busy, checked the same way, and keeps it", async () => {
			const h = host({ [mirrorUrl("1.0.0", "pins.mp4")]: body(6) });
			const github = h.get.getMockImplementation();
			h.get.mockImplementation(async (url: string) => {
				if (url === mediaUrl("1.0.0", "pins.mp4")) throw new HttpError(url, 503);
				return (github as (u: string) => Promise<ArrayBuffer>)(url);
			});
			const s = new MediaStore(h);
			s.fetch("1.0.0", [PINS]);
			expect(await done(s, "1.0.0", PINS)).toBe("loaded");
			expect(h.get).toHaveBeenCalledTimes(GITHUB_TRIES + 1);
			expect(h.kept).toHaveBeenCalled();
		});

		it("takes the mirror's copy when GitHub's is not the file the manifest names, and fails one wrong on both", async () => {
			const wrong = new Uint8Array(6).fill(9).buffer;
			const h = host({ [mediaUrl("1.0.0", "pins.mp4")]: wrong, [mirrorUrl("1.0.0", "pins.mp4")]: body(6) });
			const s = new MediaStore(h);
			s.fetch("1.0.0", [PINS]);
			expect(await done(s, "1.0.0", PINS)).toBe("loaded");
			// A wrong body is not asked for again from the same place.
			expect(h.get.mock.calls.map(([u]) => u)).toEqual([
				mediaUrl("1.0.0", "pins.mp4"),
				mirrorUrl("1.0.0", "pins.mp4"),
			]);
			const both = host({ [mediaUrl("1.0.0", "pins.mp4")]: wrong, [mirrorUrl("1.0.0", "pins.mp4")]: wrong });
			const t = new MediaStore(both);
			t.fetch("1.0.0", [PINS]);
			expect(await done(t, "1.0.0", PINS)).toBe("failed");
			expect(t.blob("1.0.0", PINS)).toBeNull();
			expect(both.kept).not.toHaveBeenCalled();
		});

		it(`asks for ${AT_ONCE} files at a time, the next one when one has come, in the order asked`, async () => {
			const { h, asked, answer } = held();
			const s = new MediaStore(h);
			const six = [1, 2, 3, 4, 5, 6].map(n);
			s.fetch("1.0.0", six);
			await vi.waitFor(() => expect(asked()).toEqual(["f1.webp", "f2.webp", "f3.webp"]));
			await new Promise((r) => setTimeout(r, 20));
			expect(asked()).toHaveLength(AT_ONCE);
			expect(six.map((m) => s.state("1.0.0", m))).toEqual(Array(6).fill("loading"));
			await answer("f2.webp");
			await vi.waitFor(() => expect(asked()).toEqual(["f1.webp", "f2.webp", "f3.webp", "f4.webp"]));
			expect(await done(s, "1.0.0", six[1] as Media)).toBe("loaded");
		});

		it("lets the files of the page on screen go ahead of those still waiting", async () => {
			const { h, asked, answer } = held();
			const s = new MediaStore(h);
			const six = [1, 2, 3, 4, 5, 6].map(n);
			s.fetch("1.0.0", six);
			s.first("1.0.0", [n(6), n(5)]);
			await answer("f1.webp");
			await answer("f2.webp");
			await vi.waitFor(() => expect(asked()).toEqual(["f1.webp", "f2.webp", "f3.webp", "f6.webp", "f5.webp"]));
		});

		it("shows a file it kept without waiting for a turn", async () => {
			const idb = new IDBFactory();
			const first = new MediaStore(host({ [mediaUrl("1.0.0", "pins.mp4")]: body(6) }, idb));
			first.fetch("1.0.0", [PINS]);
			await done(first, "1.0.0", PINS);
			const { h, asked } = held();
			const s = new MediaStore({ ...h, idb });
			s.fetch("1.0.0", [1, 2, 3, 4].map(n));
			await vi.waitFor(() => expect(asked()).toHaveLength(AT_ONCE));
			s.fetch("1.0.0", [PINS]);
			expect(await done(s, "1.0.0", PINS)).toBe("loaded");
		});

		it("starts no file still waiting once its window closes, and asks no more for one waiting to be asked again", async () => {
			const { h, asked, answer } = held();
			const s = new MediaStore(h);
			s.fetch("1.0.0", [1, 2, 3, 4, 5].map(n));
			await vi.waitFor(() => expect(asked()).toHaveLength(AT_ONCE));
			s.close();
			await answer("f1.webp");
			await new Promise((r) => setTimeout(r, 20));
			expect(asked()).toHaveLength(AT_ONCE);
			// One that was on its way when the window closed is still kept.
			expect(await done(s, "1.0.0", n(1))).toBe("loaded");
			// One still waiting for its turn was never asked for: the next window asks for it.
			expect(s.state("1.0.0", n(4))).toBe("none");

			const url = mediaUrl("1.0.0", "pins.mp4");
			const busy = host();
			let closeNow = () => {};
			busy.get.mockRejectedValue(new HttpError(url, 503));
			busy.wait.mockImplementation(async () => closeNow());
			const t = new MediaStore(busy);
			closeNow = () => t.close();
			t.fetch("1.0.0", [PINS]);
			expect(await done(t, "1.0.0", PINS)).toBe("failed");
			expect(busy.get).toHaveBeenCalledOnce();
		});
	});
});
