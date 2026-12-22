/**
 * One callback in a task of its own, queued behind what the page already has waiting, however often it is
 * asked for before then: at most one waits. It never runs in the code that asks for it, so a keystroke's
 * handler, and what it draws, are done first. It is posted through a channel of its own, not a timer, which
 * a hidden window slows to a second, and not a frame, which waits for the screen. Asked for while it runs, it
 * runs again in a task after.
 */
export class NextTask {
	/** Made at the first request and kept; let go when closed. */
	private ch: MessageChannel | null = null;
	private closed = false;
	/** The request that waits (its number; null: none). A message for another one is a cancelled request's. */
	private waiting: number | null = null;
	private n = 0;

	constructor(private readonly run: () => void) {}

	get pending(): boolean {
		return this.waiting !== null;
	}

	request(): void {
		if (this.waiting !== null || this.closed) return;
		this.waiting = ++this.n;
		(this.ch ??= this.open()).port2.postMessage(this.waiting);
	}

	/** The task asked for does not run (its message, still on its way, finds nothing to do). */
	cancel(): void {
		this.waiting = null;
	}

	/** Nothing more runs, and the channel is let go: a later request asks for nothing. */
	close(): void {
		this.closed = true;
		this.waiting = null;
		this.ch?.port1.close();
		this.ch?.port2.close();
		this.ch = null;
	}

	private open(): MessageChannel {
		const ch = new MessageChannel();
		ch.port1.onmessage = (e: MessageEvent<number>) => {
			if (e.data !== this.waiting) return;
			this.waiting = null;
			this.run();
		};
		return ch;
	}
}
