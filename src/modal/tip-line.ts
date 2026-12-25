import { setIcon } from "obsidian";
import type { Piece } from "../filters/complete";
import type { KeyAction } from "../keys/keymap";
import { mayTip, readsOn, type Tip, tipAt } from "../help/tip";
import { WhenDrawn } from "./when-drawn";

/** What the line needs of the window. */
export type TipIo = {
	/** Help's key as the hints write it ("" when it has none here). */
	helpKey(): string;
	/** An action's key as the hints write it (your keys). */
	key(a: KeyAction): string;
	/** Its ⌃ Help: open help. */
	help(): void;
	/** A property key your notes use (from what Jet holds). */
	known: (key: string) => boolean;
	/** Where the word joining scopes is in the text, while one is offered (read when the tip is drawn). */
	scopeOp(): readonly [number, number] | null;
};

/** One run of a tip's words: plain, an operator, in bold, or a key. */
type Run = readonly [kind: "t" | "op" | "b" | "kbd", text: string];

/**
 * Words drawn into one element, kept from one tip to the next: while the runs keep their kinds (a value typed
 * on, `#rec` then `#reci`), only the words that changed are written, into the same text nodes.
 */
class Words {
	private shape = "";
	private nodes: Text[] = [];

	constructor(private readonly el: HTMLElement) {}

	set(runs: readonly Run[]): void {
		const shape = runs.map((r) => r[0]).join(" ");
		if (shape === this.shape) {
			runs.forEach(([, text], i) => {
				const n = this.nodes[i];
				if (n && n.data !== text) n.data = text;
			});
			return;
		}
		this.shape = shape;
		this.el.empty();
		const doc = this.el.ownerDocument;
		this.nodes = runs.map(([kind, text]) => {
			const t = doc.createTextNode(text);
			if (kind === "t") this.el.append(t);
			else if (kind === "op") this.el.createSpan({ cls: "jet-hp-op" }).append(t);
			else this.el.createEl(kind).append(t);
			return t;
		});
	}
}

/** The box as a keystroke (or a move of the caret) left it: the piece at the caret, as the window read it. */
type Asked = { text: string; caret: number; at: Piece };

/** How long typing pauses before the tip shows (ms): while you type, nothing is drawn for it. */
export const TIP_PAUSE_MS = 250;

/**
 * One muted line above the hint strip: what the piece of syntax at the caret does, ending with the help key.
 * A keystroke only notes the box as it is. In a piece of syntax it sets one timer, cleared by the next
 * keystroke: while you type, nothing is drawn for the tip, except that a tip about another piece goes. Once
 * typing pauses (`TIP_PAUSE_MS`), the line is drawn when the results are on screen: after the frame that
 * draws the list's last change, in the window's idle time (each change of the list while it waits starts the
 * wait over, 150 ms at most), for the box as it is then, so a tip the box no longer has is never drawn. On a
 * plain word (the piece most typed, told apart by its first letters), an empty box, or the tip turned off,
 * the timer is cleared, and a tip that shows goes once the list is on screen, with no pause; nothing is asked
 * for while none shows. The line is made with the first tip; another piece is looked up, and only the words
 * that changed are written. What it says is read out when the tip is new (another piece, or other words); a
 * value typed on inside the same piece is not read out again. It takes its height from the list's view, so no
 * row moves.
 */
