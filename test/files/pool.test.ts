import { describe, expect, it } from "vitest";
import { limitsFor, MB, RETRY_TIME_MS, sizeLimit } from "../../src/files/pool/budget";
import { ByteReadError, type FetchLike, readRange, readWhole } from "../../src/files/pool/bytes";
import { clampResult, runJob } from "../../src/files/pool/extract";
import { inProcessWorker } from "../../src/files/pool/local";
import { ExtractionPool, poolSize, type PoolWorkerLike, type Timers } from "../../src/files/pool/pool";
import type { ExtractJob, ExtractOutcome, PoolMessage, PoolRequest } from "../../src/files/pool/protocol";
import { reasonOfReadError, stateOfReason } from "../../src/files/pool/reasons";
import { defaultRegistry } from "../../src/files/readers/registry";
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
		// No limit, or Index anyway: still no more than one buffer holds.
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
	return { t, now: () => now, advance };
};

type Script = (job: ExtractJob, say: (m: PoolMessage) => void) => void;

/** Workers whose behaviour per job a test writes; they record what happened to them. */
const fleet = (script: Script) => {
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
		const f = fleet(() => {});
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now });
		expect(await p.readers()).toEqual([{ id: "text", version: 1, exts: ["txt"] }]);
		expect(f.made).toHaveLength(1);
	});

	it("reads up to its size at once and queues the rest", async () => {
		const c = clock();
		const held: Array<() => void> = [];
		const f = fleet((j, say) => held.push(() => done(j, say)));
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

	it("stops a worker that runs past the time budget, reports a timeout and starts a new one", async () => {
		const c = clock();
		const f = fleet((j, say) => {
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
		const f = fleet((j, say) => say({ type: "beat", id: j.id, units: 3, bytes: 10 }));
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now, stallMs: 1000 });
		const o = p.extract({ ...spec(), limits: { ...DEFAULT_LIMITS, timeMs: 60_000 } });
		c.advance(1300);
		expect(await o).toMatchObject({ ok: false, reason: "timeout", message: "stopped beating", killed: true });
	});

	it("reports a worker that dies as a crash of the file it was reading", async () => {
		const c = clock();
		const f = fleet(() => {});
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now });
		await p.readers();
		const o = p.extract(spec());
		f.made[0]?.crash();
		expect(await o).toMatchObject({ ok: false, reason: "crashed", killed: true });
		expect(p.stats()).toMatchObject({ crashes: 1, workers: 0 });
	});

	it("replaces a worker after its quota, after a big file and after a failed read", async () => {
		const c = clock();
		const f = fleet((j, say) =>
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
		const f = fleet((j, say) => held.push(() => done(j, say)));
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

	it("starts no new file while held (a query came), and goes on when quiet", async () => {
		const c = clock();
		const f = fleet((j, say) => done(j, say));
		const p = new ExtractionPool({ spawn: f.spawn, timers: c.t, now: c.now });
		p.hold(150);
		let got = false;
		const o = p.extract(spec()).then((x) => ((got = true), x));
		await flush();
		expect(got).toBe(false);
		c.advance(100);
		p.hold(150);
		c.advance(100);
		await flush();
		expect(got).toBe(false);
		c.advance(60);
		expect((await o).ok).toBe(true);
	});

	it("gives up when workers cannot start at all, so nothing waits for ever", async () => {
		const c = clock();
		const spawn = (): PoolWorkerLike => {
			const w: PoolWorkerLike = { onmessage: null, onerror: null, postMessage() {}, terminate() {} };
			queueMicrotask(() => w.onerror?.(new Error("no workers")));
			return w;
		};
		const p = new ExtractionPool({ spawn, timers: c.t, now: c.now });
		await expect(p.readers()).rejects.toThrow(/cannot start/);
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
