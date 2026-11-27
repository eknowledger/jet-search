/**
 * Limits for untrusted input. One budget is made per document and handed down to every part of a reader:
 * a deadline, a total of decoded bytes, a cap per entry, a cap on entries, an expansion ratio, a nesting depth
 * and a cap on emitted text. Nothing here loops: every reader loop calls `tick()` (cheap, looks at the clock
 * every 256 calls) or `charge(n)`.
 */

import { DEFAULT_LIMITS, type ReadContext } from "../types";

export type LimitCode = "time" | "bytes" | "entry" | "ratio" | "entries" | "depth" | "text";

export class LimitError extends Error {
	readonly code: LimitCode;
	constructor(code: LimitCode, message?: string) {
		super(message ?? `limit: ${code}`);
		this.code = code;
		this.name = "LimitError";
	}
}

export type BudgetLimits = {
	/** Wall-clock budget, in milliseconds from the budget's creation. */
	ms: number;
	/** Bytes decoded or inflated for the whole document. */
	totalBytes: number;
	/** Bytes of one stream, entry or attachment. */
	entryBytes: number;
	/** Directory entries, MIME parts, sheets, record groups. */
	maxEntries: number;
	/** Decoded size against stored size, for compressed data. */
	maxRatio: number;
	/** Nesting of records, MIME parts, forwarded messages. */
	maxDepth: number;
	/** Characters of text a reader may emit. */
	textBytes: number;
};

export const DEFAULT_BUDGET: BudgetLimits = {
	ms: 15000,
	totalBytes: 512 << 20,
	entryBytes: 256 << 20,
	maxEntries: 100000,
	maxRatio: 1000,
	maxDepth: 32,
	textBytes: 64 << 20,
};

export type Budget = {
	readonly L: BudgetLimits;
	tick(): void;
	check(): void;
	charge(n: number): void;
	entry(n: number): void;
	ratio(out: number, stored: number): void;
	count(): void;
	depth(d: number): void;
	/** Counts emitted text; false once the text cap is passed (the caller stops). */
	emit(s: string): boolean;
	readonly used: number;
	readonly entriesSeen: number;
	readonly elapsed: number;
};

const now = (): number => performance.now();

export const makeBudget = (over: Partial<BudgetLimits> = {}, shared?: Inflated): Budget => {
	const L: BudgetLimits = { ...DEFAULT_BUDGET, ...over };
	const t0 = now();
	let used = 0;
	let ticks = 0;
	let entries = 0;
	let text = 0;
	const budget: Budget = {
		L,
		tick() {
			if ((++ticks & 255) === 0 && now() - t0 > L.ms) throw new LimitError("time", "time budget exceeded");
		},
		check() {
			if (now() - t0 > L.ms) throw new LimitError("time", "time budget exceeded");
		},
		charge(n: number) {
			used += n;
			if (used > L.totalBytes) throw new LimitError("bytes", "total byte budget exceeded");
			if (shared) chargeInflated(shared, n);
			budget.tick();
		},
		entry(n: number) {
			if (n > L.entryBytes) throw new LimitError("entry", "entry too large");
		},
		ratio(out: number, stored: number) {
			if (stored > 0 && out / stored > L.maxRatio && out > 1 << 20)
				throw new LimitError("ratio", "expansion ratio too high");
		},
		count() {
			if (++entries > L.maxEntries) throw new LimitError("entries", "too many entries");
		},
		depth(d: number) {
			if (d > L.maxDepth) throw new LimitError("depth", "nesting too deep");
		},
		emit(s: string) {
			text += s.length;
			return text <= L.textBytes;
		},
		get used() {
			return used;
		},
		get entriesSeen() {
			return entries;
		},
		get elapsed() {
			return now() - t0;
		},
	};
	return budget;
};

/** Milliseconds left before the context's deadline (never negative). */
export const msLeft = (ctx: ReadContext): number => Math.max(0, ctx.deadline - now());

/** The budget a reader gets from its context: the deadline, the inflate cap and the output cap. */
/**
 * The bytes decompressed or decoded for one file, shared by everything that reads it: the zip, its embedded
 * documents (at any depth), their pictures, the compound-file and LZ decoders. Never above `max`.
 */
export type Inflated = { used: number; readonly max: number };

const INFLATED = new WeakMap<ReadContext, Inflated>();

/** The file's shared counter; a context read on its own gets a new one at its maxInflatedBytes. */
export const inflatedFor = (ctx: ReadContext): Inflated => {
	let c = INFLATED.get(ctx);
	if (!c) {
		c = { used: 0, max: ctx.limits.maxInflatedBytes };
		INFLATED.set(ctx, c);
	}
	return c;
};

/** A context for a document read from inside another one: it charges the outer file's counter. */
export const linkContext = (child: ReadContext, parent: ReadContext): void => {
	INFLATED.set(child, inflatedFor(parent));
};

/** Charges `n` decompressed bytes; throws a "bytes" `LimitError` past the shared cap. */
export const chargeInflated = (c: Inflated, n: number): void => {
	c.used += n;
	if (c.used > c.max) throw new LimitError("bytes", "inflate budget of the file exceeded");
};

export const budgetFor = (ctx: ReadContext): Budget => {
	const lim = ctx.limits;
	const shared = inflatedFor(ctx);
	return makeBudget(
		{
			ms: msLeft(ctx),
			totalBytes: lim.maxInflatedBytes,
			entryBytes: Math.min(DEFAULT_BUDGET.entryBytes, lim.maxInflatedBytes),
			textBytes: lim.maxOutputChars,
		},
		shared,
	);
};

/** A context for callers that have none (tests, tools): default limits and a deadline `timeMs` from now. */
export const makeContext = (ext: string, over: Partial<ReadContext> = {}): ReadContext => {
	const limits = { ...DEFAULT_LIMITS, ...over.limits };
	return { ext, limits, deadline: over.deadline ?? now() + limits.timeMs, onUnit: over.onUnit };
};
