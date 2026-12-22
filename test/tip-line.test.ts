import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pieceAt } from "../src/filters/complete";
import { TipLine } from "../src/modal/tip-line";
import { fakeFrames } from "./fake-frames";

/** The tip line on its own, above a hint strip, with the window's frames run by the test. */
const rig = () => {
	const parent = document.body.createDiv();
	const foot = parent.createDiv({ cls: "jet-ft" });
	const line = new TipLine(parent, foot, {
		helpKey: () => "⌃",
		key: () => "⇥",
		help: () => {},
		known: (k) => k === "status",
		scopeOp: () => null,
	});
	/** The box holds `text`, the caret at its end (or at `caret`). */
	const box = (text: string, caret = text.length) => line.update(text, caret, pieceAt(text, caret));
	return { parent, line, box };
};
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const shown = () => {
	const tip = $(".jet-tip");
	return tip && !tip.classList.contains("is-hidden")
		? `${$(".jet-tip-p")?.textContent} · ${$(".jet-tip-s")?.textContent}`
		: null;
};
const said = () => $(".jet-tip-say[aria-live=polite]")?.textContent;
/** Every text the status line is given from now on, in order ("" when it is emptied). */
const sayings = () => {
	const el = $(".jet-tip-say");
	const mo = new MutationObserver(() => {});
	if (el) mo.observe(el, { subtree: true, childList: true, characterData: true });
	return (): string[] => {
		const rs = mo.takeRecords();
		return rs.flatMap((r, i) => {
			if (r.type === "characterData") return [r.target.textContent ?? ""];
			const added = [...r.addedNodes].map((n) => n.textContent ?? "");
			if (added.length) return added;
			// Its old words taken out, then new ones put in: one saying.
			return rs[i + 1]?.addedNodes.length ? [] : [""];
		});
	};
};

