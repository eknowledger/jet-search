import { describe, expect, it } from "vitest";
import { limitsFor, MB, RETRY_TIME_MS, sizeLimit } from "../../src/files/pool/budget";
import { ByteReadError, type FetchLike, readRange, readWhole } from "../../src/files/pool/bytes";
import { rangeSource } from "../../src/files/pool/source";
import { MAX_PASSES, READ_BUDGET } from "../../src/files/pool/budget";
import { clampResult, runJob } from "../../src/files/pool/extract";
import { inProcessWorker } from "../../src/files/pool/local";
import { ExtractionPool, poolSize, type PoolWorkerLike, type Timers } from "../../src/files/pool/pool";
import type { ExtractJob, ExtractOutcome, PoolMessage, PoolRequest } from "../../src/files/pool/protocol";
import { reasonOfReadError, stateOfReason } from "../../src/files/pool/reasons";
import { docxReader } from "../../src/files/readers/office/docx";
import { defaultRegistry } from "../../src/files/readers/registry";
import { makeZip } from "./office/helpers";
import { DEFAULT_LIMITS, type FileReader, ReadError } from "../../src/files/readers/types";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const bytesOf = (n: number): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 7) & 255);

/**
 * A resource handler like Obsidian's: honours `Range` but answers 200 with no Content-Range and no
 * length; optionally ignores ranges, streams in small chunks, or has no stream at all.
 */
const handler = (
	files: Record<string, Uint8Array>,
	o: { ignoreRange?: boolean; chunk?: number; noBody?: boolean } = {},
): FetchLike & { calls: string[] } => {
	const calls: string[] = [];
	const f = (url: string, init?: { headers?: Record<string, string> }): Promise<Response> => {
		const b = files[url];
		const range = init?.headers?.Range;
		calls.push(range ?? "whole");
		if (!b) return Promise.reject(new TypeError("Failed to fetch"));
		let body = b;
		const m = range && !o.ignoreRange ? /bytes=(\d+)-(\d+)/.exec(range) : null;
		if (m) body = b.subarray(Number(m[1]), Math.min(b.length, Number(m[2]) + 1));
		if (o.noBody) {
			const ab = body.slice().buffer;
			return Promise.resolve({
				ok: true,
				status: 200,
				body: null,
				arrayBuffer: () => Promise.resolve(ab),
			} as unknown as Response);
		}
		const step = o.chunk ?? 1 << 20;
		let at = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(c) {
				if (at >= body.length) return c.close();
				c.enqueue(body.slice(at, at + step));
				at += step;
			},
		});
		return Promise.resolve(new Response(stream, { status: 200 }));
	};
	return Object.assign(f, { calls });
};

describe("reading bytes", () => {
	it("streams a file into one buffer of its listed size, with progress", async () => {
		const b = bytesOf(300_000);
		const seen: number[] = [];
		const out = await readWhole(handler({ u: b }, { chunk: 65536 }), "u", b.length, {
			onProgress: (n) => seen.push(n),
		});
		expect(out).toEqual(b);
		expect(seen.length).toBeGreaterThan(3);
		expect(seen.at(-1)).toBe(b.length);
	});

	it("says a file is changing when it is longer or shorter than listed", async () => {
		const b = bytesOf(1000);
		await expect(readWhole(handler({ u: b }), "u", 999)).rejects.toMatchObject({ code: "changing" });
		await expect(readWhole(handler({ u: b }), "u", 1001)).rejects.toMatchObject({ code: "changing" });
		await expect(readWhole(handler({ u: b }, { noBody: true }), "u", 1001)).rejects.toBeInstanceOf(ByteReadError);
	});

	it("says a file is unreadable when the fetch fails", async () => {
		await expect(readWhole(handler({}), "gone", 10)).rejects.toMatchObject({ code: "unreadable" });
	});

	it("reads in ranges, checking each reply by its length (the reply has no Content-Range)", async () => {
		const b = bytesOf(50_000);
		const h = handler({ u: b });
		expect(await readWhole(h, "u", b.length, { ranges: true, rangeBytes: 16_384 })).toEqual(b);
		expect(h.calls).toEqual(["bytes=0-16383", "bytes=16384-32767", "bytes=32768-49151", "bytes=49152-49999"]);
		const r = await readRange(h, "u", 100, 50, b.length);
		expect(r.bytes).toEqual(b.subarray(100, 150));
		expect(r.whole).toBe(null);
	});

	it("uses the whole file when the handler ignores the range", async () => {
		const b = bytesOf(50_000);
		const h = handler({ u: b }, { ignoreRange: true });
		expect(await readWhole(h, "u", b.length, { ranges: true, rangeBytes: 16_384 })).toEqual(b);
		expect(h.calls).toHaveLength(1);
		const r = await readRange(h, "u", 100, 50, b.length);
		expect(r.bytes).toEqual(b.subarray(100, 150));
		expect(r.whole).toEqual(b);
	});

	it("rejects a range reply of any other length", async () => {
		const b = bytesOf(1000);
		// The file shrank: the range is cut short.
		await expect(readRange(handler({ u: b }), "u", 900, 200, 2000)).rejects.toMatchObject({ code: "changing" });
	});
});

