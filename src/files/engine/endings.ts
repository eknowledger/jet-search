import { reverseUnits } from "../../engine/terms";
import { U16 } from "./bytes";
import { sortedOrder } from "./steps";

/**
 * A merge's endings: the merged terms a lookup by ending can find, gathered reversed (as \`reverse\` does)
 * as the merge writes them, then sorted by those reversed units. Sorting them with a radix sort over the
 * units costs less than merging the parts' sorted endings, which compares every ending at least once
 * and, at the reversed spellings' long shared beginnings, reads far into them. Pure.
 */

/** A merge's endings, gathered in the order of the merged terms. */
export class EndingRun {
	/** How many are gathered. */
	count = 0;
	/** Per ending: the merged term's position, and its reversed units in \`pool\` from \`from\`, \`lengths\` long. */
	private ids: Uint32Array;
	private from: Uint32Array;
	private lengths: Uint32Array;
	private readonly pool = new U16();

	/** For up to \`capacity\` endings (more grow the lists). */
	constructor(capacity: number) {
		this.ids = new Uint32Array(Math.max(16, capacity));
		this.from = new Uint32Array(this.ids.length);
		this.lengths = new Uint32Array(this.ids.length);
	}

	/** The term \`units[0, length)\`, merged at position \`id\`, reversed by code point (as \`reverse\` does). */
	add(id: number, units: Uint16Array, length: number): void {
		if (this.count === this.ids.length) this.grow();
		const pool = this.pool;
		pool.reserve(length);
		const start = pool.n;
		pool.n = reverseUnits(units, 0, length, pool.a, start);
		this.ids[this.count] = id;
		this.from[this.count] = start;
		this.lengths[this.count] = length;
		this.count++;
	}

	/** The merged positions, sorted by the reversed terms, in steps of about \`chunk\` units looked at. */
	*sorted(chunk: number): Generator<void, Uint32Array> {
		const n = this.count;
		const starts = this.from.subarray(0, n);
		const ends = new Uint32Array(n);
		for (let j = 0; j < n; j++) ends[j] = (starts[j] as number) + (this.lengths[j] as number);
		const order = yield* sortedOrder({ units: this.pool.a, starts, ends }, chunk);
		const out = new Uint32Array(n);
		for (let k = 0; k < n; k++) out[k] = this.ids[order[k] as number] as number;
		return out;
	}

	private grow(): void {
		const more = (a: Uint32Array): Uint32Array => {
			const next = new Uint32Array(a.length * 2);
			next.set(a);
			return next;
		};
		this.ids = more(this.ids);
		this.from = more(this.from);
		this.lengths = more(this.lengths);
	}
}
