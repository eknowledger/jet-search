import { reverseUnits } from "../../engine/terms";
import { U16 } from "./bytes";
import { packEndings, type PackedEndings } from "./dict";
import { mergeSortedSteps } from "./steps";

/**
 * A merge's endings: the merged terms a lookup by ending can find, gathered reversed (as `reverse` does)
 * as the merge writes them. Each part's endings are sorted already: they are merged by those reversed
 * units, at a third of what sorting them again costs. Pure.
 */

/** A merge's endings, gathered in the order of the merged terms. */
export class EndingRun {
	/** How many are gathered. */
	count = 0;
	/** Per ending: the merged term's position, and its reversed units in `pool`, from `starts` to `ends`. */
	private ids: Uint32Array;
	private starts: Uint32Array;
	private ends: Uint32Array;
	private readonly pool = new U16();

	/** For up to `capacity` endings (more grow the lists). */
	constructor(capacity: number) {
		this.ids = new Uint32Array(Math.max(16, capacity));
		this.starts = new Uint32Array(this.ids.length);
		this.ends = new Uint32Array(this.ids.length);
	}

	/**
	 * The term `units[0, length)`, merged at position `id`, reversed by code point (as `reverse` does).
	 * Returns its index among the endings.
	 */
	add(id: number, units: Uint16Array, length: number): number {
		if (this.count === this.ids.length) this.grow();
		const pool = this.pool;
		pool.reserve(length);
		const start = pool.n;
		pool.n = reverseUnits(units, 0, length, pool.a, start);
		this.ids[this.count] = id;
		this.starts[this.count] = start;
		this.ends[this.count] = pool.n;
		return this.count++;
	}

	/**
	 * The endings in the order of their reversed terms, from each part's endings in that order (as indices
	 * here), packed as a dictionary of `size` terms stores them, in steps of about `chunk` endings.
	 */
	*packed(parts: readonly Int32Array[], size: number, chunk: number): Generator<void, PackedEndings> {
		const n = this.count;
		const keys = { units: this.pool.a, starts: this.starts.subarray(0, n), ends: this.ends.subarray(0, n) };
		const order = yield* mergeSortedSteps(keys, parts, chunk);
		return yield* packEndings(keys, this.ids, order, size, chunk);
	}

	private grow(): void {
		const more = (a: Uint32Array): Uint32Array => {
			const next = new Uint32Array(a.length * 2);
			next.set(a);
			return next;
		};
		this.ids = more(this.ids);
		this.starts = more(this.starts);
		this.ends = more(this.ends);
	}
}
