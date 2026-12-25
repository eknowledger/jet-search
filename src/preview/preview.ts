import { type App, Component, loadPdfJs, MarkdownRenderer, setIcon, type TFile } from "obsidian";
import { answerSpans } from "../answers/answers";
import { findHits } from "../excerpt/excerpt";
import { crumb, shortLabel, titleOf } from "../modal/format";
import { FilePicture, freePictures, type PdfJsLib } from "./file-picture";
import { sectionAround } from "./section";
import { warned } from "../diag/diag";

export type PreviewAction = "link" | "split" | "open";

/** The header's crumb, title and hit line say all of themselves on hover (they are cut when long). */
const setFull = (el: HTMLElement, text: string, full = text): void => {
	el.setText(text);
	el.setAttr("title", full);
};

/** A PDF's page is drawn this long after its text shows: arrowing through results opens no PDF. */
const PICTURE_REST_MS = 150;

/** What tells one PDF from another for the preview: its path and when it last changed. */
const pdfKey = (file: TFile): string => `${file.path}:${file.stat.mtime}`;

/** Properties shown under the title, in this order when present. */
const PROPS = ["type", "status", "project", "area", "created", "date", "tags"];

/**
 * The preview pane: the selected note's breadcrumb, title and
 * properties pinned, and the section around the hit rendered by Obsidian, every hit marked and ticked
 * on a rail; ⌘G / ⇧⌘G walk them. Each render has its own child Component, unloaded when the selection
 * changes. If rendering fails the pane shows the plain text instead.
 */
export class Preview {
	readonly el: HTMLElement;
	private readonly headEl: HTMLElement;
	private bodyEl: HTMLElement;
	private readonly ticksEl: HTMLElement;
	private readonly countEl: HTMLElement;
	private comp: Component | null = null;
	private marks: HTMLElement[] = [];
	private cur = 0;
	private token = 0;
	path: string | null = null;
	/** The file itself above its text (a PDF's page, an image), drawn once the selection rests a little more. */
	private readonly picture = new FilePicture(() => loadPdfJs() as Promise<PdfJsLib>);
	private pictureTimer: number | null = null;

