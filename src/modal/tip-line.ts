import { setIcon } from "obsidian";
import type { Piece } from "../filters/complete";
import type { KeyAction } from "../keys/keymap";
import { mayTip, type Tip, tipAt } from "../help/tip";
import { NextFrame } from "./next-frame";
import { NextTask } from "./next-task";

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

/**
 * One muted line above the hint strip: what the piece of syntax at the caret does, ending with the help key.
 * A keystroke only notes the box as it is; the line is drawn in a task of its own queued after the keystroke,
 * so after what the keystroke draws (its first results), for the box as the last keystroke before it left it
 * (one task however many keystrokes come first): the keystroke writes nothing to the page, and a tip the box
 * no longer has is never drawn. While no tip can show and none shows (a plain word, the piece most typed, told
 * apart by its first letters), no task is asked for after the first keystroke's, and one asked for an earlier
 * keystroke is given back. The line is made with the first tip; another piece is looked up, and only the
 * words that changed are written. What it says is read out when the tip is new (another piece, or other
 * words); a value typed on inside the same piece is not read out again. It takes its height from the list's
 * view, so no row moves.
 */
export class TipLine {
	private el: HTMLElement | null = null;
	private pieceW: Words | null = null;
	private saidW: Words | null = null;
	/**
	 * Read out politely: what the tip says, when it is new. It is made empty in the first keystroke's task
	 * (nothing is made when Jet opens), and says nothing until a frame has drawn it, so a screen reader knows
	 * it is there before it speaks; it is never hidden, so a tip that comes back after a plain word is heard too.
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
	/** The box as last noted (null: no tip, it is turned off), and the task that draws its tip. */
	private asked: Asked | null = null;
	private readonly task: NextTask;
	/** The frame after the status line is made; from then on it is heard (`heard`), and may speak. */
	private readonly drawn: NextFrame;
	private heard = false;

	constructor(
		private readonly parent: HTMLElement,
		/** The line goes right before this (the hint strip). */
		private readonly before: HTMLElement,
		private readonly io: TipIo,
	) {
		this.task = new NextTask(() => this.draw());
		// A frame's callbacks run just before the page is drawn, so any task from then on runs after it is.
		this.drawn = new NextFrame(parent.win, () => {
			this.heard = true;
			// What it was to say while it was not heard yet: said in the task after that frame.
			if (this.toSay !== null) this.task.request();
		});
	}

	/** The caret is at `caret` in `text`, in the piece `at`: the tip follows in a task after the keystroke. */
	update(text: string, caret: number, at: Piece): void {
		this.ask({ text, caret, at });
	}

	/** Turned off: no tip; one that shows goes in the task after. */
	off(): void {
		this.ask(null);
	}

	/** The window closed: nothing more is drawn or read out. */
	destroy(): void {
		this.asked = null;
		this.task.close();
		this.drawn.cancel();
	}

	private ask(a: Asked | null): void {
		this.asked = a;
		// The first keystroke's task makes the status line, so it is in the page before a tip is read out.
		if (this.shown || (a && ((!this.sayEl && a.text) || mayTip(a.at.piece, a.text)))) this.task.request();
		// Nothing to draw: a task asked for an earlier keystroke would find nothing either.
		else this.task.cancel();
	}

	/** The task: the tip for the box as last noted, then what the status line says, once it is heard. */
	private draw(): void {
		if (!this.sayEl) {
			this.sayEl = createSpan({ cls: "jet-sr jet-tip-say", attr: { role: "status", "aria-live": "polite" } });
			this.parent.insertBefore(this.sayEl, this.before);
			// Two tasks can run before the page is drawn: the next frame tells when it has been.
			this.drawn.request();
		}
		this.render();
		if (this.toSay === null || !this.heard) return;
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
		const key = `${at.from}\u0000${at.piece}\u0000${scopeOp ? scopeOp.join(":") : ""}\u0000${text.includes('"') ? text : ""}`;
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
		this.say(tip, piece, said);
	}

	/** No tip: a plain word, nothing typed, or turned off. The next tip is read out. */
	private hide(): void {
		this.last = null;
		this.said = null;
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
