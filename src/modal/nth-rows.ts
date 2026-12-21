/**
 * The number keys in Jet's window: the result rows in view, from the top, each numbered on its second
 * line (headers and the other rows are skipped, nine at most). Rows drawn again are numbered at once as
 * the last count placed them, without reading where they are, so the numbers come in the frame that draws
 * the rows at no cost to it; once that frame is drawn and the window is idle they are counted again (the
 * positions read in one pass, then only the numbers that changed written). The same count follows a change of size, the
 * banner coming or going, and a scroll once it has stopped: while the list scrolls nothing is written (new
 * numbers on moving rows cost each frame about as much as the scroll itself). A key press counts first,
 * so it opens what is in view at that moment. Made only while the key is set: without it the rows are
 * drawn as before. On a phone the numbers are not shown (its hints are not either); the keys still work
 * with a keyboard.
 */

import { type Modifier, Platform, type Scope } from "obsidian";
import { nthLabel } from "../keys/nth";
import type { Hint } from "./hint-strip";

/** The window's rows, as the counting sees them. */
export type NthList = {
	size(): number;
	row(i: number): HTMLElement | undefined;
	/** A result row: numbered. */
	counted(i: number): boolean;
	/** Stays at the top as the list scrolls (the Files line): the rows under it are out of view. */
	pinned(i: number): boolean;
};

/** A row is in view when half of it or more is. */
const SHOWN = 0.5;
const MAX = 9;
/** A scroll has stopped when no scroll came for this long. */
export const SETTLE_MS = 90;
/** The latest a count waits for the window to be idle, from when it was first asked for. */
const IDLE_MS = 150;

export class NthRows {
	/** The count asked for: the frame to wait for, then the moment after it is drawn. */
	private frame = 0;
	private task = 0;
	/** When the count waiting now was first asked for: starting over does not move its limit. */
	private asked = 0;
	/** The rows counted, in order (an index into the list each); [0] is 1. */
	private rows: number[] = [];
	/** The second lines that carry a number now. */
	private marked: HTMLElement[] = [];
	private readonly ro: ResizeObserver | null;
	private readonly win: Window;
	/** The key for each place, as the hints write it (⌃1 … ⌃9). */
	private readonly labels: readonly string[];
	/** All nine as the hints write them: ⌃1–9. */
	readonly keys: string;
	private readonly shown = !Platform.isPhone;
	private done = false;
	/** When the list last scrolled, and the wait for it to stop. */
	private scrolled = 0;
	private settle = 0;
	/** The list went back to its top: the rows drawn next are numbered from the first. */
	private fromTop = false;

