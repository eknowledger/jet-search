import { beforeEach, describe, expect, it } from "vitest";
import { WhenDrawn } from "../src/modal/when-drawn";
import { fakeIdle } from "./fake-idle";

describe("one callback once the window has drawn and is idle", () => {
	let w: ReturnType<typeof fakeIdle>;
	beforeEach(() => (w = fakeIdle()));
	const make = (run: () => void, bound = 150) => new WhenDrawn(w.win as never, run, bound);

	it("runs after the next frame, in the window's idle time, never in the code that asks", () => {
		let runs = 0;
		const d = make(() => runs++);
		d.request();
		expect(runs).toBe(0);
		w.idle();
		// Nothing before a frame is drawn.
		expect(runs).toBe(0);
		w.frame();
		expect(runs).toBe(0);
		w.idle();
		expect(runs).toBe(1);
		expect(d.pending).toBe(false);
	});

	it("asked for many times before then: one wait, one run", () => {
		let runs = 0;
		const d = make(() => runs++);
		d.request();
		d.request();
		d.request();
		expect(w.asked().frames).toBe(1);
		w.settle();
		expect(runs).toBe(1);
	});

	it("something drawn while it waits starts the wait over: it runs after that is drawn", () => {
		let runs = 0;
		const d = make(() => runs++);
		d.request();
		w.frame();
		// The list is drawn again before the idle moment: wait for its frame.
		d.again();
		w.idle();
		expect(runs).toBe(0);
		w.frame();
		w.idle();
		expect(runs).toBe(1);
	});

	it("drawn again with nothing waiting: nothing is asked for", () => {
		const d = make(() => {});
		d.again();
		expect(w.asked()).toEqual({ frames: 0, idles: 0, timers: 0 });
	});

	it("waits at most its bound from when it was first asked for, however often it starts over", () => {
		let runs = 0;
		const d = make(() => runs++, 150);
		d.request();
		for (let i = 0; i < 4; i++) {
			w.frame();
			w.advance(30);
			d.again();
		}
		expect(runs).toBe(0);
		w.frame();
		// 120 ms gone: the idle moment may wait 30 ms more, no longer.
		w.advance(29);
		expect(runs).toBe(0);
		w.advance(1);
		expect(runs).toBe(1);
	});

	it("drawn again once its bound has passed: no longer starts over, so a list drawn every frame cannot hold it back", () => {
		let runs = 0;
		const d = make(() => runs++, 150);
		d.request();
		// The list is drawn again in every frame, before any idle moment comes.
		for (let i = 0; i < 20 && !runs; i++) {
			w.frame();
			d.again();
			w.advance(16);
		}
		expect(runs).toBe(1);
		expect(w.win.performance.now()).toBeLessThanOrEqual(150 + 32);
	});

	it("drawn again while its frame has not come yet: that frame draws it too, nothing more is asked for", () => {
		const d = make(() => {});
		d.request();
		d.again();
		d.again();
		expect(w.asked().frames).toBe(1);
		expect(w.pending().frames).toBe(1);
	});

	it("cancelled: does not run, and can be asked for again", () => {
		let runs = 0;
		const d = make(() => runs++);
		d.request();
		w.frame();
		d.cancel();
		expect(d.pending).toBe(false);
		expect(w.pending()).toEqual({ frames: 0, idles: 0 });
		w.settle();
		expect(runs).toBe(0);
		d.request();
		w.settle();
		expect(runs).toBe(1);
	});

	it("asked for again while it runs: runs again after the next frame", () => {
		let runs = 0;
		const d = make(() => {
			if (++runs === 1) d.request();
		});
		d.request();
		w.frame();
		w.idle();
		expect(runs).toBe(1);
		expect(d.pending).toBe(true);
		w.idle();
		expect(runs).toBe(1);
		w.frame();
		w.idle();
		expect(runs).toBe(2);
	});

	it("closed: nothing waits, nothing runs, and nothing is asked for again", () => {
		let runs = 0;
		const d = make(() => runs++);
		d.request();
		w.frame();
		d.close();
		expect(w.pending()).toEqual({ frames: 0, idles: 0 });
		d.request();
		d.again();
		w.settle();
		expect(runs).toBe(0);
		expect(w.asked().frames).toBe(1);
	});

	it("a window without idle callbacks: a task after the frame instead", () => {
		let runs = 0;
		const { requestIdleCallback: _r, cancelIdleCallback: _c, ...plain } = w.win;
		const d = new WhenDrawn(plain as never, () => runs++);
		d.request();
		w.frame();
		expect(w.pending().idles).toBe(1);
		w.idle();
		expect(runs).toBe(1);
		// Cancelled while that task waits: the timer is cleared.
		d.request();
		w.frame();
		d.cancel();
		expect(w.pending()).toEqual({ frames: 0, idles: 0 });
		w.idle();
		expect(runs).toBe(1);
	});
});
