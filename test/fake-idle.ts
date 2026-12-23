import { vi } from "vitest";

/**
 * A window's frames, idle time, timers and clock, run only when a test says so: `frame()` runs the frame callbacks
 * asked for before it, `idle()` the idle callbacks and the timers that are due, and `advance(ms)` moves the clock,
 * running the idle callbacks whose timeout has passed and the timers that come due. `install()` puts them on the
 * page's own window (restored by `restore()`), its timers too with `{ timers: true }`; `win` is a window of its
 * own, as a popout's.
 */
export const fakeIdle = () => {
	let t = 0;
	let next = 1;
	const frames = new Map<number, FrameRequestCallback>();
	const idles = new Map<number, { cb: () => void; at: number }>();
	const timers = new Map<number, { cb: () => void; at: number }>();
	let asked = { frames: 0, idles: 0, timers: 0 };
	const win = {
		performance: { now: (): number => t },
		requestAnimationFrame: (cb: FrameRequestCallback): number => {
			asked.frames++;
			frames.set(next, cb);
			return next++;
		},
		cancelAnimationFrame: (id: number): void => void frames.delete(id),
		requestIdleCallback: (cb: () => void, o?: { timeout?: number }): number => {
			asked.idles++;
			idles.set(next, { cb, at: o?.timeout ? t + o.timeout : Infinity });
			return next++;
		},
		cancelIdleCallback: (id: number): void => void idles.delete(id),
		setTimeout: (cb: () => void, ms = 0): number => {
			asked.timers++;
			timers.set(next, { cb, at: t + ms });
			return next++;
		},
		clearTimeout: (id: number): void => void timers.delete(id),
	};
	const run = <T extends { cb: () => void }>(m: Map<number, T>, only: (x: T) => boolean): void => {
		const now = [...m.entries()].filter(([, x]) => only(x));
		for (const [id] of now) m.delete(id);
		for (const [, x] of now) x.cb();
	};
	const spies: { mockRestore(): void }[] = [];
	const added: (() => void)[] = [];
	return {
		win,
		/** Callbacks asked for and not yet run or cancelled (timers counted with the idle callbacks). */
		pending: (): { frames: number; idles: number } => ({ frames: frames.size, idles: idles.size + timers.size }),
		/** Timers set and not yet run or cleared. */
		timers: (): number => timers.size,
		/** Callbacks asked for so far. */
		asked: () => ({ ...asked }),
		frame(): void {
			const now = [...frames.entries()];
			frames.clear();
			for (const [, cb] of now) cb(t);
		},
		idle(): void {
			run(idles, () => true);
			run(timers, (x) => x.at <= t);
		},
		advance(ms: number): void {
			t += ms;
			run(idles, (x) => x.at <= t);
			run(timers, (x) => x.at <= t);
		},
		/** A frame, then the window's idle time, as many times as anything waits that is due (at most `n`). */
		settle(n = 5): void {
			const due = (): boolean => [...timers.values()].some((x) => x.at <= t);
			for (let i = 0; i < n && (frames.size || idles.size || due()); i++) {
				this.frame();
				this.idle();
			}
		},
		/** On the page's own window; its timers too with `timers`. */
		install(w: Window = window, o: { timers?: boolean } = {}): void {
			const on = w as unknown as Record<string, unknown>;
			const keys: (keyof typeof win)[] = [
				"requestAnimationFrame",
				"cancelAnimationFrame",
				"requestIdleCallback",
				"cancelIdleCallback",
				...(o.timers ? (["setTimeout", "clearTimeout"] as const) : []),
			];
			for (const k of keys) {
				// A window without it (the test page has no idle callbacks) gets it, and loses it again on restore.
				if (!(k in on)) {
					on[k] = () => 0;
					added.push(() => delete on[k]);
				}
				spies.push(vi.spyOn(on as never, k as never).mockImplementation(win[k] as never));
			}
			spies.push(vi.spyOn(w.performance, "now").mockImplementation(win.performance.now));
		},
		restore(): void {
			for (const s of spies.splice(0)) s.mockRestore();
			for (const undo of added.splice(0)) undo();
			asked = { frames: 0, idles: 0, timers: 0 };
		},
	};
};
