/**
 * The files waiting to be read, in reading order, with what reading each one costs. Picking the next one
 * that fits the memory left is O(1): the files are kept in two lines in the same order, those that fit
 * beside any others (at most `lightMax`) and the rest, and the next pick is the earlier of the two heads
 * that fits. A file that does not fit stays at the head of its line until it does.
 */

export type Queued = { id: number; cost: number };

type Entry = Queued & { order: number };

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
		files.forEach((f, order) => this.line(f).push({ ...f, order }));
		this.light.reverse();
		this.heavy.reverse();
	}

	/**
	 * The next file in order whose cost `fits`, else the next of the other line if it fits, else null.
	 * Files no longer `live` (read or changed meanwhile) are dropped on the way.
	 */
	take(fits: (cost: number) => boolean, live: (id: number) => boolean): Queued | null {
		const a = this.head(this.light, live);
		const b = this.head(this.heavy, live);
		const [first, second] = a && b && b.order < a.order ? [b, a] : [a, b];
		for (const e of [first, second]) {
			if (!e || !fits(e.cost)) continue;
			(e === a ? this.light : this.heavy).pop();
			return { id: e.id, cost: e.cost };
		}
		return null;
	}

	/** A file taken that waits after all: it is the next one again. */
	putBack(f: Queued): void {
		this.line(f).push({ ...f, order: --this.front });
	}

	private line(f: Queued): Entry[] {
		return f.cost <= this.lightMax ? this.light : this.heavy;
	}

	private head(line: Entry[], live: (id: number) => boolean): Entry | undefined {
		while (line.length && !live((line.at(-1) as Entry).id)) line.pop();
		return line.at(-1);
	}
}
