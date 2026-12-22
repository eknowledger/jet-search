import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pieceAt } from "../src/filters/complete";
import { NextTask } from "../src/modal/next-task";
import { TipLine } from "../src/modal/tip-line";
import { fakeFrames } from "./fake-frames";
import { fakeTasks } from "./fake-tasks";

/** The tip line on its own, above a hint strip, with the page's tasks and the window's frames run by the test. */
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

describe("the tip line, drawn in a task after the keystroke", () => {
	let tasks: ReturnType<typeof fakeTasks>;
	let frames: ReturnType<typeof fakeFrames>;
	beforeEach(() => {
		tasks = fakeTasks();
		frames = fakeFrames();
	});
	afterEach(() => {
		tasks.restore();
		frames.restore();
		document.body.replaceChildren();
	});
	/** The first keystroke's task made the status line; the frame after it has drawn it, so it is heard. */
	const heard = (box: (t: string) => void) => {
		box("k");
		tasks.run();
		frames.frame();
		tasks.run();
	};

	it("draws nothing in the keystroke: the tip shows in the task after it, read out once a frame has drawn its status line", () => {
		const { parent, box } = rig();
		const mo = new MutationObserver(() => {});
		mo.observe(parent, { subtree: true, childList: true, characterData: true, attributes: true });
		box("kitchen -draft");
		expect(mo.takeRecords()).toHaveLength(0);
		expect(tasks.posted()).toBe(1);
		// The tip is not drawn in a frame.
		expect(frames.asked()).toBe(0);
		tasks.run();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		// Its status line was put in the page in that task, empty: a screen reader hears what it says once drawn.
		expect(said()).toBe("");
		// Read out, not shown: absolute and clipped, as every such line (its own placing in styles.css needs it).
		expect($(".jet-tip-say")?.classList.contains("jet-sr")).toBe(true);
		expect(frames.pending()).toBe(1);
		tasks.run();
		expect(said()).toBe("");
		frames.frame();
		expect(said()).toBe("");
		tasks.run();
		expect(said()).toBe("-draft · leaves out notes with the word draft");
		expect(tasks.pending()).toBe(0);
		expect(frames.pending()).toBe(0);
	});

	it("a tip that shows changes in the task after, not in the keystroke", () => {
		const { parent, box } = rig();
		heard(box);
		box("#rec");
		tasks.run();
		const mo = new MutationObserver(() => {});
		mo.observe(parent, { subtree: true, childList: true, characterData: true, attributes: true });
		box("#reci");
		box("kitchen");
		box("");
		expect(mo.takeRecords()).toHaveLength(0);
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
		tasks.run();
		expect(shown()).toBeNull();
	});

	it("keystrokes before the task: one task, drawn for the last of them", () => {
		const { box } = rig();
		heard(box);
		const before = tasks.posted();
		box("#");
		box("#r");
		box("#re");
		expect(tasks.posted() - before).toBe(1);
		tasks.run();
		expect(shown()).toBe("#re · notes with the tag #re, and the tags under it");
		expect(said()).toBe("#re · notes with the tag #re, and the tags under it");
	});

	it("never a tip the box no longer has: a plain word before the task, and no tip is drawn", () => {
		const { box } = rig();
		heard(box);
		const asked = vi.spyOn(NextTask.prototype, "request");
		box("k -draft");
		const task = asked.mock.contexts[0] as NextTask;
		expect(task.pending).toBe(true);
		box("k -draft k");
		// Nothing could show: the task asked for is given back.
		expect(task.pending).toBe(false);
		tasks.run();
		expect($(".jet-tip")).toBeNull();
		asked.mockRestore();
	});

	it("the caret moved on before the task: the tip is the one at the caret now", () => {
		const { box } = rig();
		heard(box);
		box("#rec -draft");
		box("#rec -draft", 2);
		tasks.run();
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
	});

	it("draws its icon, words and Help inside one box of the line, which holds nothing else", () => {
		const { box } = rig();
		box("-draft");
		tasks.run();
		const line = $(".jet-tip");
		expect(line?.children).toHaveLength(1);
		const inner = line?.firstElementChild;
		expect(inner?.classList.contains("jet-tip-in")).toBe(true);
		expect([...(inner?.children ?? [])].map((c) => c.className)).toEqual(["jet-tip-i", "jet-tip-x", "jet-tip-end"]);
	});

	it("the first keystroke: its task makes the status line, empty, and no tip", () => {
		const { box } = rig();
		box("k");
		box("ki");
		expect(tasks.posted()).toBe(1);
		expect($(".jet-tip-say")).toBeNull();
		tasks.run();
		expect(said()).toBe("");
		expect($(".jet-tip")).toBeNull();
		// Nothing to say yet: its frame asks for no task.
		frames.frame();
		expect(tasks.pending()).toBe(0);
	});

	it("plain words after that, while no tip shows: no task is asked for", () => {
		const { box } = rig();
		heard(box);
		const before = tasks.posted();
		for (const t of ["ki", "kit", "kitchen", "kitchen or", "kitchen orange"]) box(t);
		// `or` may have a tip: one task for it, given back at the next plain word.
		box("kitchen oranges");
		expect(tasks.posted() - before).toBe(1);
		tasks.run();
		expect($(".jet-tip")).toBeNull();
		expect(frames.asked()).toBe(1);
	});

	it("a tip once the status line is heard: read out in the task that shows it, with no frame", () => {
		const { box } = rig();
		heard(box);
		box("k -draft");
		tasks.run();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		expect(said()).toBe("-draft · leaves out notes with the word draft");
		expect(frames.asked()).toBe(1);
		expect(tasks.pending()).toBe(0);
	});

	it("another tip before the status line is heard: it waits for the frame, and only the newer one is read out", () => {
		const { box } = rig();
		box("#r");
		tasks.run();
		const all = sayings();
		box("-draft");
		tasks.run();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		expect(all()).toEqual([]);
		frames.frame();
		tasks.run();
		expect(all()).toEqual(["-draft · leaves out notes with the word draft"]);
	});

	it("a value typed on before the status line is heard: what is read out is the tip as it is then", () => {
		const { box } = rig();
		box("#r");
		tasks.run();
		box("#rec");
		tasks.run();
		frames.frame();
		tasks.run();
		expect(shown()).toBe("#rec · notes with the tag #rec, and the tags under it");
		expect(said()).toBe("#rec · notes with the tag #rec, and the tags under it");
	});

	it("closed: a keystroke after asks for no task", () => {
		const { line, box } = rig();
		box("-draft");
		tasks.run();
		line.destroy();
		const before = tasks.posted();
		box("-draft x");
		box("#rec");
		expect(tasks.posted()).toBe(before);
		tasks.run();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
	});

	it("in a popout: the frame its status line waits for is its window's", () => {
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
		tasks.run();
		expect(asked).toHaveLength(1);
		expect(frames.asked()).toBe(0);
	});

	it("the box emptied before the task: no tip is drawn", () => {
		const { box } = rig();
		box("-draft");
		box("");
		tasks.run();
		expect($(".jet-tip")).toBeNull();
		expect($(".jet-tip-say")).toBeNull();
	});

	it("the box emptied while a tip shows: hidden, and the status line emptied, in the task after", () => {
		const { box } = rig();
		heard(box);
		box("-draft");
		tasks.run();
		box("");
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		tasks.run();
		expect(shown()).toBeNull();
		expect(said()).toBe("");
		// Hidden: plain words ask for nothing more.
		const before = tasks.posted();
		box("k");
		expect(tasks.posted()).toBe(before);
	});

	it("closed: the task asked for is not run, and nothing is drawn after", () => {
		const { line, box } = rig();
		box("-draft");
		line.destroy();
		tasks.run();
		expect($(".jet-tip")).toBeNull();
		expect($(".jet-tip-say")).toBeNull();
	});

	it("closed before its status line is heard: nothing is read out", () => {
		const { line, box } = rig();
		box("-draft");
		tasks.run();
		line.destroy();
		expect(frames.pending()).toBe(0);
		frames.frame();
		tasks.run();
		expect(said()).toBe("");
	});

	it("turned off: hidden in the task after; off while none shows, nothing is drawn", () => {
		const { line, box } = rig();
		heard(box);
		box("-draft");
		line.off();
		tasks.run();
		expect($(".jet-tip")).toBeNull();
		box("-draft");
		tasks.run();
		expect(shown()).toBe("-draft · leaves out notes with the word draft");
		line.off();
		tasks.run();
		expect(shown()).toBeNull();
		expect(said()).toBe("");
	});

	it("read out once when the tip is new, and not again while only its value is typed on", () => {
		const { box } = rig();
		heard(box);
		box("#rec");
		tasks.run();
		const all = sayings();
		box("#reci");
		tasks.run();
		box("#recip");
		tasks.run();
		expect(shown()).toBe("#recip · notes with the tag #recip, and the tags under it");
		expect(all()).toEqual([]);
		box("#recip -draft");
		tasks.run();
		expect(all()).toEqual(["-draft · leaves out notes with the word draft"]);
		expect(tasks.pending()).toBe(0);
	});

	it("a plain word before the first tip is read out: hidden, and nothing is read out", () => {
		const { box } = rig();
		box("-draft");
		tasks.run();
		const all = sayings();
		box("-draft k");
		tasks.run();
		frames.frame();
		tasks.run();
		expect(shown()).toBeNull();
		expect(all()).toEqual([]);
		expect(said()).toBe("");
	});
});
