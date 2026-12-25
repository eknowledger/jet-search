import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pieceAt } from "../src/filters/complete";
import { TIP_PAUSE_MS, TipLine } from "../src/modal/tip-line";
import { fakeIdle } from "./fake-idle";

/** The tip line on its own, above a hint strip, with the window's timers, frames and idle time run by the test. */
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

describe("the tip line, shown after a pause in typing", () => {
	let w: ReturnType<typeof fakeIdle>;
	beforeEach(() => {
		w = fakeIdle();
		w.install(window, { timers: true });
	});
	afterEach(() => {
		w.restore();
		document.body.replaceChildren();
	});
	/** Typing paused: the pause runs out, then the window draws and is idle, as often as anything waits. */
	const paused = () => {
		w.advance(TIP_PAUSE_MS);
		w.settle();
	};
	/** A first tip shown and read out, so its status line is in the page. */
	const first = (box: (t: string) => void) => {
		box("-x");
		paused();
	};

	it("nothing is drawn or asked for while typing; the tip shows once the typing pauses and the list is on screen", () => {
		const { parent, box } = rig();
		const mo = new MutationObserver(() => {});
		mo.observe(parent, { subtree: true, childList: true, characterData: true, attributes: true });
		box("-d");
		w.advance(TIP_PAUSE_MS - 50);
		box("-dr");
		w.advance(TIP_PAUSE_MS - 50);
		box("-dra");
		w.settle();
		// Each key started the pause over: nothing yet, and no frame or idle moment asked for.
		expect(mo.takeRecords()).toHaveLength(0);
		expect(w.asked().frames).toBe(0);
		expect(w.asked().idles).toBe(0);
		w.advance(TIP_PAUSE_MS - 1);
		expect(w.asked().frames).toBe(0);
		w.advance(1);
		// The pause ran out: the tip is drawn once the list is on screen, not in the timer.
		expect(mo.takeRecords()).toHaveLength(0);
		w.frame();
		w.idle();
		expect(shown()).toBe("-dra · leaves out notes with the word dra");
	});

	it("one timer: each keystroke clears the last one and sets one", () => {
		const { box } = rig();
		for (const t of ["#", "#r", "#re", "#rec"]) box(t);
		expect(w.timers()).toBe(1);
		expect(w.asked().timers).toBe(4);
		paused();
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
		expect(w.timers()).toBe(0);
	});

	it("reads the tip out once it shows: its status line is made with it, and speaks in the next draw", () => {
		const { box } = rig();
		box("kitchen -draft");
		w.advance(TIP_PAUSE_MS);
		w.frame();
		w.idle();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		expect(said()).toBe("");
		// Read out, not shown: absolute and clipped, as every such line (its own placing in styles.css needs it).
		expect($(".jet-tip-say")?.classList.contains("jet-sr")).toBe(true);
		w.frame();
		w.idle();
		expect(said()).toBe("-draft · leaves out notes with the word draft");
	});

	it("a tip once the status line is in the page: read out in the draw that shows it", () => {
		const { box } = rig();
		first(box);
		box("k -draft");
		w.advance(TIP_PAUSE_MS);
		w.frame();
		w.idle();
		expect(said()).toBe("-draft · leaves out notes with the word draft");
	});

	it("typing on in the piece while its tip shows: the tip waits for the pause, then shows the new value, not read out again", () => {
		const { box } = rig();
		box("#rec");
		paused();
		const all = sayings();
		box("#reci");
		box("#recip");
		w.settle();
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
		paused();
		expect(shown()).toBe("#recip · notes with the tag #recip, and the tags under it");
		expect(all()).toEqual([]);
	});

	it("the caret leaves the syntax: the timer is cleared, and a tip that shows goes once the list is on screen, with no pause", () => {
		const { box } = rig();
		box("k -draft");
		paused();
		box("k -draft k");
		expect(w.timers()).toBe(0);
		w.settle();
		expect(shown()).toBeNull();
		expect(said()).toBe("");
	});

	it("a plain word before the pause runs out: the timer is cleared and no tip is drawn", () => {
		const { box } = rig();
		box("k -draft");
		box("k -draft k");
		expect(w.timers()).toBe(0);
		paused();
		expect($(".jet-tip")).toBeNull();
	});

	it("the box emptied: the timer is cleared, and a tip that shows goes at once", () => {
		const { box } = rig();
		box("-draft");
		paused();
		box("-drafts");
		box("");
		expect(w.timers()).toBe(0);
		w.settle();
		expect(shown()).toBeNull();
	});

	it("plain words, with no tip showing: no timer, nothing asked for", () => {
		const { box } = rig();
		for (const t of ["k", "ki", "kit", "kitchen"]) box(t);
		expect(w.asked()).toEqual({ frames: 0, idles: 0, timers: 0 });
	});

	it("closed: the timer is cleared, and nothing is drawn or read out after", () => {
		const { line, box } = rig();
		box("-draft");
		line.destroy();
		expect(w.timers()).toBe(0);
		paused();
		expect($(".jet-tip")).toBeNull();
		expect($(".jet-tip-say")).toBeNull();
		// A keystroke after asks for nothing.
		box("-drafts");
		expect(w.timers()).toBe(0);
	});

	it("closed between showing the tip and reading it out: nothing is read out", () => {
		const { line, box } = rig();
		box("-draft");
		w.advance(TIP_PAUSE_MS);
		w.frame();
		w.idle();
		line.destroy();
		w.settle();
		expect(said()).toBe("");
	});

	it("turned off: the timer is cleared, and a tip that shows goes at once", () => {
		const { line, box } = rig();
		box("-draft");
		paused();
		box("-drafts");
		line.off();
		expect(w.timers()).toBe(0);
		w.settle();
		expect(shown()).toBeNull();
		expect(said()).toBe("");
	});

	it("the list drawn again while the tip waits to be drawn: the tip comes after those rows are on screen", () => {
		const { line, box } = rig();
		box("k -draft");
		w.advance(TIP_PAUSE_MS);
		w.frame();
		line.painted();
		w.idle();
		expect(shown()).toBeNull();
		w.frame();
		w.idle();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
	});

	it("a date's words typed after its piece: the tip reads them, the caret back on the piece", () => {
		const { box } = rig();
		box("edited:past 3 weeks", 9);
		paused();
		expect(shown()).toBe("edited:past 3 weeks · notes edited in the past 3 weeks");
		box("edited:past 2 days", 9);
		paused();
		expect(shown()).toBe("edited:past 2 days · notes edited in the past 2 days");
	});

	it("the caret moved on during the pause: the tip is the one at the caret when it ends", () => {
		const { box } = rig();
		box("#rec -draft");
		box("#rec -draft", 2);
		paused();
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
	});

	it("draws its icon, words and Help inside one box of the line, which holds nothing else", () => {
		const { box } = rig();
		box("-draft");
		paused();
		const line = $(".jet-tip");
		expect(line?.children).toHaveLength(1);
		const inner = line?.firstElementChild;
		expect(inner?.classList.contains("jet-tip-in")).toBe(true);
		expect([...(inner?.children ?? [])].map((c) => c.className)).toEqual(["jet-tip-i", "jet-tip-x", "jet-tip-end"]);
	});

	it("in a popout: its own window's timer, frames and idle time", () => {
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
		expect(pop.timers()).toBe(1);
		expect(w.asked().timers).toBe(0);
		pop.advance(TIP_PAUSE_MS);
		pop.settle();
		expect(parent.querySelector(".jet-tip")?.classList.contains("is-hidden")).toBe(false);
	});

	it("a plain word after a tip, before it is read out: hidden, and nothing is read out", () => {
		const { box } = rig();
		box("-draft");
		w.advance(TIP_PAUSE_MS);
		w.frame();
		w.idle();
		const all = sayings();
		box("-draft k");
		w.settle();
		expect(shown()).toBeNull();
		expect(all()).toEqual([]);
		expect(said()).toBe("");
	});

	it("a plain word, then a piece of syntax before the tip is taken down: it still goes at once", () => {
		const { box } = rig();
		box("#re");
		paused();
		box("#re ");
		box("#re -");
		w.settle();
		expect(shown()).toBeNull();
		paused();
		expect(shown()).toBeNull();
		box("#re -d");
		paused();
		expect(shown()).toBe("-d · leaves out notes with the word d");
	});

	it("with a phrase in the box, the caret on a plain word: the phrase's tip goes at once", () => {
		const { box } = rig();
		box('"red apple"', 5);
		paused();
		expect(shown()).toBe('"red apple" · these words together, in this order');
		box('"red apple" k');
		w.settle();
		expect(shown()).toBeNull();
	});

	it("another piece while typing: the old piece's tip goes at once, the new one shows after the pause", () => {
		const { box } = rig();
		box("#re");
		paused();
		// The box's text typed over, straight into another piece.
		box("-x");
		w.settle();
		expect(shown()).toBeNull();
		paused();
		expect(shown()).toBe("-x · leaves out notes with the word x");
	});

	it("typing on in the same piece while its tip waits to be read out: read out once the typing pauses", () => {
		const { box } = rig();
		box("#rec");
		w.advance(TIP_PAUSE_MS);
		w.frame();
		w.idle();
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
		expect(said()).toBe("");
		box("#reci");
		w.settle();
		// Nothing is drawn or read out while typing goes on in the piece.
		expect(said()).toBe("");
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
		paused();
		expect(shown()).toBe("#reci · notes with the tag #reci, and the tags under it");
		expect(said()).toBe("#reci · notes with the tag #reci, and the tags under it");
	});

	it("another piece after a pause: read out once it shows", () => {
		const { box } = rig();
		box("#rec");
		paused();
		const all = sayings();
		box("#rec -draft");
		paused();
		expect(all()).toEqual(["-draft · leaves out notes with the word draft"]);
	});
});