	constructor(
		private readonly app: App,
		parent: HTMLElement,
		private readonly act: (action: PreviewAction, path: string) => void,
		/** Your keys for its buttons, shown in their tooltips. */
		keys: { prev: string; next: string; link: string; split: string; open: string } = {
			prev: "⌘⇧G",
			next: "⌘G",
			link: "⌘C",
			split: "⌘⌥↵",
			open: "↵",
		},
	) {
		this.el = parent.createDiv({ cls: "jet-pv" });
		const card = this.el.createDiv({ cls: "jet-pc" });
		this.headEl = card.createDiv({ cls: "jet-phd" });
		const pa = this.headEl.createDiv({ cls: "jet-pa" });
		const nav = pa.createDiv({ cls: "jet-hitnav" });
		const hb = nav.createDiv({ cls: "jet-hb" });
		const up = hb.createSpan({ attr: { "aria-label": `Previous hit (${keys.prev})` } });
		setIcon(up, "chevron-up");
		const down = hb.createSpan({ attr: { "aria-label": `Next hit (${keys.next})` } });
		setIcon(down, "chevron-down");
		// A click keeps the focus in the search box.
		for (const b of [up, down]) b.addEventListener("mousedown", (e) => e.preventDefault());
		up.addEventListener("click", () => this.step(-1));
		down.addEventListener("click", () => this.step(1));
		this.countEl = nav.createSpan({ cls: "jet-hc" });
		pa.createDiv({ cls: "jet-sp" });
		const acts = pa.createDiv({ cls: "jet-pacts" });
		for (const [a, icon, label] of [
			["link", "link", `Copy link (${keys.link})`],
			["split", "columns-2", `Open to the side (${keys.split})`],
			["open", "arrow-up-right", `Open (${keys.open})`],
		] as const) {
			const b = acts.createSpan({ cls: "jet-pb", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("mousedown", (e) => e.preventDefault());
			b.addEventListener("click", () => this.path && this.act(a, this.path));
		}
		this.headEl.createDiv({ cls: "jet-pcr" });
		this.headEl.createDiv({ cls: "jet-pti" });
		this.headEl.createDiv({ cls: "jet-ppr" });
		const wrap = card.createDiv({ cls: "jet-pbody" });
		this.bodyEl = wrap.createDiv({ cls: "jet-pin markdown-rendered" });
		this.ticksEl = wrap.createDiv({ cls: "jet-ticks" });
	}

	/**
	 * Show a note: around `offset` (the excerpt's hit), with `terms` marked. `answer` (experiment):
	 * the line that answers the question, outlined and labelled, and the preview at it.
	 */
	async show(
		file: TFile,
		terms: readonly string[],
		offset?: number,
		answer?: { line: string; question: string },
	): Promise<void> {
		const token = ++this.token;
		this.path = file.path;
		this.stopPicture();
		this.picture.keep(null);
		this.unload();
		const head = this.headEl;
		setFull(
			head.querySelector(".jet-pcr") as HTMLElement,
			crumb(file.path, 4) || "/",
			file.path.split("/").slice(0, -1).join("/") || "/",
		);
		setFull(head.querySelector(".jet-pti") as HTMLElement, titleOf(file.path));
		this.props(file);
		const text = await this.app.vault.cachedRead(file);
		if (token !== this.token) return;
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatterPosition;
		const bodyStart = fm ? Math.min(text.length, fm.end.offset) : 0;
		const { from, to } = sectionAround(text, bodyStart, offset);
		this.comp = new Component();
		this.comp.load();
		// Rendered off the page, then swapped in: Obsidian reads styles as it renders, and each read on the
		// page would lay it out again (a dropped frame or more per note). The note before stays until then,
		// its pictures too: a picture in both is still loaded when the next note asks for it.
		const fresh = createDiv({ cls: "jet-pin markdown-rendered" });
		try {
			await MarkdownRenderer.render(this.app, text.slice(from, to), fresh, file.path, this.comp);
		} catch (e) {
			warned("preview.render", "Jet Search: preview could not render; showing the text", e);
			fresh.empty();
			fresh.createEl("pre", { cls: "jet-plain", text: text.slice(from, to) });
		}
		if (token !== this.token) return;
		this.replaceBody(fresh);
		this.mark(terms);
		if (answer) this.outline(answer.line, answer.question);
	}

	/**
	 * Answers (experiment): the rendered block that holds the answer line (its list item, table row or
	 * paragraph) outlined, labelled "Closest to your question", and scrolled to; the hit walk starts
	 * at its first mark.
	 */
	private outline(line: string, question: string): void {
		const words = (s: string): string =>
			s
				.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
				.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
				// Letters, digits and % only: a table row's cells run together as rendered.
				.replace(/[^\p{L}\p{N}%]+/gu, "")
				.toLowerCase();
		// Without its list marker or quote: the rendered item has none (an ordered list's number included).
		const want = words(line.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)+/u, "")).slice(0, 60);
		if (want.length < 6) return;
		let best: HTMLElement | null = null;
		for (const el of Array.from(
			this.bodyEl.querySelectorAll<HTMLElement>("li, tr, p, blockquote, td, h1, h2, h3, h4, h5, h6"),
		)) {
			if (!words(el.textContent ?? "").includes(want)) continue;
			// The smallest block holding it: a list item, not the list around it.
			if (!best || best.contains(el)) best = el;
		}
		if (!best) return;
		// A table's line is its row: a cell alone would break the table's layout.
		if (best.matches("td, th")) best = best.closest("tr") ?? best;
		best.addClass("jet-answer");
		// The answer's figures coloured, as in the row.
		const doc = best.ownerDocument;
		const walker = doc.createTreeWalker(best, NodeFilter.SHOW_TEXT);
		const nodes: Text[] = [];
		for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
		for (const node of nodes) {
			let rest: Text = node;
			let done = 0;
			for (const [a, b] of answerSpans(question, node.data)) {
				const mid = rest.splitText(a - done);
				rest = mid.splitText(b - a);
				const span = createSpan({ cls: "jet-num" });
				mid.replaceWith(span);
				span.append(mid);
				done = b;
			}
		}
		const label = createSpan({ cls: "jet-alabel", text: "Closest to your question" });
		// In a table, the label goes in the row's first cell (a row holds cells only).
		const at = best.tagName === "TR" ? ((best.firstElementChild as HTMLElement | null) ?? best) : best;
		at.prepend(label);
		const first = this.marks.findIndex((m) => best?.contains(m));
		if (first >= 0) {
			this.marks[this.cur]?.removeClass("is-current");
			this.cur = first - 1;
			this.step(1);
		} else best.scrollIntoView({ block: "center" });
	}