	constructor(
		private readonly el: HTMLElement,
		private readonly mod: Modifier,
		private readonly list: NthList,
	) {
		this.labels = Array.from({ length: MAX }, (_, k) => nthLabel(mod, k + 1));
		this.keys = nthLabel(mod, "1–9");
		this.win = el.win;
		el.addEventListener("scroll", this.onScroll, { passive: true });
		const RO = (this.win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
		// Its answer comes after the frame's own callbacks, with the new sizes laid out: counted there.
		this.ro = RO ? new RO(() => this.now()) : null;
		this.ro?.observe(el);
	}

	/**
	 * Count again once the next frame is drawn and nothing else waits (once, however often asked): a
	 * search's later answers are drawn first. A count already waiting for the idle moment starts over, as
	 * anything drawn since is not laid out until its frame and reading it before that would force it; it
	 * still runs at most IDLE_MS after it was first asked for.
	 */
	readonly later = (): void => {
		if (this.frame || this.done) return;
		if (!this.task) this.asked = this.win.performance.now();
		this.cancel();
		this.frame = this.win.requestAnimationFrame(() => {
			this.frame = 0;
			const run = (): void => {
				this.task = 0;
				this.count();
			};
			const w = this.win as Window & { requestIdleCallback?: (f: () => void, o: { timeout: number }) => number };
			// A timeout of 0 would be none.
			const timeout = Math.max(1, this.asked + IDLE_MS - this.win.performance.now());
			this.task = w.requestIdleCallback ? w.requestIdleCallback(run, { timeout }) : this.win.setTimeout(run, 0);
		});
	};

	/** A new list starts at its top: the rows drawn next are numbered from the first, not from a scroll's. */
	top(): void {
		this.fromTop = true;
	}

	/**
	 * The rows were drawn again: as many as the last count found, from the place its first was (or from
	 * the first, after `top`), are numbered now (nothing is read); counted again once the frame is drawn.
	 */
	drawn(): void {
		if (this.done) return;
		const n = this.list.size();
		const want = this.rows.length;
		const next: number[] = [];
		const from = this.fromTop ? 0 : (this.rows[0] ?? 0);
		this.fromTop = false;
		for (let i = from; i < n && next.length < want; i++) if (this.list.counted(i)) next.push(i);
		this.rows = next;
		this.mark();
		this.later();
	}

	/** A scroll: only its time is kept; once none came for a while, the rows are counted. */
	private readonly onScroll = (): void => {
		this.scrolled = this.win.performance.now();
		if (!this.settle) this.settle = this.win.setTimeout(this.settled, SETTLE_MS);
	};

	private readonly settled = (): void => {
		const left = this.scrolled + SETTLE_MS - this.win.performance.now();
		this.settle = left > 1 ? this.win.setTimeout(this.settled, left) : 0;
		if (!this.settle) this.later();
	};

	/** The nine keys on the window's scope: `run` gets the place pressed. */
	register(scope: Scope, run: (n: number, e: KeyboardEvent) => false | undefined): void {
		for (let n = 1; n <= MAX; n++) scope.register([this.mod], String(n), (e) => run(n, e));
	}

	/** The footer's hint, right after ↵'s (`open`): ⌃1–9 Open 1–9. Absent ↵'s, none. */
	hint(hints: Hint[], open: string): void {
		const at = hints.findIndex(([k]) => k === open);
		if (at >= 0) hints.splice(at + 1, 0, [this.keys, "Open 1–9"]);
	}

	/** The row the Nth key opens (an index into the list), or -1: none in view there. Counted now. */
	at(n: number): number {
		this.now();
		return this.rows[n - 1] ?? -1;
	}

	/** Count now; a frame asked for is not needed any more. */
	private now(): void {
		if (this.done) return;
		this.cancel();
		this.count();
	}

	private cancel(): void {
		if (this.frame) this.win.cancelAnimationFrame(this.frame);
		const w = this.win as Window & { cancelIdleCallback?: (id: number) => void };
		if (this.task && w.cancelIdleCallback) w.cancelIdleCallback(this.task);
		else if (this.task) this.win.clearTimeout(this.task);
		this.frame = 0;
		this.task = 0;
	}

	destroy(): void {
		this.done = true;
		this.cancel();
		this.el.removeEventListener("scroll", this.onScroll);
		if (this.settle) this.win.clearTimeout(this.settle);
		this.settle = 0;
		this.ro?.disconnect();
		this.rows = [];
		this.marked = [];
	}

	private count(): void {
		// Read: where the rows are; then write.
		this.rows = this.inView();
		this.mark();
	}

	/** The numbers on the rows counted, written only where one changed. */
	private mark(): void {
		if (!this.shown) return;
		const next: HTMLElement[] = [];
		this.rows.forEach((i, k) => {
			const l2 = this.list.row(i)?.querySelector<HTMLElement>(".jet-l2");
			if (!l2) return;
			const label = this.labels[k] ?? "";
			if (l2.dataset.nth !== label) l2.dataset.nth = label;
			next.push(l2);
		});
		for (const l2 of this.marked) if (!next.includes(l2)) delete l2.dataset.nth;
		this.marked = next;
	}

	/** The counted rows half in view or more, from the top, nine at most. */
	private inView(): number[] {
		const { el, list } = this;
		const n = list.size();
		const box = el.getBoundingClientRect();
		let top = box.top + el.clientTop;
		const bottom = top + el.clientHeight;
		// The Files line leads the list and stays at its top: what is under it is hidden.
		let i = 0;
		for (; i < n && list.pinned(i); i++) top = Math.max(top, list.row(i)?.getBoundingClientRect().bottom ?? top);
		// The first row that ends below the top: the rows are in order, so halve the range.
		let hi = n;
		while (i < hi) {
			const mid = (i + hi) >> 1;
			if ((list.row(mid)?.getBoundingClientRect().bottom ?? top) <= top) i = mid + 1;
			else hi = mid;
		}
		const out: number[] = [];
		for (; i < n && out.length < MAX; i++) {
			const r = list.row(i)?.getBoundingClientRect();
			if (!r || r.top >= bottom) break;
			if (!list.counted(i) || r.height <= 0) continue;
			if (Math.min(r.bottom, bottom) - Math.max(r.top, top) >= r.height * SHOWN) out.push(i);
		}
		return out;
	}
}