describe("budgets and reasons", () => {
	it("passes the size limit, the time budget and the caps as read limits", () => {
		expect(limitsFor()).toMatchObject({ maxInputBytes: 200 * MB, maxUnits: 6000, timeMs: 20_000 });
		expect(limitsFor({ maxFileBytes: 50 * MB }).maxInputBytes).toBe(50 * MB);
		expect(limitsFor({ retry: true }).timeMs).toBe(RETRY_TIME_MS);
		// A larger limit, or Index anyway: still no more than one buffer holds.
		expect(sizeLimit({ maxFileBytes: Infinity })).toBe(2000 * MB);
		expect(sizeLimit({ maxFileBytes: 10, anyway: true })).toBe(2000 * MB);
	});

	it("maps every reader error to a reason and every reason to a state", () => {
		expect(
			["limit", "timeout", "corrupt", "encrypted", "unsupported", "bug"].map((c) =>
				reasonOfReadError(c as never),
			),
		).toEqual(["over-limit", "timeout", "corrupt", "password", "unsupported", "reader-bug"]);
		expect(stateOfReason("over-size")).toBe("skipped");
		expect(stateOfReason("crashed")).toBe("failed");
		expect(stateOfReason("over-text")).toBe("indexed");
	});
});

const job = (over: Partial<ExtractJob> = {}): ExtractJob => ({
	id: 1,
	url: "u",
	size: 0,
	ext: "txt",
	reader: "text",
	limits: limitsFor(),
	...over,
});

describe("one extraction job", () => {
	const readers = defaultRegistry().readers;

	it("fetches and reads a file with the reader the job names, beating as it goes", async () => {
		const b = enc("The walnut orchard ledger.");
		const beats: number[] = [];
		const o = await runJob(job({ size: b.length }), {
			readers,
			fetch: handler({ u: b }),
			beat: (u) => beats.push(u),
		});
		expect(o.ok).toBe(true);
		if (!o.ok) return;
		expect(o.result.units.map((u) => u.text).join(" ")).toContain("walnut orchard");
		expect(beats).toContain(1);
	});

	it("skips a file over the size limit without fetching it", async () => {
		const h = handler({ u: bytesOf(100) });
		const o = await runJob(job({ size: 100, limits: { ...limitsFor(), maxInputBytes: 10 } }), {
			readers,
			fetch: h,
		});
		expect(o).toMatchObject({ ok: false, reason: "over-size" });
		expect(h.calls).toEqual([]);
	});

	it("reports a fetch that fails, a file that changed, and an unknown reader", async () => {
		expect(await runJob(job({ size: 5 }), { readers, fetch: handler({}) })).toMatchObject({
			ok: false,
			reason: "unreadable",
			fetchFailed: true,
		});
		expect(await runJob(job({ size: 5 }), { readers, fetch: handler({ u: bytesOf(6) }) })).toMatchObject({
			ok: false,
			reason: "changing",
		});
		expect(await runJob(job({ reader: "nope" }), { readers, fetch: handler({}) })).toMatchObject({
			ok: false,
			reason: "no-reader",
		});
	});

	it("reads given bytes without a fetch (the fallback)", async () => {
		const b = enc("Hazel at the kiosk");
		const o = await runJob(job({ size: b.length, bytes: b.slice().buffer }), { readers, fetch: handler({}) });
		expect(o.ok).toBe(true);
	});

	it("turns typed reader errors into reasons and anything else into a reader bug", async () => {
		const bad = (fn: () => never): FileReader => ({ id: "bad", version: 1, exts: ["bad"], read: fn });
		const run = (r: FileReader) =>
			runJob(job({ reader: "bad", size: 1 }), { readers: [r], fetch: handler({ u: bytesOf(1) }) });
		expect(
			await run(
				bad(() => {
					throw new ReadError("encrypted");
				}),
			),
		).toMatchObject({ ok: false, reason: "password" });
		expect(
			await run(
				bad(() => {
					throw new RangeError("Maximum call stack size exceeded");
				}),
			),
		).toMatchObject({ ok: false, reason: "reader-bug", message: "RangeError" });
	});

	it("cuts a result that overshoots its limits, and flags it", () => {
		const r = clampResult(
			{
				kind: "x",
				meta: {},
				flags: [],
				units: [
					{ n: 1, label: "1", text: "aaaa" },
					{ n: 2, label: "2", text: "bbbb" },
					{ n: 3, label: "3", text: "cccc" },
				],
			},
			10,
			6,
		);
		expect(r.units.map((u) => u.text)).toEqual(["aaaa", "bb"]);
		expect(r.flags).toEqual(["truncated"]);
		expect(
			clampResult({ kind: "x", meta: {}, flags: [], units: [{ n: 1, label: "", text: "a" }] }, 10, 6).flags,
		).toEqual([]);
	});
});

/** A clock and timers moved by hand. */
const clock = () => {
	let now = 0;
	const timers = new Map<number, { at: number; fn: () => void }>();
	let id = 1;
	const t: Timers = {
		set: (fn, ms) => {
			timers.set(id, { at: now + ms, fn });
			return id++;
		},
		clear: (h) => void timers.delete(h as number),
	};
	const advance = (ms: number): void => {
		const end = now + ms;
		for (;;) {
			const due = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
			if (!due) break;
			timers.delete(due[0]);
			now = Math.max(now, due[1].at);
			due[1].fn();
		}
		now = end;
	};
	return { t, now: () => now, advance, pending: () => timers.size };
};

