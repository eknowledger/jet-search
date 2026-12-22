import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextFrame } from "../src/modal/next-frame";
import { fakeFrames } from "./fake-frames";

describe("one callback in the next frame", () => {
	let frames: ReturnType<typeof fakeFrames>;
	beforeEach(() => (frames = fakeFrames()));
	afterEach(() => frames.restore());

	it("asked for many times before the frame: runs once, in that frame", () => {
		let runs = 0;
		const f = new NextFrame(window, () => runs++);
		f.request();
		f.request();
		f.request();
		expect(frames.asked()).toBe(1);
		expect(f.pending).toBe(true);
		expect(runs).toBe(0);
		frames.frame();
		expect(runs).toBe(1);
		expect(f.pending).toBe(false);
	});

	it("cancelled: does not run, and can be asked for again", () => {
		let runs = 0;
		const f = new NextFrame(window, () => runs++);
		f.request();
		f.cancel();
		expect(f.pending).toBe(false);
		expect(frames.pending()).toBe(0);
		frames.frame();
		expect(runs).toBe(0);
		f.request();
		frames.frame();
		expect(runs).toBe(1);
	});

	it("cancelled with nothing asked for: nothing happens", () => {
		const f = new NextFrame(window, () => {});
		f.cancel();
		expect(frames.asked()).toBe(0);
	});

	it("asked for again while it runs: runs again in the frame after", () => {
		let runs = 0;
		const f = new NextFrame(window, () => {
			if (++runs === 1) f.request();
		});
		f.request();
		frames.frame();
		expect(runs).toBe(1);
		expect(f.pending).toBe(true);
		frames.frame();
		expect(runs).toBe(2);
		expect(f.pending).toBe(false);
	});
});