	/**
	 * Show a file: its pages that hold the words as chips, and one page's text from the files index,
	 * the words marked. Nothing of the file itself is read here: the index already holds its text.
	 */
	showFile(
		file: TFile,
		f: {
			badge: string;
			/** The file's kind ("pdf", "image"...): a PDF's page and an image are drawn above the text. */
			kind?: string;
			/** The search's words, marked on the drawn page. */
			terms?: readonly string[];
			/** The word still being typed: a longer word it starts is marked too, as in the list. */
			typing?: string;
			/** A page's text from the index, for a page the row came without (rows below the first few). */
			more?: (
				n: number,
			) => Promise<{ label: string; text: string; marks: ReadonlyArray<readonly [number, number]> } | null>;
			pages: number;
			size?: number;
			units: ReadonlyArray<{
				n: number;
				label: string;
				text?: string;
				marks?: ReadonlyArray<readonly [number, number]>;
			}>;
		},
		page: number,
	): void {
		this.token++;
		this.path = file.path;
		this.stopPicture();
		this.unload();
		const head = this.headEl;
		const name = file.path.split("/").pop() ?? file.path;
		setFull(
			head.querySelector(".jet-pcr") as HTMLElement,
			crumb(file.path, 4) || "/",
			file.path.split("/").slice(0, -1).join("/") || "/",
		);
		setFull(head.querySelector(".jet-pti") as HTMLElement, name.replace(/\.[^.]+$/u, ""), name);
		const props = head.querySelector(".jet-ppr") as HTMLElement;
		props.empty();
		const prop = (k: string, v: string): void => {
			const row = props.createDiv({ cls: "jet-pp" });
			row.createSpan({ cls: "jet-k", text: k });
			row.createSpan({ cls: "jet-v", text: v });
		};
		prop("kind", f.badge);
		if (f.pages > 1) prop("pages", f.pages.toLocaleString());
		const size = f.size ?? file.stat.size;
		prop("size", size >= 1e6 ? `${(size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1e3))} KB`);
		prop("edited", new Date(file.stat.mtime).toLocaleDateString());
		const pages = f.units.filter((u) => u.n > 0);
		// Found by its name (or properties) alone; a file listed by filters alone, no word typed, has no unit at all.
		const named = f.units.some((u) => u.n === 0);
		const token = this.token;
		const draw = (n: number): void => {
			// A PDF's page drawn above the text: its first when only the name matched.
			const shown = n > 0 ? n : 1;
			this.picture.keep(f.kind === "pdf" ? { key: pdfKey(file), n: shown } : null);
			const fresh = createDiv({ cls: "jet-pin" });
			const at = pages.findIndex((u) => u.n === n);
			if (pages.length) {
				const chips = fresh.createDiv({ cls: "fx-pages" });
				// Pages for paged files; parts for the rest (a text file's windows, a sheet's rows).
				const noun = f.badge === "PDF" ? "page" : "part";
				chips.appendText(
					pages.length === 1
						? `The ${noun} with your words `
						: `${noun === "page" ? "Pages" : "Parts"} with your words `,
				);
				for (const u of pages) {
					const c = chips.createSpan({ cls: `fx-pg${u.n === n ? " is-on" : ""}`, text: String(u.n) });
					c.addEventListener("mousedown", (e) => e.preventDefault());
					c.addEventListener("click", () => draw(u.n));
				}
			}
			// The file itself: a PDF's page, an image as the picture.
			if (f.kind === "pdf" || f.kind === "image") {
				const pic = fresh.createDiv({ cls: `fx-pv-pic is-${f.kind}` });
				if (f.kind === "image") this.picture.image(this.app.vault.getResourcePath(file), pic);
				else this.pagePicture(file, f, shown, pic, () => this.token === token && this.bodyEl === fresh);
			}
			const u = pages[at];
			if (!u) {
				fresh.createDiv({
					cls: "fx-pin",
					text: page === 0 && !pages.length && named ? "Its name matched; no page holds the words." : "",
				});
			} else {
				const box = fresh.createDiv({ cls: "fx-page" });
				const fill = (label: string, text: string, marks: ReadonlyArray<readonly [number, number]>): void => {
					box.empty();
					const full = label || `page ${u.n}`;
					box.createEl("h5", { text: shortLabel(full).toUpperCase(), attr: { title: full } });
					let pos = 0;
					let first = true;
					for (const [a, b] of [...marks].sort((x, y) => x[0] - y[0])) {
						if (a < pos) continue;
						box.appendText(text.slice(pos, a));
						box.createEl("mark", { cls: `jet-pmark${first ? " is-current" : ""}`, text: text.slice(a, b) });
						first = false;
						pos = b;
					}
					box.appendText(text.slice(pos));
				};
				fill(u.label, u.text ?? "", u.marks ?? []);
				// The row's line first; then a page's worth of its text from the index (a row below the first
				// few comes without a line at all).
				if (f.more) {
					const at = u.n;
					void f
						.more(at)
						.then((x) => {
							if (this.token !== token || this.bodyEl !== fresh) return;
							if (x?.text && x.text.length > (u.text?.length ?? 0))
								fill(x.label || u.label, x.text, x.marks);
							else if (!u.text) box.appendText("This page has no text in the index.");
						})
						.catch(() => undefined);
				} else if (!u.text) box.appendText("This page has no text in the index.");
			}
			this.replaceBody(fresh);
			this.ticksEl.empty();
			const label = u ? u.label || `page ${u.n}` : "";
			const hit = u ? ` · hit ${at + 1} of ${pages.length}` : page === 0 && named ? "name only" : "";
			setFull(this.countEl, u ? `${shortLabel(label)}${hit}` : hit, `${label}${hit}`);
		};
		draw(page > 0 ? page : (pages[0]?.n ?? 0));
	}