export class TipLine {
	private el: HTMLElement | null = null;
	private pieceW: Words | null = null;
	private saidW: Words | null = null;
	/**
	 * Read out politely: what the tip says, when it is new. It is made empty with the first tip (nothing is made
	 * when Jet opens), and says nothing in that draw: the next comes after a frame has drawn it, so a screen
	 * reader knows it is there before it speaks; it is never hidden, so a tip that comes back after a plain word
	 * is heard too.
	 */
	private sayEl: HTMLElement | null = null;
	/** What the status line is to say next (null: nothing new), and what it says now. */
	private toSay: string | null = null;
	private saying = "";
	private shown = false;
	/** The piece last looked up (where it starts, its text and what the tip depends on). */
	private last: string | null = null;
	/** What the tip last read out is about: where its piece starts, and its words without the values typed. */
	private said: string | null = null;
	/** The box as last noted (null: no tip, it is turned off), and the wait for the moment its tip is drawn. */
	private asked: Asked | null = null;
	private readonly when: WhenDrawn;
	/** Where the piece the tip on screen is about lies in the text (null: none shows). */
	private range: readonly [number, number] | null = null;
	/** The first letter of the piece the tip on screen is about (null: a phrase, told by where its words lie). */
	private lead: string | null = null;
	/** The pause in typing waited for (0: none), and whether the window closed. */
	private pause = 0;
	private closed = false;

	constructor(
		private readonly parent: HTMLElement,
		/** The line goes right before this (the hint strip). */
		private readonly before: HTMLElement,
		private readonly io: TipIo,
	) {
		this.when = new WhenDrawn(parent.win, () => this.draw());
	}

	/** The caret is at `caret` in `text`, in the piece `at`: the tip follows once typing pauses. */
	update(text: string, caret: number, at: Piece): void {
		this.ask({ text, caret, at });
	}

	/** Turned off: no tip; one that shows goes once the list is on screen. */
	off(): void {
		this.ask(null);
	}

	/** The list was drawn again (a search's later answer): a tip waiting to be drawn comes after it. */
	painted(): void {
		this.when.again();
	}

	/** The window closed: nothing more is drawn or read out. */
	destroy(): void {
		this.closed = true;
		this.asked = null;
		this.stopPause();
		this.when.close();
	}

	private ask(a: Asked | null): void {
		this.asked = a;
		this.stopPause();
		if (a && a.text && mayTip(a.at.piece, a.text)) {
			// Typing in a piece of syntax: the tip waits for a pause. A tip for another piece goes at once.
			if (this.closed) return;
			this.pause = this.parent.win.setTimeout(this.paused, TIP_PAUSE_MS);
			if (this.shown && !this.within(a.at)) this.when.request();
		}
		// No tip here: one that shows goes once the list is on screen, with no pause.
		else if (this.shown) this.when.request();
		else this.when.cancel();
	}

	/**
	 * Whether the piece at the caret is the one the tip on screen is about: a value typed on (it starts where the
	 * tip's piece starts, with the same first letter), or a word inside its phrase.
	 */
	private within(at: Piece): boolean {
		const r = this.range;
		if (!r || at.from < r[0] || at.from >= Math.max(r[1], r[0] + 1)) return false;
		return this.lead === null || at.piece.startsWith(this.lead);
	}

	/** Typing paused: the tip is drawn once the results are on screen. */
	private readonly paused = (): void => {
		this.pause = 0;
		this.when.request();
	};

	private stopPause(): void {
		if (this.pause) this.parent.win.clearTimeout(this.pause);
		this.pause = 0;
	}

	/** The tip for the box as last noted, then what the status line says, once it is heard. */
	private draw(): void {
		// While typing goes on, a draw only takes down a tip about another piece; nothing is shown or read out.
		if (this.pause) {
			if (this.shown && this.asked && !this.within(this.asked.at)) this.hide();
			return;
		}
		// Every draw comes after a frame: a status line made in an earlier one has been drawn, and is heard.
		const heard = this.sayEl !== null;
		if (!this.sayEl) {
			this.sayEl = createSpan({ cls: "jet-sr jet-tip-say", attr: { role: "status", "aria-live": "polite" } });
			this.parent.insertBefore(this.sayEl, this.before);
		}
		this.render();
		if (this.toSay === null) return;
		// Made in this draw: it speaks in the next, after the frame that draws it.
		if (!heard) {
			this.when.request();
			return;
		}
		this.sayEl.setText(this.toSay);
		this.saying = this.toSay;
		this.toSay = null;
	}

