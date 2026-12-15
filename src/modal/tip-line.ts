import { setIcon } from "obsidian";
import { pieceAt } from "../filters/complete";
import type { KeyAction } from "../keys/keymap";
import { type TipFacts, tipAt } from "../help/tip";

/** What the line needs of the window. */
export type TipIo = {
	/** Help's key as the hints write it ("" when it has none here). */
	helpKey(): string;
	/** An action's key as the hints write it (your keys). */
	key(a: KeyAction): string;
	/** Its ⌃ Help: open help. */
	help(): void;
};

/**
 * One muted line above the hint strip: what the piece of syntax at the caret does, ending with the help key.
 * It is made the first time there is a tip; it is looked up again only when the caret is in another piece,
 * and hidden on a plain word. It takes its height from the list's view, so no row moves.
 */
export class TipLine {
	private el: HTMLElement | null = null;
	/** The piece last looked up (where it starts, and its text). */
	private last: string | null = null;

	constructor(
		private readonly parent: HTMLElement,
		/** The line goes right before this (the hint strip). */
		private readonly before: HTMLElement,
		private readonly io: TipIo,
	) {}

	/** The caret is at `caret` in `text`. */
	update(text: string, caret: number, facts: TipFacts): void {
		const p = pieceAt(text, caret);
		const op = facts.scopeOp;
		const key = `${p.from}\u0000${p.piece}\u0000${op ? op.join(":") : ""}\u0000${text.includes('"') ? text : ""}`;
		if (key === this.last) return;
		this.last = key;
		const tip = p.piece ? tipAt(text, caret, facts) : null;
		if (!tip) {
			this.el?.addClass("is-hidden");
			return;
		}
		const el = this.made();
		el.removeClass("is-hidden");
		const said = el.querySelector(".jet-tip-x") as HTMLElement;
		said.empty();
		const piece = said.createSpan({ cls: "jet-tip-p" });
		for (const x of tip.piece)
			if (typeof x === "string") piece.appendText(x);
			else piece.createSpan({ cls: "jet-hp-op", text: x.op });
		// Heard between the piece and what it does; the gap shows it.
		said.createSpan({ cls: "jet-sr", text: " · " });
		const words = said.createSpan({ cls: "jet-tip-s" });
		for (const x of tip.said)
			if (typeof x === "string") words.appendText(x);
			else if ("b" in x) words.createEl("b", { text: x.b });
			else words.createEl("kbd", { text: this.io.key(x.kbd) });
	}

	/** No tip (turned off). */
	hide(): void {
		this.el?.addClass("is-hidden");
		this.last = null;
	}

	private made(): HTMLElement {
		if (this.el) return this.el;
		const el = createDiv({ cls: "jet-tip" });
		this.parent.insertBefore(el, this.before);
		setIcon(el.createSpan({ cls: "jet-tip-i", attr: { "aria-hidden": "true" } }), "circle-help");
		// Only the tip itself is read out, politely; the Help button beside it is not.
		el.createSpan({ cls: "jet-tip-x", attr: { role: "status", "aria-live": "polite" } });
		const end = el.createSpan({ cls: "jet-tip-end", attr: { role: "button" } });
		const key = this.io.helpKey();
		if (key) end.createEl("kbd", { text: key });
		end.appendText("Help");
		end.addEventListener("mousedown", (e) => e.preventDefault());
		end.addEventListener("click", () => this.io.help());
		this.el = el;
		return el;
	}
}
