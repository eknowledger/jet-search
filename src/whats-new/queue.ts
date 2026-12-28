/**
 * What's new's downloads, a few at a time: a file waits for its turn, and the files of the page on screen can go
 * ahead of those waiting. Stopped (its window closed), it starts nothing more.
 */
export class Queue {
	private running = 0;
	private stopped = false;
	/** Each `first` call's files, ahead of those of an earlier call: a higher number goes first. */
	private readonly ahead = new Map<string, number>();
	private calls = 0;
	private readonly waiting: { key: string; start: (go: boolean) => void }[] = [];

	constructor(private readonly max: number) {}

	/** Resolves true when it is `key`'s turn, which then ends with `give`; false when the queue was stopped. */
	take(key: string): Promise<boolean> {
		if (this.stopped) return Promise.resolve(false);
		if (this.running < this.max) {
			this.running++;
			return Promise.resolve(true);
		}
		return new Promise((start) => {
			// After every one waiting that goes before it, so files asked for together keep their order.
			const p = this.rank(key);
			const at = this.waiting.findIndex((w) => this.rank(w.key) < p);
			this.waiting.splice(at < 0 ? this.waiting.length : at, 0, { key, start });
		});
	}

	/** A turn ends: the next one waiting starts in its place. */
	give(): void {
		const next = this.waiting.shift();
		if (next) next.start(true);
		else this.running = Math.max(0, this.running - 1);
	}

	/**
	 * These go ahead of every other one waiting, in this order, and of those a later `take` asks for; a later
	 * `first` goes ahead of this one.
	 */
	first(keys: readonly string[]): void {
		const call = ++this.calls;
		// Fewer than a million files a call: the place in the call stays inside the call's own range.
		keys.forEach((k, i) => this.ahead.set(k, call * 1_000_000 - i));
		// A stable sort: those not named keep their order.
		this.waiting.sort((a, b) => this.rank(b.key) - this.rank(a.key));
	}

	/** Nothing more starts; those waiting are told. Turns already running end as they do. */
	stop(): void {
		this.stopped = true;
		for (const w of this.waiting.splice(0)) w.start(false);
	}

	private rank(key: string): number {
		return this.ahead.get(key) ?? 0;
	}
}
