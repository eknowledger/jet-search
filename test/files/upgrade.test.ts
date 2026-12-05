import { describe, expect, it } from "vitest";
import { buildDocSegment, DocSegment } from "../../src/files/engine/segment";
import { run } from "../../src/files/engine/steps";
import { segmentVersion, upgradable, upgradeSteps } from "../../src/files/engine/upgrade";
import { defaultRegistry } from "../../src/files/readers/registry";
import { DOC_INDEX_VERSION, DocRouter } from "../../src/files/worker/router";
import { memoryDocStore } from "../../src/files/worker/store";
import { corpus } from "./corpus";
import { asLayout2 } from "./layout2";
import { fixtureFiles, LAYOUT2_FIXTURE } from "./layout2-fixture";

const bytes = (b: ArrayBuffer): Uint8Array => new Uint8Array(b);

describe("files segments of the previous layout", () => {
	it("are rewritten to the bytes a build of the same files gives now, in steps or at once", () => {
		for (const seed of [3, 4]) {
			const { files } = corpus(seed, 60);
			const now = buildDocSegment(files);
			const old = asLayout2(now);
			expect([segmentVersion(old), segmentVersion(now)]).toEqual([2, 3]);
			expect(upgradable(old)).toBe(true);
			expect(bytes(run(upgradeSteps(old)))).toEqual(bytes(now));
			const g = upgradeSteps(old, 50);
			let steps = 0;
			let r = g.next();
			for (; !r.done; r = g.next()) steps++;
			expect(steps).toBeGreaterThan(10);
			expect(bytes(r.value)).toEqual(bytes(now));
		}
	});

	it("are read as the version before wrote them, which the tests' writer of that layout matches", () => {
		const fixture = Uint8Array.from(atob(LAYOUT2_FIXTURE), (c) => c.charCodeAt(0)).buffer;
		const now = buildDocSegment(fixtureFiles);
		expect(bytes(run(upgradeSteps(fixture)))).toEqual(bytes(now));
		expect(bytes(asLayout2(now))).toEqual(bytes(fixture));
	});

	it("are told apart from anything else", () => {
		const now = buildDocSegment(corpus(5, 5).files);
		expect(upgradable(now)).toBe(false);
		expect(upgradable(new ArrayBuffer(256))).toBe(false);
		expect(segmentVersion(new ArrayBuffer(8))).toBe(0);
		expect(() => run(upgradeSteps(now))).toThrow(/previous layout/);
		expect(() => new DocSegment(asLayout2(now))).toThrow(/another version/);
	});
});

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const vault = new Map<string, Uint8Array>([
	["Docs/walnut.txt", enc("The walnut orchard ledger for the kiosk, read by the kiosk keeper.")],
	["Docs/cobalt.md.txt", enc("Cobalt budget for Amber Studio, the second quarter.")],
	["Notes/moonbridge.csv", enc("name,city\nHazel,Atlas\nNebula,Moonbridge\n")],
	["Docs/东京.txt", enc("东京都的地图和京都的地图")],
]);
const items = () =>
	[...vault].map(([path, b], i) => ({ path, size: b.length, mtime: 1000 + i, url: `vault://${path}` }));