	/** A PDF's page above its text, once the selection has rested a little more than the text waits. */
	private pagePicture(
		file: TFile,
		f: { terms?: readonly string[]; typing?: string; size?: number },
		n: number,
		box: HTMLElement,
		alive: () => boolean,
	): void {
		this.stopPicture();
		this.pictureTimer = window.setTimeout(() => {
			this.pictureTimer = null;
			if (!alive()) return;
			void this.picture
				.pdf(
					{
						url: this.app.vault.getResourcePath(file),
						key: pdfKey(file),
						size: f.size ?? file.stat.size,
						n,
						terms: f.terms ?? [],
						...(f.typing ? { typing: f.typing } : {}),
					},
					box,
					alive,
				)
				.then((ok) => {
					if (!ok && alive()) box.remove();
				});
		}, PICTURE_REST_MS);
	}

	private stopPicture(): void {
		if (this.pictureTimer !== null) window.clearTimeout(this.pictureTimer);
		this.pictureTimer = null;
		this.picture.cancel();
	}

	clear(): void {
		this.stopPicture();
		this.picture.close();
		this.token++;
		this.path = null;
		this.unload();
		this.emptyBody();
		this.ticksEl.empty();
		this.countEl.setText("");
		this.countEl.removeAttribute("title");
		// The title, path and properties go too: nothing of the last note is left to act on.
		for (const c of [".jet-pcr", ".jet-pti", ".jet-ppr"]) {
			const el = this.headEl.querySelector<HTMLElement>(c);
			el?.empty();
			el?.removeAttribute("title");
		}
	}

