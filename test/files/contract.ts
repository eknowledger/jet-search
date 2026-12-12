/**
 * The contract every file reader keeps, as a suite any reader's tests call: its goldens read; cut
 * short and corrupted (1,000 seeded corruptions per golden) it returns units or throws a ReadError,
 * nothing else, and never hangs; it keeps the limits it is given.
 */
import { expect, it } from "vitest";
import { budget } from "../budget";
import {
	DEFAULT_LIMITS,
	type FileReader,
	type FileReadResult,
	type ReadContext,
	ReadError,
} from "../../src/files/readers/types";

export type Golden = { name: string; ext: string; bytes: Uint8Array };

const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const ctxOf = (
	ext: string,
	over: Partial<ReadContext["limits"]> = {},
	deadline = performance.now() + 5000,
): ReadContext => ({
	limits: { ...DEFAULT_LIMITS, ...over },
	deadline,
	ext,
});

/** A read that ends in units or a ReadError; anything else fails the test. Returns the result or the error. */
const settle = async (reader: FileReader, bytes: Uint8Array, ctx: ReadContext): Promise<FileReadResult | ReadError> => {
	try {
		const r = await reader.read(bytes, ctx);
		expect(Array.isArray(r.units)).toBe(true);
		for (const u of r.units) {
			expect(Number.isInteger(u.n) && u.n >= 0).toBe(true);
			expect(typeof u.text).toBe("string");
			expect(typeof u.label).toBe("string");
		}
		return r;
	} catch (e) {
		if (!(e instanceof ReadError)) throw new Error(`${reader.id} threw ${String(e)} (not a ReadError)`);
		return e;
	}
};

/** One corruption of the bytes: a flipped byte, a deleted or inserted run, or a copied slice. */
const corrupt = (b: Uint8Array, r: () => number): Uint8Array => {
	const out = Array.from(b);
	const n = 1 + Math.floor(r() * 4);
	for (let k = 0; k < n; k++) {
		const at = Math.floor(r() * Math.max(1, out.length));
		const kind = Math.floor(r() * 4);
		if (kind === 0 && out.length) out[at] = Math.floor(r() * 256);
		else if (kind === 1) out.splice(at, 1 + Math.floor(r() * 16));
		else if (kind === 2)
			out.splice(at, 0, ...Array.from({ length: 1 + Math.floor(r() * 16) }, () => Math.floor(r() * 256)));
		else out.splice(at, 0, ...out.slice(Math.floor(r() * out.length), Math.floor(r() * out.length) + 32));
	}
	return Uint8Array.from(out);
};

export const readerContract = (reader: FileReader, goldens: readonly Golden[], corruptions = 1000): void => {
	it(`${reader.id}: reads its goldens`, async () => {
		for (const g of goldens) {
			const r = await settle(reader, g.bytes, ctxOf(g.ext));
			expect(r, g.name).not.toBeInstanceOf(ReadError);
		}
	});

	it(`${reader.id}: cut short, it reads or fails cleanly`, async () => {
		for (const g of goldens)
			for (let k = 1; k <= 24; k++) {
				const cut = g.bytes.subarray(0, Math.floor((g.bytes.length * k) / 25));
				const t = performance.now();
				await settle(reader, cut, ctxOf(g.ext));
				expect(performance.now() - t).toBeLessThan(budget(1000));
			}
	});

	it(`${reader.id}: corrupted ${corruptions} ways per golden, it reads or fails cleanly, never hangs`, async () => {
		for (const [i, g] of goldens.entries()) {
			const r = rng(1000 + i);
			for (let k = 0; k < corruptions; k++) {
				const t = performance.now();
				await settle(reader, corrupt(g.bytes, r), ctxOf(g.ext));
				expect(performance.now() - t).toBeLessThan(budget(1000));
			}
		}
		// The encoding detector runs on every corrupted copy that is no longer UTF-8: a few ms each.
	}, 60_000);

	it(`${reader.id}: keeps the limits it is given`, async () => {
		for (const g of goldens) {
			const big = await settle(reader, g.bytes, ctxOf(g.ext, { maxInputBytes: Math.max(0, g.bytes.length - 1) }));
			expect(big instanceof ReadError ? big.code : "read").toBe("limit");
			const few = await settle(reader, g.bytes, ctxOf(g.ext, { maxUnits: 1 }));
			if (!(few instanceof ReadError)) expect(few.units.filter((u) => u.n > 0).length).toBeLessThanOrEqual(1);
			const short = await settle(reader, g.bytes, ctxOf(g.ext, { maxOutputChars: 40 }));
			if (!(short instanceof ReadError)) {
				// Every character returned counts: meta units and extra text too.
				const chars = short.units.reduce((a, u) => a + u.text.length + (u.extra?.length ?? 0), 0);
				expect(chars).toBeLessThanOrEqual(40);
			}
			const late = await settle(reader, g.bytes, ctxOf(g.ext, {}, performance.now() - 1));
			if (late instanceof ReadError) expect(["timeout", "limit"]).toContain(late.code);
			else expect(late.flags).toContain("truncated");
		}
	});
};
