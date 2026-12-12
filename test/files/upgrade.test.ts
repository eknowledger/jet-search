import { describe, expect, it } from "vitest";
import { buildDocSegment, DocSegment } from "../../src/files/engine/segment";
import { memoryPostings } from "../../src/files/engine/source";
import { run } from "../../src/files/engine/steps";
import { segmentVersion, upgradable, upgradeSteps } from "../../src/files/engine/upgrade";
import { defaultRegistry } from "../../src/files/readers/registry";
import { DOC_INDEX_VERSION, DocRouter } from "../../src/files/worker/router";
import { type Manifest, memoryDocStore } from "../../src/files/worker/store";
import { corpus } from "./corpus";
import { asLayout2 } from "./layout2";
import { fixtureFiles, LAYOUT2_FIXTURE } from "./layout2-fixture";
import { asLayout3 } from "./layout3";
import { bytes } from "./segment-bytes";

/** Each earlier index version this one rewrites, the segment layout it wrote, and a writer of that layout. */
const EARLIER = [
	{ version: 6, layout: 2, write: asLayout2 },
	{ version: 7, layout: 3, write: asLayout3 },
] as const;

describe.each(EARLIER)("files segments of index version $version", ({ layout, write }) => {
	it("are rewritten to the bytes a build of the same files gives now, in steps or at once", () => {
		for (const seed of [3, 4]) {
			const { files } = corpus(seed, 60);
			const now = buildDocSegment(files);
			const old = write(DocSegment.of(now));
			expect([segmentVersion(old), segmentVersion(now.head)]).toEqual([layout, 4]);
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

	it("are told apart from anything else", () => {
		const now = buildDocSegment(corpus(5, 5).files);
		expect(upgradable(now.head)).toBe(false);
		expect(upgradable(new ArrayBuffer(256))).toBe(false);
		expect(segmentVersion(new ArrayBuffer(8))).toBe(0);
		expect(() => run(upgradeSteps(now.head))).toThrow(/earlier layout/);
		const old = write(DocSegment.of(now));
		expect(() => new DocSegment(old, memoryPostings(now.postings))).toThrow(/another version/);
	});
});

describe("files segments of index version 6", () => {
	it("are read as that version wrote them, which the tests' writer of that layout matches", () => {
		const fixture = Uint8Array.from(atob(LAYOUT2_FIXTURE), (c) => c.charCodeAt(0)).buffer;
		const now = buildDocSegment(fixtureFiles);
		expect(bytes(run(upgradeSteps(fixture)))).toEqual(bytes(now));
		expect(new Uint8Array(asLayout2(DocSegment.of(now)))).toEqual(new Uint8Array(fixture));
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

type Store = ReturnType<typeof memoryDocStore>;

/** The store's segments as they are now: each one's buffer and postings. */
const storedOf = (store: Store): Map<number, Uint8Array[]> =>
	new Map(
		[...store.segments].map(([id, head]) => [id, [new Uint8Array(head), store.postings.get(id) as Uint8Array]]),
	);

const fetchFrom =
	(files: ReadonlyMap<string, Uint8Array>) =>
	(url: string): Promise<Uint8Array> =>
		Promise.resolve((files.get(url.slice("vault://".length)) as Uint8Array).slice());

const indexed = async (files: ReadonlyMap<string, Uint8Array> = vault) => {
	const store = memoryDocStore();
	const fetch = fetchFrom(files);
	const r = new DocRouter({ store, registry: defaultRegistry(), fetch, yieldNow: () => Promise.resolve() });
	await r.diff(items(), true);
	await r.idle();
	return { store, fetch, before: r };
};
const search = (r: DocRouter): string[] =>
	["walnut kiosk", "amber", "hazel", "的", "地图", "orch"].map((q) => JSON.stringify(r.query(q).hits));

/** A router opening `store`, counting the files it reads. */
const reopen = (store: Store, fetch: (url: string) => Promise<Uint8Array>) => {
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

describe.each(EARLIER)("a files index of version $version", ({ version, write }) => {
	/** Segment `id` of the store as that version wrote it (its postings inside its buffer). */
	const writeOld = (store: Store, id: number): void => {
		const seg = DocSegment.of({
			head: store.segments.get(id) as ArrayBuffer,
			postings: store.postings.get(id) as Uint8Array,
		});
		store.segments.set(id, write(seg));
		store.postings.delete(id);
	};
	/** The whole store as that version wrote it. */
	const asEarlier = (store: Store): void => {
		for (const id of store.segments.keys()) writeOld(store, id);
		(store.manifest as { version: number }).version = version;
	};

	it("is rewritten in this layout at open, its files neither read again nor dropped, its text kept", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		const segments = storedOf(store);
		const files = structuredClone([...store.files.values()]);
		const text = new Map(store.text);
		asEarlier(store);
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
		expect(storedOf(store)).toEqual(segments);
		expect([...store.files.values()].map((f) => [f.id, f.path, f.state])).toEqual(
			files.map((f) => [f.id, f.path, f.state]),
		);
		expect(store.text).toEqual(text);
	});

	it("is searched as rewritten by a window that is not the writer, which stores nothing", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		asEarlier(store);
		const stored = storedOf(store);
		const r = new DocRouter({
			store,
			registry: defaultRegistry(),
			fetch,
			yieldNow: () => Promise.resolve(),
			writer: false,
		});
		await r.open();
		expect(search(r)).toEqual(answers);
		expect(store.manifest?.version).toBe(version);
		expect(store.postings.size).toBe(0);
		expect(new Map([...store.segments].map(([id, b]) => [id, new Uint8Array(b)]))).toEqual(
			new Map([...stored].map(([id, [b]]) => [id, b])),
		);
	});

	it("is stored a segment at a time, marked as under way, and carries on from where a closed window left it", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		const segments = storedOf(store);
		expect(segments.size).toBeGreaterThan(1);
		asEarlier(store);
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
		for (const id of rest) writeOld(store, id);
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
		expect(storedOf(store)).toEqual(segments);
	});

	it("is started again when a segment is cut short, and searches as before once read again", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		asEarlier(store);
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
		expect(store.manifest?.version).toBe(DOC_INDEX_VERSION);
	});

	it("is started again when storing it fails, and searches as before once read again", async () => {
		const { store, fetch, before } = await indexed();
		const answers = search(before);
		asEarlier(store);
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
});

describe("a files index of this version", () => {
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
	it("reads again only the files of a segment whose postings are missing, and searches as before", async () => {
		// One more file, in a segment of its own.
		const path = "Docs/hazelnut.txt";
		const more = new Map([...vault, [path, enc("The hazelnut grove beside the walnut orchard.")]]);
		const all = () =>
			[...more].map(([p, b], i) => ({ path: p, size: b.length, mtime: 1000 + i, url: `vault://${p}` }));
		const { store, before, fetch } = await indexed(more);
		await before.changed(all().filter((i) => i.path === path));
		await before.idle();
		const answers = search(before);
		const manifest = store.manifest as Manifest;
		const filesIn = (id: number): number =>
			DocSegment.of({
				head: store.segments.get(id) as ArrayBuffer,
				postings: store.postings.get(id) as Uint8Array,
			}).fileCount;
		const lost = manifest.segments.find((id) => filesIn(id) === 1) as number;
		expect(manifest.segments.length).toBeGreaterThan(1);
		store.postings.delete(lost);
		const { r, reads } = reopen(store, fetch);
		await r.open();
		await r.diff(all(), true);
		await r.idle();
		expect(store.segments.has(lost)).toBe(false);
		expect(reads.n).toBe(1);
		expect(search(r)).toEqual(answers);
		expect(r.query("hazelnut").hits.map((h) => h.path)).toEqual([path]);
	});
});

describe("a files index older still", () => {
	it("is started again", async () => {
		const { store, fetch } = await indexed();
		(store.manifest as { version: number }).version = 5;
		await reopen(store, fetch).r.open();
		expect(store.segments.size).toBe(0);
		expect(store.files.size).toBe(0);
	});
});
