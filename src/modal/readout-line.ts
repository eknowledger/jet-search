/**
 * The line under the search box: on the left, how Jet reads the search (`Only … · ranked by …`), in icons or in
 * words, or a date it cannot read; on the right, what a key would do (⇥'s fix, the brackets a dotted joiner would
 * get). It keeps its height when it has nothing to say, so the rows never move. Each side is drawn again only when
 * what it says changes, and then in place: the parts that stay keep their nodes, and only the words that changed
 * are written. What does not fit ends in an ellipsis, laid out by the page (nothing is measured).
 */
import { setIcon } from "obsidian";
import type { Readout as LineStyle } from "../data";
import { missOf, readout, type Say, type Term, termWords } from "../query/readout";
import type { Read } from "../query/types";
import { KIND_ICON } from "./box-chips";

/** A key and what it does now: in words, or the grouping ⇥ would write (a dotted joiner's preview). */
export type LineHint = { key: string; text: string } | { key: string; join: Say };

/**
 * One part of the line: a label, a joiner, a bracket (`text`), or a token (`icon`, with its key where it shows, and
 * the kind of one scope of a shared name, muted, after it).
 */
type Part = { cls: string; text: string; icon?: string; key?: string; sub?: string };

/** A term's value as the line writes it: a tag without its `#` beside the tag's icon. */
const shown = (t: Term, icons: boolean): string =>
	t.kind === "word" ? (t.text ?? t.value) : icons && t.kind === "tag" ? t.value.replace(/^#/u, "") : t.value;

/** A stretch of the line in words; `sub`: a scope's kind, muted. */
type Seg = { text: string; sub?: true };

/** A part in words, the sentence's vocabulary; brackets where an or sits in an and, or an and in an or. */
const segsOf = (s: Say, within?: "and" | "or"): Seg[] => {
	if (s.t === "term") {
		if (s.kind === "word") return [{ text: s.out ? `without ${s.value}` : shown(s, false) }];
		return s.sub
			? [{ text: `${s.key} ${s.value}`.trim() }, { text: ` (${s.sub})`, sub: true }]
			: [{ text: termWords(s) }];
	}
	const out: Seg[] = [];
	const group = !!within && within !== s.t;
	if (group) out.push({ text: "(" });
	s.items.forEach((x, i) => {
		if (i) out.push({ text: ` ${s.t} ` });
		out.push(...segsOf(x, s.t));
	});
	if (group) out.push({ text: ")" });
	return out;
};

const inWords = (s: Say, within?: "and" | "or"): string =>
	segsOf(s, within)
		.map((x) => x.text)
		.join("");

const token = (t: Term): Part => ({
	cls: `jet-rl-tk${t.offer ? " is-offer" : ""}`,
	text: shown(t, true),
	icon: KIND_ICON[t.kind],
	...(t.sub ? { sub: t.sub } : {}),
	...(t.keyOnIcon ? { key: t.key } : {}),
});

/** A part of the reading as tokens, joiners and brackets (brackets where an or sits in an and, or the other way). */
const partsOf = (out: Part[], s: Say, within?: "and" | "or"): void => {
	if (s.t === "term") {
		out.push(token(s));
		return;
	}
	const group = !!within && within !== s.t;
	if (group) out.push({ cls: "jet-rl-br", text: "(" });
	s.items.forEach((x, i) => {
		if (i) out.push({ cls: "jet-rl-jn", text: s.t });
		partsOf(out, x, s.t);
	});
	if (group) out.push({ cls: "jet-rl-br", text: ")" });
};

/** `Only [#home] and ([status draft] or [edited 2025]) · ranked by [tiles]`. */
const iconParts = (must: readonly Say[], ranked: readonly Term[], whole: boolean): Part[] => {
	const out: Part[] = [];
	if (must.length) {
		out.push({ cls: "jet-rl-lbl", text: "Only" });
		must.forEach((s, i) => {
			if (i) out.push({ cls: "jet-rl-jn", text: "and" });
			partsOf(out, s, whole ? undefined : "and");
		});
	}
	if (ranked.length) {
		out.push({ cls: "jet-rl-lbl", text: must.length ? "· ranked by" : "Ranked by" });
		for (const t of ranked) out.push(token(t));
	}
	return out;
};

/** `Only tagged #home and (status draft or edited 2025) · ranked by tiles`: plain words and the parts in bold. */
const wordParts = (must: readonly Say[], ranked: readonly Term[], whole: boolean): Part[] => {
	const out: Part[] = [];
	if (must.length) {
		out.push({ cls: "jet-rl-lbl", text: "Only " });
		const segs = must.flatMap((s, i) => [
			...(i ? [{ text: " and " }] : []),
			...segsOf(s, whole ? undefined : "and"),
		]);
		// In bold, a scope's kind muted: runs of the same look are one part.
		for (const x of segs) {
			const cls = x.sub ? "jet-rl-b jet-rl-sub" : "jet-rl-b";
			const last = out.at(-1);
			if (last?.cls === cls) last.text += x.text;
			else out.push({ cls, text: x.text });
		}
	}
	if (ranked.length) {
		out.push({ cls: "jet-rl-lbl", text: must.length ? " · ranked by " : "Ranked by " });
		out.push({ cls: "jet-rl-b", text: ranked.map((x) => shown(x, false)).join(" ") });
	}
	return out;
};

/** A part's node: a span with its words; a token's holds its icon, its key and its value. */
const make = (doc: Document, p: Part): HTMLElement => {
	const el = doc.createElement("span");
	if (p.icon !== undefined) {
		const i = el.appendChild(doc.createElement("span"));
		i.className = "jet-rl-ic";
		i.setAttribute("aria-hidden", "true");
		el.appendChild(doc.createElement("span")).className = "jet-rl-k";
		el.appendChild(doc.createTextNode(""));
		el.appendChild(doc.createElement("span")).className = "jet-rl-sub";
	}
	return el;
};

/** The parts written into `box` in place: a node is made only for a part of another sort, words only where they changed. */
const sync = (box: HTMLElement, parts: readonly Part[]): void => {
	const doc = box.ownerDocument;
	parts.forEach((p, i) => {
		let el = box.children[i] as HTMLElement | undefined;
		const isToken = p.icon !== undefined;
		if (!el || (el.firstElementChild?.className === "jet-rl-ic") !== isToken) {
			const fresh = make(doc, p);
			if (el) box.replaceChild(fresh, el);
			else box.appendChild(fresh);
			el = fresh;
		}
		if (el.className !== p.cls) el.className = p.cls;
		if (!isToken) {
			if (el.textContent !== p.text) el.textContent = p.text;
			return;
		}
		const [ic, k] = [el.children[0] as HTMLElement, el.children[1] as HTMLElement];
		if (ic.dataset.icon !== p.icon) {
			ic.empty();
			setIcon(ic, p.icon as string);
			ic.dataset.icon = p.icon;
		}
		const key = p.key ? `${p.key} ` : "";
		if (k.textContent !== key) k.textContent = key;
		const v = el.childNodes[2] as Text;
		if (v.nodeValue !== p.text) v.nodeValue = p.text;
		const sub = p.sub ? ` (${p.sub})` : "";
		const subEl = el.children[2] as HTMLElement;
		if (subEl.textContent !== sub) subEl.textContent = sub;
	});
	while (box.children.length > parts.length) box.lastElementChild?.remove();
};

export class ReadoutLine {
	readonly el: HTMLElement;
	private readonly sayEl: HTMLElement;
	private readonly keysEl: HTMLElement;
	/** What the left side was drawn from: the same draws nothing. */
	private read: Read | null | undefined = undefined;
	private style: LineStyle | null = null;

	constructor(parent: HTMLElement, before: HTMLElement | null = null) {
		this.el = createDiv({ cls: "jet-rl" });
		parent.insertBefore(this.el, before);
		this.sayEl = this.el.createDiv({ cls: "jet-rl-say" });
		this.keysEl = this.el.createDiv({ cls: "jet-rl-keys" });
	}

	draw(r: Read | null, style: LineStyle, hints: readonly LineHint[]): void {
		// The same reading draws nothing (the box keeps one reading while its text and context stay).
		if (r !== this.read || style !== this.style) {
			this.read = r;
			this.style = style;
			const miss = r ? missOf(r) : null;
			const o = r && !miss && style !== "none" ? readout(r) : null;
			// Muted words after a small red ✕ for a miss: the wavy line in the box is the red part.
			const parts: Part[] = miss
				? [
						{ cls: "jet-rl-bad", text: "", icon: "x" },
						{ cls: "jet-rl-miss", text: miss.says },
					]
				: o && (o.must.length || o.ranked.length)
					? style === "icons"
						? iconParts(o.must, o.ranked, o.whole)
						: wordParts(o.must, o.ranked, o.whole)
					: // A filter being typed is all there is: it is not searched until it is finished.
						r?.typing && style !== "none"
						? [{ cls: "jet-rl-lbl", text: "Typing a filter…" }]
						: [];
			// In words the parts carry their own spaces; tokens are set apart by the line's own spacing.
			this.sayEl.toggleClass("is-words", !miss && style === "text");
			// Written in place: what stayed the same is not touched.
			sync(this.sayEl, parts);
		}
		// Written in place too: a hint that stays is not touched.
		this.drawKeys(style, hints);
		// Saying nothing on either side, it takes the window's own background (a class that stays is not written).
		this.el.toggleClass("is-blank", !this.sayEl.firstChild && !this.keysEl.firstChild);
	}

	/**
	 * The keys on the right, in place as the left side is: a hint keeps its nodes while it says the same sort of
	 * thing, and a join's preview, which changes as you type, writes only its words that changed.
	 */
	private drawKeys(style: LineStyle, hints: readonly LineHint[]): void {
		const keys = this.keysEl;
		// A join's preview may give way (it ends in an ellipsis); a hint in words is kept whole.
		keys.toggleClass(
			"has-join",
			hints.some((h) => "join" in h),
		);
		hints.forEach((h, i) => {
			const parts = "join" in h && style !== "text";
			const form = parts ? "parts" : "words";
			let k = keys.children[i] as HTMLElement | undefined;
			if (!k || k.dataset.form !== form) {
				const fresh = createSpan({ attr: { "data-form": form } });
				fresh.createEl("kbd");
				fresh.createSpan();
				if (k) keys.replaceChild(fresh, k);
				else keys.appendChild(fresh);
				k = fresh;
			}
			const cls = "join" in h ? "jet-rl-hint is-join" : "jet-rl-hint";
			if (k.className !== cls) k.className = cls;
			const [kbd, body] = [k.children[0] as HTMLElement, k.children[1] as HTMLElement];
			// A join's preview, in words or as parts, gives way with an ellipsis; a hint in words is kept whole.
			body.toggleClass("jet-rl-join", "join" in h);
			if (kbd.textContent !== h.key) kbd.textContent = h.key;
			if (!("join" in h)) {
				if (body.textContent !== h.text) body.textContent = h.text;
			} else if (!parts) {
				const t = `join: ${inWords(h.join)}`;
				if (body.textContent !== t) body.textContent = t;
			} else {
				const list: Part[] = [{ cls: "jet-rl-lbl", text: "join:" }];
				partsOf(list, h.join);
				sync(body, list);
			}
		});
		while (keys.children.length > hints.length) keys.lastElementChild?.remove();
	}
}
