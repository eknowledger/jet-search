import { vi } from "vitest";

/**
 * The window's animation frames, run only when a test says so: `frame()` runs the callbacks asked for before
 * it (those they ask for wait for the next frame). `restore()` gives the window its own frames back.
 */
export const fakeFrames = (win: Window = window) => {
	let next = 1;
	const queue = new Map<number, FrameRequestCallback>();
	const ask = vi.spyOn(win, "requestAnimationFrame").mockImplementation((cb) => {
		queue.set(next, cb);
		return next++;
	});
	const cancel = vi.spyOn(win, "cancelAnimationFrame").mockImplementation((id) => {
		queue.delete(id);
	});
	return {
		/** Frames asked for and not yet run or cancelled. */
		pending: (): number => queue.size,
		/** Frames asked for so far, run or not. */
		asked: (): number => ask.mock.calls.length,
		frame(): void {
			const now = [...queue.values()];
			queue.clear();
			for (const cb of now) cb(performance.now());
		},
		restore(): void {
			ask.mockRestore();
			cancel.mockRestore();
		},
	};
};