describe("the tip line, drawn in the next frame", () => {
	let frames: ReturnType<typeof fakeFrames>;
	beforeEach(() => (frames = fakeFrames()));
	afterEach(() => {
		frames.restore();
		document.body.replaceChildren();
	});

	it("draws nothing in the keystroke: the tip shows in the next frame, read out in the frame after", () => {
		const { parent, box } = rig();
		const mo = new MutationObserver(() => {});
		mo.observe(parent, { subtree: true, childList: true, characterData: true, attributes: true });
		box("kitchen -draft");
		expect(mo.takeRecords()).toHaveLength(0);
		expect(frames.pending()).toBe(1);
		frames.frame();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		// Its status line was put in the page in that frame, empty: a screen reader hears what it says next.
		expect(said()).toBe("");
		frames.frame();
		expect(said()).toBe("-draft · leaves out notes with the word draft");
		expect(frames.pending()).toBe(0);
	});

	it("a tip that shows changes in the next frame, not in the keystroke", () => {
		const { parent, box } = rig();
		box("#rec");
		frames.frame();
		frames.frame();
		const mo = new MutationObserver(() => {});
		mo.observe(parent, { subtree: true, childList: true, characterData: true, attributes: true });
		box("#reci");
		box("kitchen");
		box("");
		expect(mo.takeRecords()).toHaveLength(0);
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
	});

	it("keystrokes before the frame: one frame, drawn for the last of them", () => {
		const { box } = rig();
		box("#");
		box("#r");
		box("#re");
		expect(frames.asked()).toBe(1);
		frames.frame();
		expect(shown()).toBe("#re · notes with the tag #re, and the tags under it");
		frames.frame();
		expect(said()).toBe("#re · notes with the tag #re, and the tags under it");
	});

	it("never a tip the box no longer has: a plain word before the frame, and no tip is drawn", () => {
		const { box } = rig();
		box("k");
		frames.frame();
		box("k -draft");
		box("k -draft k");
		// Nothing could show: the frame asked for is given back.
		expect(frames.pending()).toBe(0);
		frames.frame();
		expect($(".jet-tip")).toBeNull();
	});

	it("the first keystroke: its frame makes the status line, empty, and no tip", () => {
		const { box } = rig();
		box("k");
		box("ki");
		expect(frames.asked()).toBe(1);
		expect($(".jet-tip-say")).toBeNull();
		frames.frame();
		expect(said()).toBe("");
		expect($(".jet-tip")).toBeNull();
		expect(frames.pending()).toBe(0);
	});

	it("plain words after that, while no tip shows: no frame is asked for", () => {
		const { box } = rig();
		box("k");
		frames.frame();
		for (const t of ["ki", "kit", "kitchen", "kitchen or", "kitchen orange"]) box(t);
		// `or` may have a tip: one frame for it, given back at the next plain word.
		expect(frames.pending()).toBe(0);
		box("kitchen oranges");
		expect(frames.asked()).toBe(2);
		expect($(".jet-tip")).toBeNull();
	});

	it("a tip after the status line is in the page: read out in the frame that shows it", () => {
		const { box } = rig();
		box("k");
		frames.frame();
		box("k -draft");
		frames.frame();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		expect(said()).toBe("-draft · leaves out notes with the word draft");
		expect(frames.pending()).toBe(0);
	});

	it("in a popout: the frames are its window's", () => {
		const parent = document.body.createDiv();
		const foot = parent.createDiv();
		const asked: FrameRequestCallback[] = [];
		const win = {
			requestAnimationFrame: (cb: FrameRequestCallback) => asked.push(cb),
			cancelAnimationFrame: () => {},
		};
		Object.defineProperty(parent, "win", { value: win });
		const line = new TipLine(parent, foot, {
			helpKey: () => "",
			key: () => "",
			help: () => {},
			known: () => false,
			scopeOp: () => null,
		});
		line.update("-draft", 6, pieceAt("-draft", 6));
		expect(asked).toHaveLength(1);
		expect(frames.asked()).toBe(0);
	});

	it("the box emptied before the frame: the frame is cancelled", () => {
		const { box } = rig();
		box("-draft");
		box("");
		expect(frames.pending()).toBe(0);
		expect($(".jet-tip")).toBeNull();
	});

	it("the box emptied while a tip shows: hidden, and the status line emptied, in the next frame", () => {
		const { box } = rig();
		box("-draft");
		frames.frame();
		frames.frame();
		box("");
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		frames.frame();
		expect(shown()).toBeNull();
		expect(said()).toBe("");
		expect(frames.pending()).toBe(0);
		// Hidden: plain words ask for nothing more.
		box("k");
		expect(frames.pending()).toBe(0);
	});

	it("closed: the frame asked for is cancelled, and nothing is drawn after", () => {
		const { line, box } = rig();
		box("-draft");
		line.destroy();
		expect(frames.pending()).toBe(0);
		frames.frame();
		expect($(".jet-tip")).toBeNull();
	});

	it("closed between the tip's frame and its saying: nothing is read out", () => {
		const { line, box } = rig();
		box("-draft");
		frames.frame();
		line.destroy();
		expect(frames.pending()).toBe(0);
		expect(said()).toBe("");
	});

	it("turned off: hidden in the next frame; off while none shows, no frame", () => {
		const { line, box } = rig();
		box("-draft");
		line.off();
		expect(frames.pending()).toBe(0);
		box("-draft");
		frames.frame();
		frames.frame();
		line.off();
		frames.frame();
		expect(shown()).toBeNull();
		expect(said()).toBe("");
	});

	it("read out once when the tip is new, and not again while only its value is typed on", () => {
		const { box } = rig();
		box("#rec");
		frames.frame();
		frames.frame();
		const all = sayings();
		box("#reci");
		frames.frame();
		box("#recip");
		frames.frame();
		expect(shown()).toBe("#recip · notes with the tag #recip, and the tags under it");
		expect(all()).toEqual([]);
		box("#recip -draft");
		frames.frame();
		expect(all()).toEqual(["-draft · leaves out notes with the word draft"]);
		expect(frames.pending()).toBe(0);
	});

	it("another tip before the first is read out: only the newer one is read out", () => {
		const { box } = rig();
		box("#r");
		frames.frame();
		const all = sayings();
		box("-draft");
		frames.frame();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		expect(all()).toEqual(["-draft · leaves out notes with the word draft"]);
		expect(frames.pending()).toBe(0);
	});

	it("a plain word before the first tip is read out: hidden, and nothing is read out", () => {
		const { box } = rig();
		box("-draft");
		frames.frame();
		const all = sayings();
		box("-draft k");
		frames.frame();
		expect(shown()).toBeNull();
		expect(all()).toEqual([]);
		expect(said()).toBe("");
		expect(frames.pending()).toBe(0);
	});
});