type Script = (job: ExtractJob, say: (m: PoolMessage) => void) => void;

/** Workers whose behaviour per job a test writes; they record what happened to them. */
const workers = (script: Script) => {
	const made: Array<PoolWorkerLike & { jobs: ExtractJob[]; dead: boolean; crash(): void }> = [];
	const spawn = (): PoolWorkerLike => {
		const w = {
			jobs: [] as ExtractJob[],
			dead: false,
			onmessage: null as PoolWorkerLike["onmessage"],
			onerror: null as PoolWorkerLike["onerror"],
			postMessage(m: PoolRequest) {
				w.jobs.push(m.job);
				script(m.job, (msg) => {
					if (!w.dead) w.onmessage?.({ data: msg });
				});
			},
			terminate() {
				w.dead = true;
			},
			crash() {
				w.onerror?.(new Error("gone"));
			},
		};
		made.push(w);
		queueMicrotask(() =>
			w.onmessage?.({ data: { type: "hello", readers: [{ id: "text", version: 1, exts: ["txt"] }] } }),
		);
		return w;
	};
	return { made, spawn };
};

const done = (j: ExtractJob, say: (m: PoolMessage) => void, outcome?: ExtractOutcome): void =>
	say({
		type: "done",
		id: j.id,
		outcome: outcome ?? { ok: true, result: { kind: "text", meta: {}, units: [], flags: [] }, ms: 1, readMs: 0 },
	});

