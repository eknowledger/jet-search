import { vi } from "vitest";

/**
 * A window's frames, idle time and clock, run only when a test says so: `frame()` runs the frame callbacks asked
 * for before it, `idle()` the idle callbacks (and the timers, as a window without idle callbacks uses them), and
 * `advance(ms)` moves the clock, running an idle callback whose timeout has passed. `install()` puts them on the
 * page's own window (restored by `restore()`); `win` is a window of its own, as a popout's.
 */
export const fakeIdle = () => {
	let t = 0;
	let next = 1;
	const frames = new Map<number, FrameRequestCallback>();
	const idles = new Map<number, { cb: () => void; at: number }>();
	const timers = new Map<number, () => void>();
	let asked = { frames: 0, idles: 0 };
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
		setTimeout: (cb: () => void): number => {
			timers.set(next, cb);
			return next++;
		},
		clearTimeout: (id: number): void => void timers.delete(id),
	};
	const run = <T>(m: Map<number, T>, f: (x: T) => void, only?: (x: T) => boolean): void => {
		const now = [...m.entries()].filter(([, x]) => !only || only(x));
		for (const [id] of now) m.delete(id);
		for (const [, x] of now) f(x);
	};
	const spies: { mockRestore(): void }[] = [];
	const added: (() => void)[] = [];
	return {
		win,
		/** Callbacks asked for and not yet run or cancelled. */
		pending: (): { frames: number; idles: number } => ({ frames: frames.size, idles: idles.size + timers.size }),
		/** Callbacks asked for so far. */
		asked: () => ({ ...asked }),
		frame(): void {
			run(frames, (cb) => cb(t));
		},
		idle(): void {
			run(idles, (x) => x.cb());
			run(timers, (cb) => cb());
		},
		advance(ms: number): void {
			t += ms;
			run(
				idles,
				(x) => x.cb(),
				(x) => x.at <= t,
			);
		},
		/** A frame, then the window's idle time, as many times as anything waits (at most `n`). */
		settle(n = 5): void {
			for (let i = 0; i < n && (frames.size || idles.size || timers.size); i++) {
				this.frame();
				this.idle();
			}
		},
		/** On the page's own window. */
		install(w: Window = window): void {
			const on = w as unknown as Record<string, unknown>;
			for (const k of [
				"requestAnimationFrame",
				"cancelAnimationFrame",
				"requestIdleCallback",
				"cancelIdleCallback",
			] as const) {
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
			asked = { frames: 0, idles: 0 };
		},
	};
};