	/** ⌘G / ⇧⌘G: the next or previous hit. */
	step(d: number): void {
		if (!this.marks.length) return;
		this.marks[this.cur]?.removeClass("is-current");
		this.cur = (this.cur + d + this.marks.length) % this.marks.length;
		const m = this.marks[this.cur];
		m?.addClass("is-current");
		m?.scrollIntoView({ block: "center" });
		this.countEl.setText(`${this.cur + 1} of ${this.marks.length}`);
	}

	/** ⌥↑ / ⌥↓: scroll the preview. */
	scroll(d: number): void {
		this.bodyEl.parentElement?.scrollBy({ top: d * 120 });
	}

	destroy(): void {
		this.clear();
		this.el.remove();
	}

	private unload(): void {
		this.comp?.unload();
		this.comp = null;
		this.marks = [];
		this.cur = 0;
	}

	/** Put `fresh` in the body's place; the pictures drawn in the old one go with it. */
	private replaceBody(fresh: HTMLElement): void {
		const old = this.bodyEl;
		old.replaceWith(fresh);
		this.bodyEl = fresh;
		freePictures(old);
	}

	/** Empty the body; the pictures drawn in it go with it, now rather than at the next garbage collection. */
	private emptyBody(): void {
		freePictures(this.bodyEl);
		this.bodyEl.empty();
	}

	private props(file: TFile): void {
		const el = this.headEl.querySelector(".jet-ppr") as HTMLElement;
		el.empty();
		const fm = (this.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, unknown>;
		const shown = PROPS.filter((k) => fm[k] !== undefined && fm[k] !== null && fm[k] !== "");
		for (const k of shown.slice(0, 6)) {
			const row = el.createDiv({ cls: k === "tags" ? "jet-pp is-wide" : "jet-pp" });
			row.createSpan({ cls: "jet-k", text: k });
			const v = fm[k];
			const s = Array.isArray(v)
				? v.map((x) => (k === "tags" ? `#${String(x)}` : String(x))).join(k === "tags" ? " " : ", ")
				: String(v);
			row.createSpan({ cls: "jet-v", text: s.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2") });
		}
		const edited = el.createDiv({ cls: "jet-pp" });
		edited.createSpan({ cls: "jet-k", text: "edited" });
		edited.createSpan({ cls: "jet-v", text: new Date(file.stat.mtime).toLocaleDateString() });
	}

	/** Wrap every hit of the terms in the rendered text, tick them on the rail, go to the first. */
	private mark(terms: readonly string[]): void {
		this.ticksEl.empty();
		this.countEl.setText("");
		this.countEl.removeAttribute("title");
		if (!terms.length) return;
		const doc = this.bodyEl.ownerDocument;
		const walker = doc.createTreeWalker(this.bodyEl, NodeFilter.SHOW_TEXT);
		const nodes: Text[] = [];
		for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
		for (const node of nodes) {
			const t = node.data;
			const hits = findHits(t, terms, { limit: 50, whole: true });
			if (!hits.length) continue;
			let rest: Text = node;
			let done = 0;
			for (const [a, b] of hits) {
				const mid = rest.splitText(a - done);
				rest = mid.splitText(b - a);
				const m = createEl("mark", { cls: "jet-pmark" });
				mid.replaceWith(m);
				m.append(mid);
				this.marks.push(m);
				done = b;
			}
			if (this.marks.length > 300) break;
		}
		if (!this.marks.length) return;
		const total = this.bodyEl.scrollHeight || 1;
		// Every position is read before any tick is drawn: a read after a write makes the page lay out
		// again, once per hit (up to 300) on every note shown.
		const tops = this.marks.map((m) => m.offsetTop);
		for (const top of tops) {
			const tick = this.ticksEl.createDiv({ cls: "jet-tick" });
			tick.style.top = `${(100 * top) / total}%`;
		}
		this.cur = -1;
		this.step(1);
	}
}