describe("a files index of the previous version", () => {
	const indexed = async () => {
		const store = memoryDocStore();
		const fetch = (url: string): Promise<Uint8Array> =>
			Promise.resolve((vault.get(url.slice("vault://".length)) as Uint8Array).slice());
		const r = new DocRouter({ store, registry: defaultRegistry(), fetch, yieldNow: () => Promise.resolve() });
		await r.diff(items(), true);
		await r.idle();
		return { store, fetch, before: r };
	};
	const search = (r: DocRouter): string[] =>
		["walnut kiosk", "amber", "hazel", "的", "地图", "orch"].map((q) => JSON.stringify(r.query(q).hits));

	it("is rewritten in this layout at open, its files neither read again nor dropped, its text kept", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		const segments = new Map(store.segments);
		const files = structuredClone([...store.files.values()]);
		const text = new Map(store.text);
		// As the version before wrote it.
		for (const [id, buf] of segments) store.segments.set(id, asLayout2(buf));
		(store.manifest as { version: number }).version = DOC_INDEX_VERSION - 1;
		let reads = 0;
		const r = new DocRouter({
			store,
			registry: defaultRegistry(),
			fetch: (url) => {
				reads++;
				return fetch(url);
			},
			yieldNow: () => Promise.resolve(),
			chunk: 100,
		});
		await r.open();
		await r.diff(items(), true);
		await r.idle();
		expect(reads).toBe(0);
		expect(search(r)).toEqual(answers);
		expect(store.manifest?.version).toBe(DOC_INDEX_VERSION);
		for (const [id, buf] of segments) expect(bytes(store.segments.get(id) as ArrayBuffer)).toEqual(bytes(buf));
		expect([...store.files.values()].map((f) => [f.id, f.path, f.state])).toEqual(
			files.map((f) => [f.id, f.path, f.state]),
		);
		expect(store.text).toEqual(text);
	});

	it("is searched as rewritten by a window that is not the writer, which stores nothing", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		for (const [id, buf] of store.segments) store.segments.set(id, asLayout2(buf));
		(store.manifest as { version: number }).version = DOC_INDEX_VERSION - 1;
		const stored = new Map(store.segments);
		const r = new DocRouter({
			store,
			registry: defaultRegistry(),
			fetch,
			yieldNow: () => Promise.resolve(),
			writer: false,
		});
		await r.open();
		expect(search(r)).toEqual(answers);
		expect(store.manifest?.version).toBe(DOC_INDEX_VERSION - 1);
		expect(store.segments).toEqual(stored);
	});

	/** A router opening `store`, counting the files it reads. */
	const reopen = (store: ReturnType<typeof memoryDocStore>, fetch: (url: string) => Promise<Uint8Array>) => {
		const reads = { n: 0 };
		const r = new DocRouter({
			store,
			registry: defaultRegistry(),
			fetch: (url) => {
				reads.n++;
				return fetch(url);
			},
			yieldNow: () => Promise.resolve(),
			chunk: 100,
		});
		return { r, reads };
	};

	it("is stored a segment at a time, marked as under way, and carries on from where a closed window left it", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		const segments = new Map(store.segments);
		expect(segments.size).toBeGreaterThan(1);
		for (const [id, buf] of segments) store.segments.set(id, asLayout2(buf));
		(store.manifest as { version: number }).version = DOC_INDEX_VERSION - 1;
		// Each commit: segments stored, the version, and whether the upgrade is marked under way. The version
		// is this one from the first commit, so an older plugin opening a store left halfway starts it again.
		const commits: Array<[number, number, boolean]> = [];
		const commit = store.commit.bind(store);
		store.commit = (c) => {
			commits.push([c.putSegments?.length ?? 0, c.manifest.version, c.manifest.upgrading === true]);
			return commit(c);
		};
		await reopen(store, fetch).r.open();
		const now = DOC_INDEX_VERSION;
		expect(commits).toEqual([...Array.from(segments.keys(), () => [1, now, true]), [0, now, false]]);
		expect(store.manifest?.upgrading).toBeUndefined();
		// Closed after the first segment was stored: that one is kept, the others rewritten.
		const [first, ...rest] = [...segments.keys()];
		const kept = store.segments.get(first as number);
		for (const id of rest) store.segments.set(id, asLayout2(segments.get(id) as ArrayBuffer));
		(store.manifest as { upgrading?: boolean }).upgrading = true;
		commits.length = 0;
		const { r, reads } = reopen(store, fetch);
		await r.open();
		await r.diff(items(), true);
		await r.idle();
		expect(commits.slice(0, rest.length + 1)).toEqual([...rest.map(() => [1, now, true]), [0, now, false]]);
		expect(reads.n).toBe(0);
		expect(search(r)).toEqual(answers);
		expect(store.segments.get(first as number)).toBe(kept);
		for (const [id, buf] of segments) expect(bytes(store.segments.get(id) as ArrayBuffer)).toEqual(bytes(buf));
	});

	it("is started again when a segment of this version cannot be read, and searches as before once read again", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		const [id, buf] = [...store.segments][0] as [number, ArrayBuffer];
		store.segments.set(id, buf.slice(0, buf.byteLength >> 1));
		const { r, reads } = reopen(store, fetch);
		await r.open();
		expect(store.segments.size).toBe(0);
		expect(store.files.size).toBe(0);
		await r.diff(items(), true);
		await r.idle();
		expect(reads.n).toBe(vault.size);
		expect(search(r)).toEqual(answers);
	});

	it("is started again when a segment is cut short, and searches as before once read again", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		for (const [id, buf] of store.segments) store.segments.set(id, asLayout2(buf));
		const [id, buf] = [...store.segments][0] as [number, ArrayBuffer];
		store.segments.set(id, buf.slice(0, buf.byteLength >> 1));
		(store.manifest as { version: number }).version = DOC_INDEX_VERSION - 1;
		const { r, reads } = reopen(store, fetch);
		await r.open();
		expect(store.segments.size).toBe(0);
		expect(store.files.size).toBe(0);
		await r.diff(items(), true);
		await r.idle();
		expect(reads.n).toBe(vault.size);
		expect(search(r)).toEqual(answers);
		expect(store.manifest?.version).toBe(DOC_INDEX_VERSION);
	});

	it("is started again when storing it fails, and searches as before once read again", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		for (const [id, buf] of store.segments) store.segments.set(id, asLayout2(buf));
		(store.manifest as { version: number }).version = DOC_INDEX_VERSION - 1;
		const commit = store.commit.bind(store);
		let fail = true;
		store.commit = (c) => {
			if (!fail) return commit(c);
			fail = false;
			return Promise.reject(new DOMException("The quota has been exceeded.", "QuotaExceededError"));
		};
		const { r, reads } = reopen(store, fetch);
		await r.open();
		expect(store.segments.size).toBe(0);
		expect(store.files.size).toBe(0);
		await r.diff(items(), true);
		await r.idle();
		expect(reads.n).toBe(vault.size);
		expect(search(r)).toEqual(answers);
	});

	it("is started again when it is older still", async () => {
		const { store, fetch } = await indexed();
		(store.manifest as { version: number }).version = DOC_INDEX_VERSION - 2;
		const r = new DocRouter({ store, registry: defaultRegistry(), fetch, yieldNow: () => Promise.resolve() });
		await r.open();
		expect(store.segments.size).toBe(0);
		expect(store.files.size).toBe(0);
	});
});