const spec = (size = 10): Omit<ExtractJob, "id"> => ({
	url: "u",
	size,
	ext: "txt",
	reader: "text",
	limits: limitsFor(),
});
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("extraction pool", () => {
	it("sizes itself at a quarter of the cores, 1 to 3", () => {
		expect([2, 4, 8, 12, 16, 64, undefined].map(poolSize)).toEqual([1, 1, 2, 3, 3, 3, 1]);
	});

	it("learns the readers from the first worker's hello", async () => {
		const c = clock();
		const f = workers(() => {});
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now });
		expect(await p.readers()).toEqual([{ id: "text", version: 1, exts: ["txt"] }]);
		expect(f.made).toHaveLength(1);
	});

	it("reads up to its size at once and queues the rest", async () => {
		const c = clock();
		const held: Array<() => void> = [];
		const f = workers((j, say) => held.push(() => done(j, say)));
		const p = new ExtractionPool({ spawn: f.spawn, size: 2, timers: c.t, now: c.now });
		const all = [p.extract(spec()), p.extract(spec()), p.extract(spec())];
		expect(p.stats()).toMatchObject({ workers: 2, running: 2, waiting: 1 });
		held.shift()?.();
		expect(p.stats()).toMatchObject({ running: 2, waiting: 0 });
		while (held.length) held.shift()?.();
		expect((await Promise.all(all)).every((o) => o.ok)).toBe(true);
		expect(f.made).toHaveLength(2);
		p.stop();
	});

	/** Workers that hold every job until the test lets it finish (by its cost), in the order they started. */
	const holding = () => {
		const held = new Map<number, () => void>();
		const order: number[] = [];
		const f = workers((j, say) => {
			order.push(j.cost ?? 0);
			held.set(j.cost ?? 0, () => done(j, say));
		});
		return { f, order, finish: (cost: number) => held.get(cost)?.() };
	};
	const costing = (cost: number): Omit<ExtractJob, "id"> => ({ ...spec(), cost });

	it("reads files side by side while their costs fit its budget, and cheaper ones pass one that waits", async () => {
		const c = clock();
		const h = holding();
		const p = new ExtractionPool({ spawn: h.f.spawn, size: 3, timers: c.t, now: c.now, budget: 100 });
		expect(p.budget).toBe(100);
		const all = [p.extract(costing(60)), p.extract(costing(50)), p.extract(costing(10)), p.extract(costing(20))];
		// 60 + 50 is over the budget: the 50 waits; the small ones behind it pass it.
		expect(h.order).toEqual([60, 10, 20]);
		expect(p.stats()).toMatchObject({ running: 3, waiting: 1 });
		h.finish(10);
		await all[2];
		expect(h.order).toEqual([60, 10, 20]);
		h.finish(60);
		await all[0];
		expect(h.order).toEqual([60, 10, 20, 50]);
		h.finish(20);
		h.finish(50);
		expect((await Promise.all(all)).every((o) => o.ok)).toBe(true);
		p.stop();
	});

	it("lets a waiting file be passed a few times only, then starts nothing new until it fits", async () => {
		const c = clock();
		const h = holding();
		const p = new ExtractionPool({ spawn: h.f.spawn, size: 3, timers: c.t, now: c.now, budget: 100 });
		const small = Array.from({ length: 12 }, (_, i) => i + 1);
		const all = [p.extract(costing(60)), p.extract(costing(50)), ...small.map((s) => p.extract(costing(s)))];
		// Each small one that finishes lets the next pass the 50, until it has been passed MAX_PASSES times.
		for (const s of small) {
			h.finish(s);
			await flush();
		}
		expect(h.order).toEqual([60, ...small.slice(0, MAX_PASSES)]);
		h.finish(60);
		await flush();
		expect(h.order.slice(MAX_PASSES + 1, MAX_PASSES + 2)).toEqual([50]);
		h.finish(50);
		for (const s of small) h.finish(s);
		for (let i = 0; i < 20; i++) {
			await flush();
			for (const s of small) h.finish(s);
		}
		expect((await Promise.all(all)).every((o) => o.ok)).toBe(true);
		p.stop();
	});

	it("reads a file that costs more than its budget, alone", async () => {
		const c = clock();
		const h = holding();
		const p = new ExtractionPool({ spawn: h.f.spawn, size: 2, timers: c.t, now: c.now, budget: 100 });
		const a = p.extract(costing(10));
		const big = p.extract(costing(300));
		expect(h.order).toEqual([10]);
		h.finish(10);
		await a;
		expect(h.order).toEqual([10, 300]);
		h.finish(300);
		expect(await big).toMatchObject({ ok: true });
		p.stop();
	});

	it("lets nothing pass a crash suspect that waits, not even files that fit", async () => {
		const c = clock();
		const h = holding();
		const p = new ExtractionPool({ spawn: h.f.spawn, size: 3, timers: c.t, now: c.now, budget: 100 });
		const a = p.extract(costing(80));
		const blocked = p.extract(costing(70));
		const suspect = p.extract(costing(1), { solo: true });
		const small = p.extract(costing(2));
		expect(h.order).toEqual([80]);
		h.finish(80);
		await a;
		// The costly one first, then the suspect alone, then the rest.
		expect(h.order).toEqual([80, 70]);
		h.finish(70);
		await blocked;
		expect(h.order).toEqual([80, 70, 1]);
		h.finish(1);
		await suspect;
		expect(h.order).toEqual([80, 70, 1, 2]);
		h.finish(2);
		await small;
		p.stop();
	});

	it("reads one file at a time while held, whatever their costs", async () => {
		const c = clock();
		const h = holding();
		const p = new ExtractionPool({ spawn: h.f.spawn, size: 3, timers: c.t, now: c.now, budget: 100 });
		p.hold(150);
		const all = [p.extract(costing(90)), p.extract(costing(5)), p.extract(costing(6))];
		await flush();
		expect(h.order).toEqual([90]);
		h.finish(90);
		await all[0];
		await flush();
		expect(h.order).toEqual([90, 5]);
		c.advance(160);
		await flush();
		expect(h.order).toEqual([90, 5, 6]);
		h.finish(5);
		h.finish(6);
		expect((await Promise.all(all)).every((o) => o.ok)).toBe(true);
		p.stop();
	});

	it("stops its workers after a while with nothing to read, and starts one again for the next file", async () => {
		const c = clock();
		const held: Array<() => void> = [];
		const f = workers((j, say) => held.push(() => done(j, say)));
		const p = new ExtractionPool({ spawn: f.spawn, size: 2, timers: c.t, now: c.now, idleMs: 1000 });
		const both = Promise.all([p.extract(spec()), p.extract(spec())]);
		while (held.length) held.shift()?.();
		expect(await both).toMatchObject([{ ok: true }, { ok: true }]);
		expect(p.stats().workers).toBe(2);
		c.advance(999);
		expect(f.made.map((w) => w.dead)).toEqual([false, false]);
		c.advance(1);
		expect(f.made.map((w) => w.dead)).toEqual([true, true]);
		expect(p.stats()).toMatchObject({ workers: 0, recycled: 0, idleStops: 2 });
		const again = p.extract(spec());
		held.shift()?.();
		expect(await again).toMatchObject({ ok: true });
		expect(f.made.map((w) => w.dead)).toEqual([true, true, false]);
		p.stop();
	});

	it("keeps a worker while it reads, and stops each one a while after its own last file", async () => {
		const c = clock();
		const held: Array<() => void> = [];
		const f = workers((j, say) => (j.size === 50 ? held.push(() => done(j, say)) : done(j, say)));
		const p = new ExtractionPool({ spawn: f.spawn, size: 2, timers: c.t, now: c.now, idleMs: 1000 });
		const long = p.extract(spec(50));
		await p.extract(spec());
		c.advance(600);
		held.shift()?.();
		await long;
		c.advance(500);
		expect(f.made.map((w) => w.dead)).toEqual([false, true]);
		c.advance(500);
		expect(f.made.map((w) => w.dead)).toEqual([true, true]);
		// The worker started only for the readers' list goes the same way.
		const q = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now, idleMs: 1000 });
		await q.readers();
		c.advance(1000);
		expect(f.made.at(-1)?.dead).toBe(true);
		expect(await q.readers()).toHaveLength(1);
		p.stop();
		q.stop();
	});

	it("keeps a worker that gets a file just before it would be stopped, and counts from that file's end", async () => {
		const c = clock();
		const held: Array<() => void> = [];
		const f = workers((j, say) => held.push(() => done(j, say)));
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now, idleMs: 1000 });
		const first = p.extract(spec());
		held.shift()?.();
		await first;
		c.advance(999);
		const next = p.extract(spec());
		c.advance(500);
		expect(f.made.map((w) => w.dead)).toEqual([false]);
		held.shift()?.();
		await next;
		c.advance(999);
		expect(f.made.map((w) => w.dead)).toEqual([false]);
		c.advance(1);
		expect(f.made.map((w) => w.dead)).toEqual([true]);
		expect(p.stats()).toMatchObject({ idleStops: 1 });
		p.stop();
	});

	it("stops the worker that replaced one that died, once it has nothing to read", async () => {
		const c = clock();
		const f = workers((j, say) => (j.size === 13 ? undefined : done(j, say)));
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now, idleMs: 1000 });
		const lost = p.extract(spec(13));
		await flush();
		f.made[0]?.crash();
		expect(await lost).toMatchObject({ ok: false, reason: "crashed" });
		expect(await p.extract(spec())).toMatchObject({ ok: true });
		expect(f.made.map((w) => w.dead)).toEqual([true, false]);
		c.advance(1000);
		expect(f.made.map((w) => w.dead)).toEqual([true, true]);
		expect(p.stats()).toMatchObject({ workers: 0, crashes: 1, idleStops: 1 });
		p.stop();
	});

	it("has the reads' budget by default", () => {
		const p = new ExtractionPool({ spawn: workers(() => {}).spawn });
		expect(p.budget).toBe(READ_BUDGET);
		p.stop();
	});

	it("stops a worker that runs past the time budget, reports a timeout and starts a new one", async () => {
		const c = clock();
		const f = workers((j, say) => {
			if (j.size !== 666) done(j, say);
		});
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now, graceMs: 2000 });
		const hung = p.extract({ ...spec(666), limits: { ...limitsFor(), timeMs: 5000 } });
		c.advance(6900);
		expect(f.made[0]?.dead).toBe(false);
		c.advance(200);
		expect(await hung).toMatchObject({ ok: false, reason: "timeout", killed: true });
		expect(f.made[0]?.dead).toBe(true);
		expect(await p.extract(spec())).toMatchObject({ ok: true });
		expect(f.made).toHaveLength(2);
		expect(p.stats()).toMatchObject({ kills: 1 });
	});

	it("stops a worker that stopped beating after it began, long before the time budget", async () => {
		const c = clock();
		const f = workers((j, say) => say({ type: "beat", id: j.id, units: 3, bytes: 10 }));
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now, stallMs: 1000 });
		const o = p.extract({ ...spec(), limits: { ...DEFAULT_LIMITS, timeMs: 60_000 } });
		c.advance(1300);
		expect(await o).toMatchObject({ ok: false, reason: "timeout", message: "stopped beating", killed: true });
	});

	it("handles a worker's error event, so it never reaches the doc worker itself", async () => {
		const c = clock();
		const f = workers(() => {});
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now });
		await p.readers();
		const o = p.extract(spec());
		let prevented = false;
		f.made[0]?.onerror?.({ preventDefault: () => (prevented = true) });
		expect(await o).toMatchObject({ ok: false, reason: "crashed" });
		expect(prevented).toBe(true);
	});

	it("reports a worker that dies as a crash of the file it was reading", async () => {
		const c = clock();
		const f = workers(() => {});
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now });
		await p.readers();
		const o = p.extract(spec());
		f.made[0]?.crash();
		expect(await o).toMatchObject({ ok: false, reason: "crashed", killed: true });
		expect(p.stats()).toMatchObject({ crashes: 1, workers: 0 });
	});

	it("replaces a worker after its quota, after a big file and after a failed read", async () => {
		const c = clock();
		const f = workers((j, say) =>
			done(j, say, j.size === 13 ? { ok: false, reason: "corrupt", message: "x", ms: 1 } : undefined),
		);
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now, recycleAfter: 2, recycleBytes: 100 });
		await p.extract(spec());
		await p.extract(spec());
		expect(f.made.map((w) => w.dead)).toEqual([true]);
		await p.extract(spec(500));
		expect(f.made.map((w) => w.dead)).toEqual([true, true]);
		await p.extract(spec(13));
		expect(f.made.map((w) => w.dead)).toEqual([true, true, true]);
		// A failure before the reader ran leaves the worker as it was.
		await p.extract({ ...spec(), reader: "text" });
		expect(f.made.map((w) => w.dead)).toEqual([true, true, true, false]);
		expect(p.stats().recycled).toBe(3);
	});

	it("runs a crash suspect alone", async () => {
		const c = clock();
		const held: Array<() => void> = [];
		const f = workers((j, say) => held.push(() => done(j, say)));
		const p = new ExtractionPool({ spawn: f.spawn, size: 3, timers: c.t, now: c.now });
		const a = p.extract(spec());
		const s = p.extract(spec(), { solo: true });
		const b = p.extract(spec());
		expect(p.stats()).toMatchObject({ running: 1, waiting: 2 });
		held.shift()?.();
		await a;
		expect(p.stats()).toMatchObject({ running: 1, waiting: 1 });
		held.shift()?.();
		await s;
		expect(p.stats()).toMatchObject({ running: 1, waiting: 0 });
		held.shift()?.();
		await b;
	});

	it("reads one file at a time while held (a query came), and all it can when quiet", async () => {
		const c = clock();
		const held: Array<() => void> = [];
		const f = workers((j, say) => held.push(() => done(j, say)));
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now, size: 3 });
		p.hold(150);
		const jobs = [p.extract(spec()), p.extract(spec()), p.extract(spec())];
		await flush();
		expect(p.stats()).toMatchObject({ running: 1, waiting: 2 });
		c.advance(100);
		p.hold(150);
		held.shift()?.();
		await jobs[0];
		await flush();
		// Still held: the next one only.
		expect(p.stats()).toMatchObject({ running: 1, waiting: 1 });
		c.advance(160);
		await flush();
		expect(p.stats()).toMatchObject({ running: 2, waiting: 0 });
		while (held.length) held.shift()?.();
		for (const j of jobs) expect((await j).ok).toBe(true);
	});

	it("gives up when workers cannot start at all, so nothing waits for ever", async () => {
		const c = clock();
		const spawn = (): PoolWorkerLike => {
			const w: PoolWorkerLike = { onmessage: null, onerror: null, postMessage() {}, terminate() {} };
			queueMicrotask(() => w.onerror?.(new Error("no workers")));
			return w;
		};
		const p = new ExtractionPool({ spawn, timers: c.t, now: c.now });
		// A query held the pool meanwhile: its timer goes too, as with stop().
		p.hold(60_000);
		await expect(p.readers()).rejects.toThrow(/cannot start/);
		expect(c.pending()).toBe(0);
		await expect(p.extract(spec())).rejects.toThrow(/stopped/);
	});

	it("reads real files with the in-process worker", async () => {
		const reg = defaultRegistry();
		const b = enc("Moonbridge launch notes");
		const p = new ExtractionPool({ spawn: () => inProcessWorker(reg.readers, handler({ u: b })) });
		expect((await p.readers()).map((r) => r.id)).toContain("text");
		const o = await p.extract({ ...spec(b.length) });
		expect(o.ok && o.result.units[0]?.text).toContain("Moonbridge");
		p.stop();
	});
});

