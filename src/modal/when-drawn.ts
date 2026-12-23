/** What waiting for a window needs of it (the one the element is in: it may be a popout). */
export type DrawnWindow = Pick<
	Window,
	"requestAnimationFrame" | "cancelAnimationFrame" | "setTimeout" | "clearTimeout" | "performance"
> & {
	requestIdleCallback?: (run: () => void, o: { timeout: number }) => number;
	cancelIdleCallback?: (id: number) => void;
};

/**
 * One callback once the window has drawn what it was drawing and nothing else waits: after the next frame, in
 * the window's idle time (a task after the frame where there is none). Something drawn while it waits
 * (`again`) starts the wait over, so it comes after that is on screen too; it still runs at most `bound` ms
 * after it was first asked for. However often it is asked for, one waits. Asked for while it runs, it waits
 * again, from the next frame. It knows only what is drawn while it waits: a change drawn after it ran (a
 * search's first answer held back a few ms) comes after it.
 */
export class WhenDrawn {
	private frame = 0;
	private idle = 0;
	/** The idle moment is a timer's (a window without idle callbacks): cleared as one. */
	private timer = false;
	/** Since when it waits (null: it does not). */
	private since: number | null = null;
	private closed = false;

	constructor(
		private readonly win: DrawnWindow,
		private readonly run: () => void,
		private readonly bound = 150,
	) {}

	get pending(): boolean {
		return this.since !== null;
	}

	request(): void {
		if (this.since !== null || this.closed) return;
		this.since = this.win.performance.now();
		this.arm();
	}

	/**
	 * Something was drawn while it waits: it waits for that frame, and for the idle time after it. A frame still
	 * to come draws it anyway; once the bound has passed, nothing holds it back any more.
	 */
	again(): void {
		if (this.since === null || this.frame) return;
		if (this.win.performance.now() - this.since >= this.bound) return;
		this.stop();
		this.arm();
	}

	cancel(): void {
		this.since = null;
		this.stop();
	}

	/** Nothing waits or runs any more, and nothing is asked for again. */
	close(): void {
		this.closed = true;
		this.cancel();
	}

	private arm(): void {
		this.frame = this.win.requestAnimationFrame(() => {
			this.frame = 0;
			const w = this.win;
			// A timeout of 0 would be none.
			const timeout = Math.max(1, (this.since ?? 0) + this.bound - w.performance.now());
			this.timer = !w.requestIdleCallback;
			this.idle = w.requestIdleCallback
				? w.requestIdleCallback(this.fire, { timeout })
				: w.setTimeout(this.fire, 0);
		});
	}

	private readonly fire = (): void => {
		this.idle = 0;
		this.since = null;
		this.run();
	};

	private stop(): void {
		if (this.frame) this.win.cancelAnimationFrame(this.frame);
		if (this.idle) {
			if (this.timer) this.win.clearTimeout(this.idle);
			else this.win.cancelIdleCallback?.(this.idle);
		}
		this.frame = 0;
		this.idle = 0;
	}
}
