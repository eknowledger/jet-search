/**
 * The line under the search box: on the left, how Jet reads the search (`Only … · ranked by …`), in icons or in
 * words, or a date it cannot read; on the right, what a key would do (⇥'s fix, the brackets a dotted joiner would
 * get). It keeps its height when it has nothing to say, so the rows never move. Drawn again only when what it says
 * changes.
 */
import { setIcon } from "obsidian";
import type { Readout as LineStyle } from "../data";
import { missOf, readout, type Say, type Term } from "../query/readout";
import type { Read } from "../query/types";
import { KIND_ICON } from "./box-chips";

/** A key and what it does now: in words, or the grouping ⇥ would write (a dotted joiner's preview). */
export type LineHint = { key: string; text: string } | { key: string; join: Say };

/** A term's value as the line writes it: a tag without its `#` beside the tag's icon. */
const shown = (t: Term, icons: boolean): string =>
	t.kind === "word" ? (t.text ?? t.value) : icons && t.kind === "tag" ? t.value.replace(/^#/u, "") : t.value;

/** A part in words, the sentence's vocabulary; brackets where an or sits in an and, or an and in an or. */
const inWords = (s: Say, within?: "and" | "or"): string => {
	if (s.t === "term") return s.kind === "word" ? shown(s, false) : `${s.key} ${s.value}`.trim();
	const joined = s.items.map((x) => inWords(x, s.t)).join(` ${s.t} `);
	return within && within !== s.t ? `(${joined})` : joined;
};

export class ReadoutLine {
	readonly el: HTMLElement;
	private readonly sayEl: HTMLElement;
	private readonly keysEl: HTMLElement;
	/** What is drawn, as a key: the same reading, style and hints draw nothing. */
	private drawn = "";
	/** The frame that marks what does not fit (faded at its end), once per drawing. */
	private cutFrame = 0;

	constructor(parent: HTMLElement, before: HTMLElement | null = null) {
		this.el = createDiv({ cls: "jet-rl" });
		parent.insertBefore(this.el, before);
		this.sayEl = this.el.createDiv({ cls: "jet-rl-say" });
		this.keysEl = this.el.createDiv({ cls: "jet-rl-keys" });
	}

	draw(r: Read | null, style: LineStyle, hints: readonly LineHint[]): void {
		const miss = r ? missOf(r) : null;
		const o = r && !miss && style !== "none" ? readout(r) : null;
		const key = JSON.stringify([style, miss?.says ?? null, o, hints]);
		if (key === this.drawn) return;
		this.drawn = key;
		const say = this.sayEl;
		say.empty();
		if (miss) {
			// Muted words after a small red ✕: the wavy line in the box is the red part.
			setIcon(say.createSpan({ cls: "jet-rl-bad", attr: { "aria-hidden": "true" } }), "x");
			say.createSpan({ cls: "jet-rl-miss", text: miss.says });
		} else if (o && (o.must.length || o.ranked.length)) {
			if (style === "icons") this.icons(say, o.must, o.ranked, o.whole);
			else this.words(say, o.must, o.ranked, o.whole);
		}
		const keys = this.keysEl;
		keys.empty();
		// A join's preview may give way too (with a fade); a hint in words is kept whole.
		keys.toggleClass(
			"has-join",
			hints.some((h) => "join" in h),
		);
		for (const h of hints) {
			const k = keys.createSpan({ cls: "join" in h ? "jet-rl-hint is-join" : "jet-rl-hint" });
			k.createEl("kbd", { text: h.key });
			if ("text" in h) k.appendText(h.text);
			else if (style === "text") k.appendText(`join: ${inWords(h.join)}`);
			else {
				k.createSpan({ cls: "jet-rl-lbl", text: "join:" });
				this.part(k, h.join);
			}
		}
		// What does not fit fades at its end (read once the line is laid out, before it is painted).
		const win = this.el.win ?? window;
		win.cancelAnimationFrame(this.cutFrame);
		this.cutFrame = win.requestAnimationFrame(() => {
			for (const e of [say, ...keys.querySelectorAll<HTMLElement>(".is-join")])
				e.toggleClass("is-cut", e.scrollWidth > e.clientWidth + 1);
		});
	}

	/** `Only [#home] and ([status draft] or [edited 2025]) · ranked by [tiles]`. */
	private icons(el: HTMLElement, must: readonly Say[], ranked: readonly Term[], whole: boolean): void {
		if (must.length) {
			el.createSpan({ cls: "jet-rl-lbl", text: "Only" });
			must.forEach((s, i) => {
				if (i) el.createSpan({ cls: "jet-rl-jn", text: "and" });
				this.part(el, s, whole ? undefined : "and");
			});
		}
		if (ranked.length) {
			el.createSpan({ cls: "jet-rl-lbl", text: must.length ? "· ranked by" : "Ranked by" });
			for (const t of ranked) this.term(el, t);
		}
	}

	/** `Only tagged #home and (status draft or edited 2025) · ranked by tiles`. */
	private words(el: HTMLElement, must: readonly Say[], ranked: readonly Term[], whole: boolean): void {
		const t = el.createSpan({ cls: "jet-rl-text" });
		if (must.length) {
			t.appendText("Only ");
			t.createEl("b", { text: must.map((s) => inWords(s, whole ? undefined : "and")).join(" and ") });
		}
		if (ranked.length) {
			t.appendText(must.length ? " · ranked by " : "Ranked by ");
			t.createEl("b", { text: ranked.map((x) => shown(x, false)).join(" ") });
		}
	}

	private part(el: HTMLElement, s: Say, within?: "and" | "or"): void {
		if (s.t === "term") {
			this.term(el, s);
			return;
		}
		const group = !!within && within !== s.t;
		if (group) el.createSpan({ cls: "jet-rl-br", text: "(" });
		s.items.forEach((x, i) => {
			if (i) el.createSpan({ cls: "jet-rl-jn", text: s.t });
			this.part(el, x, s.t);
		});
		if (group) el.createSpan({ cls: "jet-rl-br", text: ")" });
	}

	/** A flat token: the kind's icon, the key where the icon cannot tell, the value. */
	private term(el: HTMLElement, t: Term): void {
		const tk = el.createSpan({ cls: `jet-rl-tk${t.offer ? " is-offer" : ""}` });
		setIcon(tk.createSpan({ cls: "jet-rl-ic", attr: { "aria-hidden": "true" } }), KIND_ICON[t.kind]);
		const v = tk.createSpan();
		if (t.keyOnIcon) {
			v.createSpan({ cls: "jet-rl-k", text: t.key });
			v.appendText(" ");
		}
		v.appendText(shown(t, true));
	}
}