describe("byte sources for readers that read parts of a file", () => {
	/** A synchronous ranged read over bytes, like Obsidian's handler (no Content-Range); can ignore ranges. */
	const ranged = (b: Uint8Array, o: { ignore?: boolean } = {}) => {
		const calls: Array<[number, number]> = [];
		const get = (_url: string, off: number, len: number): Uint8Array => {
			calls.push([off, len]);
			return o.ignore ? b.slice() : b.slice(off, Math.min(b.length, off + len));
		};
		return { get, calls };
	};

	it("serves any range from blocks of the file, read once each and cached", () => {
		const b = bytesOf(1_000_000);
		const r = ranged(b);
		const src = rangeSource(r.get, "u", b.length, { block: 65_536 });
		expect(src.size).toBe(b.length);
		expect(src.read(10, 100)).toEqual(b.subarray(10, 110));
		expect(src.read(200, 100)).toEqual(b.subarray(200, 300));
		expect(r.calls).toEqual([[0, 65_536]]);
		// Across two blocks.
		expect(src.read(65_000, 2_000)).toEqual(b.subarray(65_000, 67_000));
		// Cut at the end of the file.
		expect(src.read(999_990, 100)).toEqual(b.subarray(999_990));
		expect(src.read(2_000_000, 10).length).toBe(0);
		// A long read goes past the cache.
		const n = r.calls.length;
		expect(src.read(100_000, 600_000)).toEqual(b.subarray(100_000, 700_000));
		expect(r.calls.slice(n)).toEqual([[100_000, 600_000]]);
	});

	it("keeps the whole file when the handler ignores the range, and says a file shrank", () => {
		const b = bytesOf(300_000);
		const r = ranged(b, { ignore: true });
		const src = rangeSource(r.get, "u", b.length, { block: 65_536 });
		expect(src.read(70_000, 10)).toEqual(b.subarray(70_000, 70_010));
		expect(src.read(5, 10)).toEqual(b.subarray(5, 15));
		expect(r.calls).toHaveLength(1);
		const short = rangeSource(ranged(b.subarray(0, 100_000)).get, "u", b.length, { block: 65_536 });
		expect(() => short.read(90_000, 20_000)).toThrow(ByteReadError);
	});

	const sourceReader = (seen: string[]): FileReader => ({
		id: "src",
		version: 1,
		exts: ["src"],
		read: (bytes) => (
			seen.push(`read ${bytes.length}`),
			{ kind: "src", meta: {}, flags: [], units: [{ n: 1, label: "1", text: "whole" }] }
		),
		readSource: (s, ctx) => {
			const head = s.read(0, 4);
			ctx.onUnit?.({ n: 1, label: "1", text: "" });
			seen.push(`source ${s.size} ${head.length}`);
			return { kind: "src", meta: {}, flags: [], units: [{ n: 1, label: "1", text: "ranged" }] };
		},
	});

	it("hands a reader with readSource a byte source for big files and the bytes for small ones", async () => {
		const seen: string[] = [];
		const big = bytesOf(5000);
		const small = bytesOf(100);
		const r = ranged(big);
		const deps = {
			readers: [sourceReader(seen)],
			fetch: handler({ big: big, small: small }),
			source: (url: string, size: number, onRead: (n: number) => void) =>
				rangeSource(r.get, url, size, { onRead }),
			sourceMinBytes: 1000,
		};
		const a = await runJob(job({ url: "big", size: big.length, reader: "src", ext: "src" }), deps);
		const b = await runJob(job({ url: "small", size: small.length, reader: "src", ext: "src" }), deps);
		expect(a.ok && a.result.units[0]?.text).toBe("ranged");
		expect(b.ok && b.result.units[0]?.text).toBe("whole");
		expect(seen).toEqual(["source 5000 4", "read 100"]);
	});

	it("reads the file whole when its byte source fails before any byte came, once", async () => {
		const seen: string[] = [];
		const big = bytesOf(5000);
		let tries = 0;
		const deps = {
			readers: [sourceReader(seen)],
			fetch: handler({ big }),
			source: (_u: string, size: number) =>
				rangeSource(
					() => {
						tries++;
						throw new ByteReadError("unreadable", "ranges refused");
					},
					"big",
					size,
				),
			sourceMinBytes: 1000,
		};
		const o = await runJob(job({ url: "big", size: big.length, reader: "src", ext: "src" }), deps);
		expect(o.ok && o.result.units[0]?.text).toBe("whole");
		expect(seen).toEqual(["read 5000"]);
		expect(tries).toBe(1);
	});

	/** A byte source whose every read is refused (ranges do not work here), counting its tries. */
	const refused = () => {
		const s = { tries: 0 };
		const source = (_u: string, size: number) =>
			rangeSource(
				() => {
					s.tries++;
					throw new ByteReadError("unreadable", "ranges refused");
				},
				"big",
				size,
			);
		return Object.assign(s, { source });
	};

	it("says a file was read whole because its ranges failed, and gives that read what is left of the job's time", async () => {
		let t = 1000;
		const deadlines: number[] = [];
		const reader: FileReader = {
			...sourceReader([]),
			readSource: (s, ctx) => {
				deadlines.push(ctx.deadline);
				t += 300;
				s.read(0, 4);
				return { kind: "src", meta: {}, flags: [], units: [] };
			},
			read: (_b, ctx) => {
				deadlines.push(ctx.deadline);
				return { kind: "src", meta: {}, flags: [], units: [{ n: 1, label: "1", text: "whole" }] };
			},
		};
		const big = bytesOf(5000);
		const o = await runJob(job({ url: "big", size: big.length, reader: "src", ext: "src" }), {
			readers: [reader],
			fetch: handler({ big }),
			source: refused().source,
			sourceMinBytes: 1000,
			now: () => t,
		});
		expect(o).toMatchObject({ ok: true, rangesFailed: true });
		const budget = job().limits.timeMs;
		expect(deadlines).toEqual([1000 + budget, 1000 + budget]);
	});

	it("judges a source failure by whether bytes had come when it failed, not after", async () => {
		// The first range is refused; the reader carries on and later ranges work: still a failure before any byte.
		const reader: FileReader = {
			...sourceReader([]),
			readSource: (s) => {
				try {
					s.read(0, 4);
				} catch {
					// carries on without the first bytes
				}
				s.read(4000, 4);
				return { kind: "src", meta: {}, flags: [], units: [{ n: 1, label: "1", text: "ranged" }] };
			},
		};
		const big = bytesOf(5000);
		let first = true;
		const o = await runJob(job({ url: "big", size: big.length, reader: "src", ext: "src" }), {
			readers: [reader],
			fetch: handler({ big }),
			source: (_u, size, onRead) =>
				rangeSource(
					(_x, off, len) => {
						if (first) {
							first = false;
							throw new ByteReadError("unreadable", "ranges refused");
						}
						return big.slice(off, off + len);
					},
					"big",
					size,
					{ onRead, block: 1024 },
				),
			sourceMinBytes: 1000,
		});
		expect(o).toMatchObject({ ok: true, rangesFailed: true });
		expect(o.ok && o.result.units[0]?.text).toBe("whole");
	});

	it("keeps a byte source's own error from its start, and reports anything else it throws as a failed read", async () => {
		const deps = { readers: [sourceReader([])], fetch: handler({}), sourceMinBytes: 1000 };
		const gone = await runJob(job({ url: "big", size: 5000, reader: "src", ext: "src" }), {
			...deps,
			source: () => {
				throw new ByteReadError("changing", "shorter than listed");
			},
		});
		expect(gone).toMatchObject({ ok: false, reason: "changing", message: "shorter than listed" });
		const odd = await runJob(job({ url: "big", size: 5000, reader: "src", ext: "src" }), {
			...deps,
			source: (_u: string, size: number) =>
				rangeSource(
					() => {
						throw new TypeError("not a range");
					},
					"big",
					size,
				),
		});
		// Nothing came, and nothing could be fetched whole either: the file's read failed, not its reader.
		expect(odd).toMatchObject({ ok: false, reason: "unreadable", message: "TypeError", fetchFailed: true });
	});

	it("reads the file whole when its reader got over a failed range with nothing fetched", async () => {
		const reader: FileReader = {
			...sourceReader([]),
			readSource: (s) => {
				try {
					s.read(0, 4);
				} catch {
					// a reader that carries on without the bytes
				}
				return { kind: "src", meta: {}, flags: [], units: [{ n: 1, label: "1", text: "ranged" }] };
			},
		};
		const big = bytesOf(5000);
		const o = await runJob(job({ url: "big", size: big.length, reader: "src", ext: "src" }), {
			readers: [reader],
			fetch: handler({ big }),
			source: refused().source,
			sourceMinBytes: 1000,
		});
		expect(o.ok && o.result.units[0]?.text).toBe("whole");
	});

	it("keeps the ranged read's error when the whole fetch fails too (a file gone), and reads no large file whole", async () => {
		const deps = { readers: [sourceReader([])], source: refused().source, sourceMinBytes: 1000 };
		const both = await runJob(job({ url: "big", size: 5000, reader: "src", ext: "src" }), {
			...deps,
			fetch: handler({}),
		});
		// Nothing says ranges are refused here: the file is simply gone.
		expect(both).toMatchObject({ ok: false, reason: "unreadable", message: "ranges refused", fetchFailed: true });
		expect(both).not.toHaveProperty("rangesFailed");
		const fetch = handler({ big: bytesOf(10) });
		const large = await runJob(job({ url: "big", size: 60 * MB, reader: "src", ext: "src" }), { ...deps, fetch });
		expect(large).toMatchObject({ ok: false, reason: "unreadable", fetchFailed: true });
		expect(large).not.toHaveProperty("rangesFailed");
		expect(fetch.calls).toEqual([]);
	});

	it("gives the whole read's own failure after failed ranges, not the ranged one", async () => {
		const reader: FileReader = {
			...sourceReader([]),
			read: () => {
				throw new ReadError("encrypted", "needs a password");
			},
		};
		const big = bytesOf(5000);
		const o = await runJob(job({ url: "big", size: big.length, reader: "src", ext: "src" }), {
			readers: [reader],
			fetch: handler({ big }),
			source: refused().source,
			sourceMinBytes: 1000,
		});
		expect(o).toMatchObject({ ok: false, reason: "password", rangesFailed: true });
		expect(o).not.toHaveProperty("fetchFailed");
	});

	it("reports a ranged read that fails after bytes came as the file's error, whatever the reader made of it", async () => {
		const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
		const body = Array.from(
			{ length: 3000 },
			(_, i) => `<w:p><w:r><w:t>Hazel atlas paragraph ${i}</w:t></w:r></w:p>`,
		).join("");
		const bytes = makeZip({
			"[Content_Types].xml": "<Types/>",
			"word/document.xml": `<w:document ${W}><w:body>${body}</w:body></w:document>`,
		});
		const run = (fail: (k: number, off: number, len: number) => Uint8Array) => {
			let k = 0;
			return runJob(job({ url: "d", size: bytes.length, reader: "docx", ext: "docx" }), {
				readers: [docxReader],
				fetch: handler({ d: bytes }),
				source: (_u, size, onRead) =>
					rangeSource((_x, off, len) => fail(++k, off, len), "d", size, { onRead, block: 512, blocks: 1 }),
				sourceMinBytes: 1000,
			});
		};
		const gone = await run((k, off, len) => {
			if (k > 3) throw new ByteReadError("unreadable", "status 404");
			return bytes.slice(off, off + len);
		});
		expect(gone).toMatchObject({ ok: false, reason: "unreadable" });
		const shorter = await run((k, off, len) => bytes.slice(off, off + len - (k > 3 ? 1 : 0)));
		expect(shorter).toMatchObject({ ok: false, reason: "changing" });
	});

	it("does not read the file again when its byte source fails after bytes came (the file changed)", async () => {
		const seen: string[] = [];
		const big = bytesOf(5000);
		let reads = 0;
		const deps = {
			readers: [
				{
					...sourceReader(seen),
					readSource: (s: { read(o: number, n: number): Uint8Array }) => {
						s.read(0, 4);
						s.read(4000, 4);
						return { kind: "src", meta: {}, flags: [], units: [] };
					},
				},
			],
			fetch: handler({ big }),
			source: (_u: string, size: number, onRead: (n: number) => void) =>
				rangeSource(
					(_url, off, len) => {
						if (reads++) throw new ByteReadError("changing", "shorter");
						return big.slice(off, off + len);
					},
					"big",
					size,
					{ onRead, block: 1024 },
				),
			sourceMinBytes: 1000,
		};
		const o = await runJob(job({ url: "big", size: big.length, reader: "src", ext: "src" }), deps);
		expect(o).toMatchObject({ ok: false, reason: "changing" });
		expect(seen).toEqual([]);
	});

	it("reports a source read that fails as the file's problem, not the reader's", async () => {
		const deps = {
			readers: [sourceReader([])],
			fetch: handler({}),
			source: (_u: string, size: number) =>
				rangeSource(
					() => {
						throw new ByteReadError("unreadable", "gone");
					},
					"u",
					size,
				),
			sourceMinBytes: 10,
		};
		expect(await runJob(job({ size: 5000, reader: "src", ext: "src" }), deps)).toMatchObject({
			ok: false,
			reason: "unreadable",
			fetchFailed: true,
		});
	});
});