	/** Shows, changes or hides the tip. */
	private render(): void {
		const a = this.asked;
		if (!a || !mayTip(a.at.piece, a.text)) {
			this.hide();
			return;
		}
		const scopeOp = this.io.scopeOp();
		const { at, text } = a;
		// A phrase's tip depends on the whole text, a date's on the words after its piece.
		const more = text.includes('"') ? text : readsOn(at.piece) ? text.slice(at.to) : "";
		const key = `${at.from}\u0000${at.piece}\u0000${scopeOp ? scopeOp.join(":") : ""}\u0000${more}`;
		if (key === this.last) return;
		this.last = key;
		const tip = tipAt(text, a.caret, { known: this.io.known, scopeOp }, at);
		if (!tip) {
			this.hide();
			return;
		}
		this.made();
		const piece: Run[] = tip.piece.map((x) => (typeof x === "string" ? ["t", x] : ["op", x.op]));
		const said: Run[] = tip.said.map((x) =>
			typeof x === "string" ? ["t", x] : "b" in x ? ["b", x.b] : ["kbd", this.io.key(x.kbd)],
		);
		this.pieceW?.set(piece);
		this.saidW?.set(said);
		if (!this.shown) {
			this.el?.removeClass("is-hidden");
			this.shown = true;
		}
		this.range = [tip.from, tip.to];
		// A phrase's words begin with any letter: only where they lie tells them apart.
		this.lead = at.from === tip.from ? at.piece.slice(0, 1) : null;
		this.say(tip, piece, said);
	}

	/** No tip: a plain word, nothing typed, or turned off. The next tip is read out. */
	private hide(): void {
		this.last = null;
		this.said = null;
		this.range = null;
		this.lead = null;
		// A tip not read out yet is not read out; one read out is taken back.
		this.toSay = this.saying ? "" : null;
		if (!this.shown) return;
		this.el?.addClass("is-hidden");
		this.shown = false;
	}

	/** Read out when what the tip is about changed: another piece, or other words than the values in bold. */
	private say(tip: Tip, piece: readonly Run[], said: readonly Run[]): void {
		const about = `${tip.from}\u0000${piece.map((r) => (r[0] === "op" ? r[1] : "")).join("\u0001")}\u0000${said
			.map((r) => (r[0] === "b" ? "" : r[1]))
			.join("\u0001")}`;
		const words = (runs: readonly Run[]): string => runs.map((r) => r[1]).join("");
		// The same tip, typed on: not read out again, but words still waiting to be read out (the status line
		// not heard yet) are the tip as it is now.
		if (about === this.said) {
			if (this.toSay) this.toSay = `${words(piece)} · ${words(said)}`;
			return;
		}
		this.said = about;
		this.toSay = `${words(piece)} · ${words(said)}`;
	}

	/** The line, made with the first tip. */
	private made(): void {
		if (this.el) return;
		const el = createDiv({ cls: "jet-tip is-hidden" });
		this.parent.insertBefore(el, this.before);
		// The words are laid out in a box of their own, so a change of them is laid out there alone (styles.css).
		const row = el.createDiv({ cls: "jet-tip-in" });
		setIcon(row.createSpan({ cls: "jet-tip-i", attr: { "aria-hidden": "true" } }), "circle-help");
		// What shows is not read out as it changes; the status line is, when the tip is new.
		const x = row.createSpan({ cls: "jet-tip-x", attr: { "aria-hidden": "true" } });
		this.pieceW = new Words(x.createSpan({ cls: "jet-tip-p" }));
		this.saidW = new Words(x.createSpan({ cls: "jet-tip-s" }));
		const end = row.createSpan({ cls: "jet-tip-end", attr: { role: "button" } });
		const key = this.io.helpKey();
		if (key) end.createEl("kbd", { text: key });
		end.appendText("Help");
		end.addEventListener("mousedown", (e) => e.preventDefault());
		end.addEventListener("click", () => this.io.help());
		this.el = el;
	}
}
