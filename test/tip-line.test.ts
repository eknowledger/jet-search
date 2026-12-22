import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pieceAt } from "../src/filters/complete";
import { TipLine } from "../src/modal/tip-line";
import { WhenDrawn } from "../src/modal/when-drawn";
import { fakeIdle } from "./fake-idle";

/** The tip line on its own, above a hint strip, with the window's frames and idle time run by the test. */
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

describe("the tip line, drawn once the results are on screen", () => {
	let w: ReturnType<typeof fakeIdle>;
	beforeEach(() => {
		w = fakeIdle();
		w.install();
	});
	afterEach(() => {
		w.restore();
		document.body.replaceChildren();
	});
	/** The first keystroke's draw made the status line; the frame after it has drawn it, so it is heard. */
	const heard = (box: (t: string) => void) => {
		box("k");
		w.settle();
	};

	it("draws nothing in the keystroke, nor before a frame is drawn: the tip shows in the idle time after it, read out in the next draw", () => {
		const { parent, box } = rig();
		const mo = new MutationObserver(() => {});
		mo.observe(parent, { subtree: true, childList: true, characterData: true, attributes: true });
		box("kitchen -draft");
		w.idle();
		expect(mo.takeRecords()).toHaveLength(0);
		w.frame();
		expect(mo.takeRecords()).toHaveLength(0);
		w.idle();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		// Its status line was put in the page in that draw, empty: a screen reader hears what it says once drawn.
		expect(said()).toBe("");
		// Read out, not shown: absolute and clipped, as every such line (its own placing in styles.css needs it).
		expect($(".jet-tip-say")?.classList.contains("jet-sr")).toBe(true);
		w.idle();
		expect(said()).toBe("");
		w.frame();
		w.idle();
		expect(said()).toBe("-draft · leaves out notes with the word draft");
		expect(w.pending()).toEqual({ frames: 0, idles: 0 });
	});

	it("the list drawn again while the tip waits: the tip comes after those rows are on screen", () => {
		const { line, box } = rig();
		heard(box);
		box("k -draft");
		w.frame();
		// A search's later answer is drawn before the idle moment.
		line.painted();
		w.idle();
		expect(shown()).toBeNull();
		w.frame();
		w.idle();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
	});

	it("the list drawn with no tip waiting: nothing is asked for", () => {
		const { line, box } = rig();
		heard(box);
		const before = w.asked();
		line.painted();
		expect(w.asked()).toEqual(before);
	});

	it("a tip that shows changes only once drawn, not in the keystroke", () => {
		const { parent, box } = rig();
		heard(box);
		box("#rec");
		w.settle();
		const mo = new MutationObserver(() => {});
		mo.observe(parent, { subtree: true, childList: true, characterData: true, attributes: true });
		box("#reci");
		box("kitchen");
		box("");
		expect(mo.takeRecords()).toHaveLength(0);
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
		w.settle();
		expect(shown()).toBeNull();
	});

	it("keystrokes before it is drawn: one wait, drawn for the last of them", () => {
		const { box } = rig();
		heard(box);
		const before = w.asked().frames;
		box("#");
		box("#r");
		box("#re");
		expect(w.asked().frames - before).toBe(1);
		w.settle();
		expect(shown()).toBe("#re · notes with the tag #re, and the tags under it");
		expect(said()).toBe("#re · notes with the tag #re, and the tags under it");
	});

	it("never a tip the box no longer has: a plain word before it is drawn, and no tip is", () => {
		const { box } = rig();
		heard(box);
		const asked = vi.spyOn(WhenDrawn.prototype, "request");
		box("k -draft");
		const when = asked.mock.contexts[0] as WhenDrawn;
		expect(when.pending).toBe(true);
		box("k -draft k");
		// Nothing could show: the wait asked for is given back.
		expect(when.pending).toBe(false);
		expect(w.pending()).toEqual({ frames: 0, idles: 0 });
		w.settle();
		expect($(".jet-tip")).toBeNull();
		asked.mockRestore();
	});

	it("the caret moved on before it is drawn: the tip is the one at the caret now", () => {
		const { box } = rig();
		heard(box);
		box("#rec -draft");
		box("#rec -draft", 2);
		w.settle();
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
	});

	it("draws its icon, words and Help inside one box of the line, which holds nothing else", () => {
		const { box } = rig();
		box("-draft");
		w.settle();
		const line = $(".jet-tip");
		expect(line?.children).toHaveLength(1);
		const inner = line?.firstElementChild;
		expect(inner?.classList.contains("jet-tip-in")).toBe(true);
		expect([...(inner?.children ?? [])].map((c) => c.className)).toEqual(["jet-tip-i", "jet-tip-x", "jet-tip-end"]);
	});

	it("the first keystroke: its draw makes the status line, empty, and no tip", () => {
		const { box } = rig();
		box("k");
		box("ki");
		expect(w.asked().frames).toBe(1);
		expect($(".jet-tip-say")).toBeNull();
		w.settle();
		expect(said()).toBe("");
		expect($(".jet-tip")).toBeNull();
		// Nothing to say yet: nothing more waits.
		expect(w.pending()).toEqual({ frames: 0, idles: 0 });
	});

	it("plain words after that, while no tip shows: nothing is asked for", () => {
		const { box } = rig();
		heard(box);
		const before = w.asked().frames;
		for (const t of ["ki", "kit", "kitchen", "kitchen or", "kitchen orange"]) box(t);
		// `or` may have a tip: one wait for it, given back at the next plain word.
		box("kitchen oranges");
		expect(w.asked().frames - before).toBe(1);
		expect(w.pending()).toEqual({ frames: 0, idles: 0 });
		expect($(".jet-tip")).toBeNull();
	});

	it("a tip once the status line is heard: read out in the draw that shows it", () => {
		const { box } = rig();
		heard(box);
		box("k -draft");
		w.frame();
		w.idle();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		expect(said()).toBe("-draft · leaves out notes with the word draft");
		expect(w.pending()).toEqual({ frames: 0, idles: 0 });
	});

	it("another tip before the status line is heard: only the newer one is read out, once it is heard", () => {
		const { box } = rig();
		box("#r");
		w.frame();
		w.idle();
		const all = sayings();
		box("-draft");
		w.settle();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		expect(all()).toEqual(["-draft · leaves out notes with the word draft"]);
	});

	it("a value typed on before the status line is heard: what is read out is the tip as it is then", () => {
		const { box } = rig();
		box("#r");
		w.frame();
		w.idle();
		box("#rec");
		w.settle();
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
		expect(said()).toBe("#rec · notes with the tag #rec, and the tags under it");
	});

	it("in a popout: it waits for its own window's frames and idle time", () => {
		const parent = document.body.createDiv();
		const foot = parent.createDiv();
		const pop = fakeIdle();
		Object.defineProperty(parent, "win", { value: pop.win });
		const line = new TipLine(parent, foot, {
			helpKey: () => "",
			key: () => "",
			help: () => {},
			known: () => false,
			scopeOp: () => null,
		});
		line.update("-draft", 6, pieceAt("-draft", 6));
		expect(pop.asked().frames).toBe(1);
		expect(w.asked().frames).toBe(0);
		pop.settle();
		expect(parent.querySelector(".jet-tip")?.classList.contains("is-hidden")).toBe(false);
	});

	it("the box emptied before it is drawn: no tip is drawn", () => {
		const { box } = rig();
		box("-draft");
		box("");
		w.settle();
		expect($(".jet-tip")).toBeNull();
		expect($(".jet-tip-say")).toBeNull();
	});

	it("the box emptied while a tip shows: hidden, and the status line emptied, once drawn", () => {
		const { box } = rig();
		heard(box);
		box("-draft");
		w.settle();
		box("");
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		w.settle();
		expect(shown()).toBeNull();
		expect(said()).toBe("");
		// Hidden: plain words ask for nothing more.
		const before = w.asked().frames;
		box("k");
		expect(w.asked().frames).toBe(before);
	});

	it("closed: nothing waits, and nothing is drawn after", () => {
		const { line, box } = rig();
		box("-draft");
		line.destroy();
		expect(w.pending()).toEqual({ frames: 0, idles: 0 });
		w.settle();
		expect($(".jet-tip")).toBeNull();
		expect($(".jet-tip-say")).toBeNull();
	});

	it("closed before its status line is heard: nothing is read out", () => {
		const { line, box } = rig();
		box("-draft");
		w.frame();
		w.idle();
		line.destroy();
		w.settle();
		expect(said()).toBe("");
	});

	it("closed: a keystroke or a drawn list after asks for nothing", () => {
		const { line, box } = rig();
		box("-draft");
		w.settle();
		line.destroy();
		const before = w.asked();
		box("-draft x");
		box("#rec");
		line.painted();
		expect(w.asked()).toEqual(before);
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
	});

	it("turned off: hidden once drawn; off while none shows, nothing is drawn", () => {
		const { line, box } = rig();
		heard(box);
		box("-draft");
		line.off();
		w.settle();
		expect($(".jet-tip")).toBeNull();
		box("-draft");
		w.settle();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		line.off();
		w.settle();
		expect(shown()).toBeNull();
		expect(said()).toBe("");
	});

	it("read out once when the tip is new, and not again while only its value is typed on", () => {
		const { box } = rig();
		heard(box);
		box("#rec");
		w.settle();
		const all = sayings();
		box("#reci");
		w.settle();
		box("#recip");
		w.settle();
		expect(shown()).toBe("#recip · notes with the tag #recip, and the tags under it");
		expect(all()).toEqual([]);
		box("#recip -draft");
		w.settle();
		expect(all()).toEqual(["-draft · leaves out notes with the word draft"]);
	});

	it("a plain word before the first tip is read out: hidden, and nothing is read out", () => {
		const { box } = rig();
		box("-draft");
		w.frame();
		w.idle();
		const all = sayings();
		box("-draft k");
		w.settle();
		expect(shown()).toBeNull();
		expect(all()).toEqual([]);
		expect(said()).toBe("");
	});
});
