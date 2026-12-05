import { MAX_PASSES } from "../pool/budget";

/**
 * The files waiting to be read, in reading order, with what reading each one costs. Picking the next one
 * that fits the memory left is O(1): the files are kept in two lines in the same order, those that fit
 * beside any others (at most `lightMax`) and the rest, and the next pick is the earlier of the two heads
 * that fits. A file that does not fit stays at the head of its line until it does, passed by at most
 * `MAX_PASSES` later files (a crash suspect by none); then nothing is picked until it fits.
 */

/** `solo`: a crash suspect, read alone: nothing passes it. */
export type Queued = { id: number; cost: number; solo?: boolean };

type Entry = Queued & { order: number; passed: number };

export class ReadQueue {
	/** Each line with its next entry last. */
	private readonly light: Entry[] = [];
	private readonly heavy: Entry[] = [];
	/** The order of a file put back: before every other. */
	private front = 0;

	/** `files` in reading order. */
	constructor(
		files: readonly Queued[],
		private readonly lightMax: number,
	) {
		files.forEach((f, order) => this.line(f).push({ ...f, order, passed: 0 }));
		this.light.reverse();
		this.heavy.reverse();
	}

	/**
	 * The next file in order whose cost `fits`, else the next of the other line if it fits and the first may
	 * still be passed, else null. Files no longer `live` (read or changed meanwhile) are dropped on the way.
	 */
	take(fits: (cost: number) => boolean, live: (id: number) => boolean): Queued | null {
		const a = this.head(this.light, live);
		const b = this.head(this.heavy, live);
		const [first, second] = !a ? [b, undefined] : !b ? [a, undefined] : b.order < a.order ? [b, a] : [a, b];
		if (!first) return null;
		if (fits(first.cost)) return this.pop(first, a);
		if (!second || first.solo || first.passed >= MAX_PASSES || !fits(second.cost)) return null;
		first.passed++;
		return this.pop(second, a);
	}

	/** A file taken that waits after all: it is the next one again. */
	putBack(f: Queued): void {
		this.line(f).push({ ...f, order: --this.front, passed: 0 });
	}

	private pop(e: Entry, light: Entry | undefined): Queued {
		(e === light ? this.light : this.heavy).pop();
		return { id: e.id, cost: e.cost, ...(e.solo ? { solo: true } : {}) };
	}

	private line(f: Queued): Entry[] {
		return f.cost <= this.lightMax ? this.light : this.heavy;
	}

	private head(line: Entry[], live: (id: number) => boolean): Entry | undefined {
		while (line.length && !live((line.at(-1) as Entry).id)) line.pop();
		return line.at(-1);
	}
}
