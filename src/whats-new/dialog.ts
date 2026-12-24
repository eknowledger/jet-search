/**
 * The What's new window: one page at a time, the whole width, with Previous and Next in the footer across
 * every release. A change with a recording, a screenshot or a long detail has a page of its own; a release's
 * other changes share one page at its end (`pagesOf`). The map of every release (each a group, its pages
 * under New, Changed and Fixed) opens over the page and closes once you choose one; it starts closed each
 * time. Everything is drawn when it opens and let go when it closes.
 */
import { type App, Modal, setIcon } from "obsidian";
import { appendInline } from "./format";
import type { MediaStore } from "./media-store";
import { type Change, type ChangeKind, counts, dateText, type Media, type Page, pagesOf, type Release } from "./notes";

const BLOB = "https://github.com/eknowledger/jet-search/blob/main";

/** Under this width the buttons keep their icons only and the map takes the whole window. */
const NARROW = 560;

export type WhatsNewHost = {
	/** Open a web page in the browser. */
	open(url: string): void;
	/** The window closed: what it holds can go. */
	closed?(): void;
	/** Don't tell me after updates: the option in the settings, turned off. Absent while it is off. */
	stopTelling?(): void;
};

const KINDS: readonly ChangeKind[] = ["New", "Changed", "Fixed"];

/** 87 KB, or 1.2 MB. */
const sizeText = (bytes: number): string => {
	const kb = Math.round(bytes / 1024);
	return kb >= 1000 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
};
const what = (m: Media): string => (m.kind === "rec" ? "Recording" : "Screenshot");
/** A recording's poster, as a file of its own (the same object each time, so a landed file is known by it). */
const posters = new WeakMap<Media, Media>();
const posterOf = (m: Media | undefined): Media | null => {
	if (!m?.poster) return null;
	let p = posters.get(m);
	if (!p) {
		p = { file: m.poster.file, kind: "shot", w: m.w, h: m.h, bytes: m.poster.bytes };
		posters.set(m, p);
	}
	return p;
};
/** A release's files: each recording's poster first, so the still lands before the recording. */
const mediaOf = (r: Release | undefined): Media[] =>
	r?.changes.flatMap((c) => c.media ?? []).flatMap((m) => [posterOf(m), m].filter((x): x is Media => !!x)) ?? [];

/** New, Changed or Fixed, as a label in the theme's colour for it. */
const pill = (el: HTMLElement, kind: ChangeKind): HTMLElement =>
	el.createSpan({ cls: `jet-wn-pill is-${kind.toLowerCase()}`, text: kind });

/** A row's key: `p<release>:<page>` for a page, `g<release>` for a release. */
type Key = string;

/** A page's name: its change's, or "More in 0.9.0". */
const titleOf = (p: Page): string => (p.type === "change" ? p.change.name : p.title);

/** "2 new, 1 fixed": what a page of other changes lists. */
const countsOf = (p: Extract<Page, { type: "more" }>): string =>
	p.groups.map((g) => `${g.changes.length} ${g.kind.toLowerCase()}`).join(", ");

export class WhatsNewModal extends Modal {
	private list!: HTMLElement;
	private side!: HTMLElement;
	private pane!: HTMLElement;
	private mapBtn!: HTMLElement;
	private prevBtn!: HTMLButtonElement;
	private nextBtn!: HTMLButtonElement;
	private whereEl!: HTMLElement;
	private live!: HTMLElement;
	/** The page shown, `p<release>:<page>`. */
	private shown: Key = "p0:0";
	/** The map's selected row (a page or a release). */
	private sel: Key = "p0:0";
	/** Each release's pages, made when the window opens. */
	private pages: Page[][] = [];
	/** Every page, in the map's order: Previous and Next walk it. */
	private order: Key[] = [];
	private readonly opened = new Set<number>();
	private observer: ResizeObserver | null = null;
	/** The page of each change's media shown, by change. */
	private readonly page = new Map<Key, number>();
	/** Played or paused by hand, by file; otherwise a recording plays unless motion is reduced. */
	private readonly play = new Map<string, boolean>();
	/** One object URL per file, let go when the window closes. */
	private readonly urls = new Map<string, string>();
	/** The releases whose files were asked for. */
	private readonly fetched = new Set<number>();
	/** The file shown at the size of Obsidian's window, while it is. */
	private big: HTMLElement | null = null;
	/** What had the keys when the map opened (All changes, or the page with L): it has them again when it closes. */
	private mapFrom: Element | null = null;
	private reduce = false;
	private motion: MediaQueryList | null = null;
	private offMedia: (() => void) | null = null;

	constructor(
		app: App,
		private readonly host: WhatsNewHost,
		private readonly releases: Release[],
		private readonly media: MediaStore | null = null,
	) {
		super(app);
	}

	/** Obsidian gives a new window's first button (All changes) the keys as it opens it: the page takes them. */
	open(): void {
		super.open();
		if (this.modalEl.isConnected && !this.mapOpen) this.pane.focus();
	}

	onOpen(): void {
		const el = this.modalEl;
		el.addClass("jet-wn");
		this.titleEl.empty();
		// Obsidian's own title and close button make way for the window's (× is drawn last, below).
		for (const c of Array.from(el.children))
			if (c.matches(".modal-close-button, .modal-header-button, .modal-header")) c.addClass("jet-wn-off");
		this.contentEl.addClass("jet-wn-content");
		const body = this.contentEl;
		body.empty();
		const now = this.releases[0];
		if (!now) return;
		this.pages = this.releases.map(pagesOf);
		this.order = this.pages.flatMap((ps, ri) => ps.map((_, pi) => `p${ri}:${pi}`));
		this.shown = this.order[0] ?? "p0:0";

		const head = body.createDiv({ cls: "jet-wn-head" });
		this.mapBtn = head.createEl("button", {
			cls: "jet-wn-mapbtn",
			attr: { "aria-expanded": "false", "aria-controls": "jet-wn-map", "aria-keyshortcuts": "L" },
		});
		setIcon(this.mapBtn.createSpan({ cls: "jet-wn-mi" }), "panel-left");
		this.mapBtn.createSpan({ cls: "jet-wn-ml", text: "All changes" });
		this.mapBtn.createEl("kbd", { cls: "jet-wn-kbd", text: "L" });
		this.mapBtn.addEventListener("click", () => this.toggleMap());
		setIcon(head.createDiv({ cls: "jet-wn-tile" }), "sparkles");
		const t = head.createDiv({ cls: "jet-wn-ttl" });
		t.createDiv({ cls: "jet-wn-title", text: "What's new in Jet Search", attr: { id: "jet-wn-title" } });
		t.createDiv({ cls: "jet-wn-sub", text: `${now.version} · ${dateText(now.date)}` });
		el.setAttr("role", "dialog");
		el.setAttr("aria-modal", "true");
		el.setAttr("aria-labelledby", "jet-wn-title");

		const main = body.createDiv({ cls: "jet-wn-main" });
		this.pane = main.createDiv({ cls: "jet-wn-pane", attr: { tabindex: "0", role: "region" } });
		this.side = main.createDiv({ cls: "jet-wn-side", attr: { id: "jet-wn-map" } });
		this.side.hidden = true;
		this.list = this.side.createDiv({
			cls: "jet-wn-list",
			attr: { role: "tree", "aria-label": "Changes, by release" },
		});
		// The map's keys, under it, outside what scrolls.
		const keys = this.side.createDiv({ cls: "jet-wn-keys" });
		for (const [k, what] of [
			["↑↓", "Choose"],
			["←→", "Open a release"],
			["↵", "Show"],
			["Esc", "Close the map"],
		] as const) {
			const s = keys.createSpan({ cls: "jet-wn-key" });
			s.createEl("kbd", { cls: "jet-wn-kbd", text: k });
			s.appendText(what);
		}
		this.list.addEventListener("keydown", (e) => this.onMapKey(e));
		this.list.addEventListener("click", (e) => this.onClick(e));
		this.list.addEventListener("focusin", (e) => {
			const r = (e.target as HTMLElement).closest<HTMLElement>("[data-key]");
			if (r?.dataset.key && r.dataset.key !== this.sel) this.cursor(r.dataset.key, false);
		});
		el.addEventListener("keydown", (e) => this.onKey(e));
		// Each move is said once, by this line; the change itself is not read again on every redraw.
		this.live = body.createDiv({ cls: "jet-wn-live", attr: { "aria-live": "polite", "aria-atomic": "true" } });

		// Three parts: the option at the left, Previous, where you are and Next in the middle, the rest at the right.
		const foot = body.createDiv({ cls: "jet-wn-foot" });
		const left = foot.createDiv({ cls: "jet-wn-fl" });
		if (this.host.stopTelling) {
			const tell = left.createEl("button", { cls: "jet-wn-tell", text: "Don't tell me after updates" });
			tell.addEventListener("click", () => {
				this.host.stopTelling?.();
				tell.setText("Turned off. Turn it on in Settings, Advanced.");
			});
		}
		const nav = foot.createDiv({ cls: "jet-wn-nav" });
		this.prevBtn = nav.createEl("button", { cls: "jet-wn-prev", attr: { "aria-keyshortcuts": "ArrowLeft" } });
		this.whereEl = nav.createSpan({ cls: "jet-wn-where" });
		this.nextBtn = nav.createEl("button", { cls: "jet-wn-next", attr: { "aria-keyshortcuts": "ArrowRight" } });
		this.prevBtn.addEventListener("click", () => this.step(-1));
		this.nextBtn.addEventListener("click", () => this.step(1));
		const right = foot.createDiv({ cls: "jet-wn-fr" });
		const full = right.createEl("button", { cls: "jet-wn-full", text: "Full changelog" });
		setIcon(full.createSpan(), "external-link");
		full.addEventListener("click", () => this.host.open(`${BLOB}/CHANGELOG.md#${now.anchor}`));
		right
			.createEl("button", { cls: "jet-wn-done mod-cta", text: "Done" })
			.addEventListener("click", () => this.close());

		// Last in the window, so the change, not ×, is where focus starts.
		const x = body.createEl("button", { cls: "jet-wn-x clickable-icon", attr: { "aria-label": "Close" } });
		setIcon(x, "x");
		x.addEventListener("click", () => this.close());

		// Esc closes the map first, then the window: it replaces the Modal's own.
		const scope = this.scope as unknown as { keys?: Array<{ key: string | null }>; unregister(h: unknown): void };
		for (const k of (scope.keys ?? []).filter((k) => k.key === "Escape")) scope.unregister(k);
		this.scope.register([], "Escape", (e) => {
			if (e.isComposing) return;
			if (this.big) this.closeBig();
			else if (this.mapOpen) this.closeMap(this.back());
			else this.close();
			return false;
		});

		this.motion = window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
		this.reduce = !!this.motion?.matches;
		this.motion?.addEventListener?.("change", this.onMotion);
		this.offMedia = this.media?.onChange((v, m) => this.landed(v, m)) ?? null;

		// The installed release's files, all at once, in the background; the text does not wait for them.
		this.show(this.shown, false);
		this.pane.focus();
		this.observer = new ResizeObserver((entries) => {
			const w = entries[0]?.contentRect.width;
			if (w !== undefined) el.toggleClass("is-narrow", w < NARROW);
		});
		this.observer.observe(el);
	}

	onClose(): void {
		this.observer?.disconnect();
		this.observer = null;
		this.motion?.removeEventListener?.("change", this.onMotion);
		this.offMedia?.();
		this.media?.close();
		this.big?.remove();
		this.big = null;
		this.contentEl.empty();
		for (const u of this.urls.values()) URL.revokeObjectURL(u);
		this.urls.clear();
		this.host.closed?.();
	}

	private readonly onMotion = (e: MediaQueryListEvent): void => {
		this.reduce = e.matches;
		this.play.clear();
		this.drawMedia();
	};

	/** A file changed state: redraw what shows it, and nothing else (a playing recording keeps playing). */
	private landed(version: string, m: Media): void {
		const now = this.current();
		if (now && now.version === version && (now.media === m || posterOf(now.media) === m)) {
			this.drawMedia();
			if (this.big) this.drawBig();
		}
	}

	/** The change shown and the file of it shown, when there is one. */
	private current(): { version: string; change: Change; media: Media | undefined; at: number } | null {
		const { r, c } = this.at(this.shown);
		if (!r || !c) return null;
		const at = Math.min(this.page.get(this.shown) ?? 0, Math.max(0, (c.media?.length ?? 1) - 1));
		return { version: r.version, change: c, media: c.media?.[at], at };
	}

	/** A release's files, once: the installed one's when the window opens, an earlier one's when you come to it. */
	private fetch(ri: number): void {
		const r = this.releases[ri];
		if (!r || !this.media || this.fetched.has(ri)) return;
		this.fetched.add(ri);
		this.media.fetch(r.version, mediaOf(r));
	}

	private get mapOpen(): boolean {
		return this.modalEl.hasClass("is-map");
	}

	/** A page's release and place in it, and its change when it is a change's own. */
	private at(key: Key): {
		ri: number;
		pi: number;
		r: Release | undefined;
		page: Page | undefined;
		c: Change | undefined;
	} {
		const [ri = 0, pi = 0] = key.slice(1).split(":").map(Number);
		const page = this.pages[ri]?.[pi];
		return { ri, pi, r: this.releases[ri], page, c: page?.type === "change" ? page.change : undefined };
	}

	/** "Files, new in 0.9.0", or "More in 0.9.0": the page's name for a screen reader. */
	private named(key: Key): string {
		const { r, c, page } = this.at(key);
		if (!r || !page) return "";
		return c ? `${c.name}, ${c.kind.toLowerCase()} in ${r.version}` : titleOf(page);
	}

	/** Show a page; `said` reads the move aloud once. */
	private show(key: Key, said: boolean): void {
		this.shown = key;
		this.fetch(this.at(key).ri);
		// A move redraws the change: what had the keys inside it goes, so the change itself takes them.
		const had = this.pane.contains(activeDocument.activeElement);
		this.drawPane();
		if (had) this.pane.focus();
		this.pane.scrollTop = 0;
		this.pane.setAttr("aria-label", this.named(key));
		if (said) this.live.setText(this.named(key));
		this.drawNav();
	}

	/** Previous (-1) or Next (1), across releases. */
	private step(d: number): void {
		const to = this.order[this.order.indexOf(this.shown) + d];
		if (to) this.show(to, true);
		// Enlarged, it stays so on the next page's file, and goes back to the window at a page without one.
		if (this.big) {
			if (this.current()?.media) this.drawBig();
			else this.closeBig();
		}
	}

	private drawNav(): void {
		const i = this.order.indexOf(this.shown);
		const here = this.at(this.shown);
		const r = here.r;
		const n = this.pages[here.ri]?.length ?? 0;
		this.whereEl.setText(r ? `${here.pi + 1} of ${n} in ${r.version}` : "");
		for (const [b, d, dir, icon] of [
			[this.prevBtn, -1, "Previous", "chevron-left"],
			[this.nextBtn, 1, "Next", "chevron-right"],
		] as const) {
			const to = this.order[i + d];
			const there = to ? this.at(to) : null;
			b.empty();
			b.disabled = !there?.page;
			const ic = createSpan({ cls: "jet-wn-ni" });
			setIcon(ic, icon);
			const name = createSpan({ cls: "jet-wn-nn", text: there?.page ? titleOf(there.page) : dir });
			const ver = createSpan({
				cls: "jet-wn-nv",
				text: there && there.ri !== here.ri ? (there.r?.version ?? "") : "",
			});
			if (d < 0) b.append(ic, name, ver);
			else b.append(ver, name, ic);
			b.setAttr(
				"aria-label",
				there?.page
					? `${dir} page: ${titleOf(there.page)}${there.c ? `, in ${there.r?.version ?? ""}` : ""}`
					: dir,
			);
		}
		// At an end the button that had the keys goes; the other one takes them.
		const gone = [this.prevBtn, this.nextBtn].find((b) => b.disabled && b === activeDocument.activeElement);
		const other = gone === this.prevBtn ? this.nextBtn : this.prevBtn;
		if (gone) (other.disabled ? this.pane : other).focus();
	}

	private toggleMap(): void {
		if (this.mapOpen) this.closeMap(this.back());
		else this.openMap();
	}

	/** Where the keys go when L or Esc closes the map: back where they were, the page if that is gone. */
	private back(): HTMLElement {
		const to = this.mapFrom;
		// Only the window's own buttons and its page take the keys there, all of them HTML elements.
		return to?.isConnected && this.modalEl.contains(to) && !this.side.contains(to)
			? (to as HTMLElement)
			: this.pane;
	}

	/** The map, over the change: on the change shown, its release open. */
	private openMap(): void {
		this.mapFrom = activeDocument.activeElement;
		this.opened.add(this.at(this.shown).ri);
		this.sel = this.shown;
		this.modalEl.addClass("is-map");
		this.side.hidden = false;
		// The change under the map is out of reach until the map closes.
		this.pane.setAttr("inert", "");
		this.mapBtn.setAttr("aria-expanded", "true");
		this.drawList();
		this.cursor(this.sel, true);
	}

	private closeMap(focus: HTMLElement): void {
		this.modalEl.removeClass("is-map");
		this.side.hidden = true;
		this.pane.removeAttribute("inert");
		this.mapBtn.setAttr("aria-expanded", "false");
		focus.focus();
	}

	private drawList(): void {
		const list = this.list;
		const focused = list.contains(activeDocument.activeElement);
		const top = list.scrollTop;
		list.empty();
		this.releases.forEach((r, ri) => {
			const open = this.opened.has(ri);
			const pages = this.pages[ri] ?? [];
			const g = list.createDiv({
				cls: "jet-wn-row is-group",
				attr: {
					role: "treeitem",
					"aria-level": "1",
					"aria-expanded": String(open),
					"aria-selected": "false",
					"data-key": `g${ri}`,
					tabindex: "-1",
					"aria-description": `Released ${dateText(r.date)}. ${counts(r)}.`,
				},
			});
			setIcon(g.createSpan({ cls: "jet-wn-tw" }), "chevron-right");
			const rt = g.createSpan({ cls: "jet-wn-rt" });
			rt.createSpan({ cls: "jet-wn-rn", text: r.version });
			rt.createSpan({ cls: "jet-wn-rd", text: dateText(r.date, false) });
			g.createSpan({ cls: "jet-wn-cnt", text: String(pages.length) });
			if (!open) return;
			// Its pages under New, Changed and Fixed (headings ↑ ↓ go over), then the page of its other changes.
			for (const k of KINDS) {
				const these = pages.flatMap((p, pi) => (p.type === "change" && p.change.kind === k ? [pi] : []));
				if (!these.length) continue;
				pill(list.createDiv({ cls: "jet-wn-lh", attr: { role: "presentation" } }), k);
				for (const pi of these) this.pageRow(ri, pi);
			}
			pages.forEach((p, pi) => {
				if (p.type === "more") this.pageRow(ri, pi);
			});
		});
		list.scrollTop = top;
		this.mark();
		if (focused) this.row(this.sel)?.focus({ preventScroll: true });
	}

	private pageRow(ri: number, pi: number): void {
		const r = this.releases[ri];
		const p = this.pages[ri]?.[pi];
		if (!r || !p) return;
		const c = p.type === "change" ? p.change : null;
		const row = this.list.createDiv({
			cls: "jet-wn-row is-sub",
			attr: {
				role: "treeitem",
				"aria-level": "2",
				"aria-selected": "false",
				"data-key": `p${ri}:${pi}`,
				tabindex: "-1",
				"aria-description": c
					? `${c.kind} in ${r.version}. ${c.sentence.replaceAll("`", "")}`
					: `${p.type === "more" ? countsOf(p) : ""}.`,
			},
		});
		const gl = row.createSpan({ cls: "jet-wn-gl" });
		const first = c?.media?.[0];
		if (!c) setIcon(gl, "list");
		else if (first) setIcon(gl, first.kind === "rec" ? "circle-play" : "image");
		const rt = row.createSpan({ cls: "jet-wn-rt" });
		// The page of other changes says how many it lists: "More in 0.9.0 · 8".
		rt.createSpan({ cls: "jet-wn-rn", text: p.type === "more" ? `${p.title} · ${p.count}` : titleOf(p) });
		// Shown on a narrow window only; a screen reader has it as the row's description.
		const rs = rt.createSpan({ cls: "jet-wn-rs", attr: { "aria-hidden": "true" } });
		if (c) appendInline(rs, c.sentence);
		else if (p.type === "more") rs.setText(p.groups.flatMap((g) => g.changes.map((x) => x.name)).join(", "));
		setIcon(row.createSpan({ cls: "jet-wn-chev" }), "chevron-right");
	}

	private row(key: Key): HTMLElement | null {
		return this.list.querySelector<HTMLElement>(`[data-key="${key}"]`);
	}

	private rows(): HTMLElement[] {
		return [...this.list.querySelectorAll<HTMLElement>("[data-key]")];
	}

	/** The selected row is the one in the tab order. */
	private mark(): void {
		for (const r of this.rows()) {
			const on = r.dataset.key === this.sel;
			r.setAttr("aria-selected", String(on));
			r.tabIndex = on ? 0 : -1;
		}
	}

	/** Move the map's selection (the change shown stays until you choose one). */
	private cursor(key: Key, focus: boolean): void {
		this.sel = key;
		this.mark();
		const el = this.row(key);
		if (focus && el) {
			el.focus({ preventScroll: true });
			el.scrollIntoView?.({ block: "nearest" });
		}
	}

	private toggle(ri: number, open = !this.opened.has(ri)): void {
		if (open === this.opened.has(ri)) return;
		if (open) {
			this.opened.add(ri);
			// An earlier release's files: only once it is opened, or one of its changes shown.
			this.fetch(ri);
		} else this.opened.delete(ri);
		this.drawList();
		// An opened release comes to the top of the map, so its changes are in view.
		const g = open ? this.row(`g${ri}`) : null;
		if (g) this.list.scrollTop += g.getBoundingClientRect().top - this.list.getBoundingClientRect().top - 8;
	}

	/** The window's keys while the map is closed (the map has its own). */
	private onKey(e: KeyboardEvent): void {
		// A key with Ctrl, ⌘ or Alt is not the window's; nor is a key the map took.
		if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return;
		const k = e.key;
		// Space is a button's own while it has the keys.
		const onButton = (e.target as HTMLElement | null)?.closest?.("button, a, input") != null;
		if (this.big) {
			if (k === "f" || k === "F") this.closeBig();
			else if (k === " " && !onButton) this.togglePlay();
			else if (k === "ArrowRight" || k === "ArrowLeft") this.step(k === "ArrowRight" ? 1 : -1);
			else return;
			e.preventDefault();
			return;
		}
		if ((k === "f" || k === "F") && !this.mapOpen) {
			e.preventDefault();
			this.openBig();
		} else if (k === " " && !onButton && !this.mapOpen) {
			if (this.togglePlay()) e.preventDefault();
		} else if (k === "l" || k === "L") {
			e.preventDefault();
			this.toggleMap();
		} else if (this.mapOpen) return;
		else if (e.key === "ArrowRight") {
			e.preventDefault();
			this.step(1);
		} else if (e.key === "ArrowLeft") {
			e.preventDefault();
			this.step(-1);
		}
	}

	private onMapKey(e: KeyboardEvent): void {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const all = this.rows();
		const i = all.findIndex((r) => r.dataset.key === this.sel);
		const group = this.sel.startsWith("g");
		const ri = Number(group ? this.sel.slice(1) : this.sel.slice(1).split(":")[0]);
		const go = (n: number): void => {
			e.preventDefault();
			const r = all[Math.max(0, Math.min(all.length - 1, n))];
			if (r?.dataset.key) this.cursor(r.dataset.key, true);
		};
		if (e.key === "ArrowDown") go(i + 1);
		else if (e.key === "ArrowUp") go(i - 1);
		else if (e.key === "Home") go(0);
		else if (e.key === "End") go(all.length - 1);
		else if (e.key === "ArrowRight" && group) {
			if (this.opened.has(ri)) go(i + 1);
			else {
				e.preventDefault();
				this.toggle(ri, true);
			}
		} else if (e.key === "ArrowLeft" && group) {
			e.preventDefault();
			this.toggle(ri, false);
		} else if (e.key === "ArrowLeft") {
			e.preventDefault();
			this.cursor(`g${ri}`, true);
		} else if ((e.key === "Enter" || e.key === " ") && group) {
			e.preventDefault();
			this.toggle(ri);
		} else if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			this.choose(this.sel);
		} else if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.preventDefault();
	}

	/** A page chosen in the map: shown, the map closed, the page in focus. */
	private choose(key: Key): void {
		// The change takes the keys and is read by its name: the move needs no line of its own.
		if (key !== this.shown) this.show(key, false);
		this.closeMap(this.pane);
	}

	private onClick(e: MouseEvent): void {
		const r = (e.target as HTMLElement).closest<HTMLElement>("[data-key]");
		const key = r?.dataset.key;
		if (!key) return;
		this.cursor(key, true);
		if (key.startsWith("g")) this.toggle(Number(key.slice(1)));
		else this.choose(key);
	}

	private drawPane(): void {
		const p = this.pane;
		p.empty();
		const { r, c, page } = this.at(this.shown);
		if (!r || !page) return;
		const line = p.createDiv({ cls: "jet-wn-kind" });
		// The space keeps the label and the release apart when the line is read out; the label's margin draws it.
		if (c) pill(line, c.kind).after(" ");
		line.appendText(`${r.version} · ${dateText(r.date)}`);
		if (page.type === "more") {
			p.createEl("h3", { cls: "jet-wn-h", text: page.title });
			// Under New, Changed and Fixed, as the release's own page: each with its sentence and its detail.
			const more = p.createDiv({ cls: "jet-wn-more" });
			for (const g of page.groups) {
				const sec = more.createEl("section", { cls: "jet-wn-mg" });
				pill(sec.createEl("h4", { cls: "jet-wn-mh" }), g.kind);
				const ul = sec.createEl("ul", { cls: "jet-wn-mu" });
				for (const x of g.changes) {
					const li = ul.createEl("li", { cls: "jet-wn-mit" });
					li.createEl("b", { cls: "jet-wn-mn", text: x.name });
					appendInline(li.createEl("p", { cls: "jet-wn-ms" }), x.sentence);
					if (x.detail) appendInline(li.createEl("p", { cls: "jet-wn-md" }), x.detail);
					if (x.guide) this.guideLink(li, x.guide);
				}
			}
			return;
		}
		if (!c) return;
		p.createEl("h3", { cls: "jet-wn-h", text: c.name });
		appendInline(p.createEl("p", { cls: "jet-wn-s" }), c.sentence);
		if (c.detail) appendInline(p.createEl("p", { cls: "jet-wn-d" }), c.detail);
		if (c.media?.length && this.media) {
			p.createDiv({ cls: "jet-wn-media" });
			this.drawMedia();
		}
		if (c.guide) this.guideLink(p, c.guide);
	}

	/** "Read more in the guide", opening the change's section of the guide. */
	private guideLink(parent: HTMLElement, guide: string): void {
		const url = `${BLOB}/docs/guide.md#${guide}`;
		const g = parent.createEl("a", { cls: "jet-wn-guide", text: "Read more in the guide", attr: { href: url } });
		setIcon(g.createSpan(), "external-link");
		g.addEventListener("click", (e) => {
			e.preventDefault();
			this.host.open(url);
		});
	}

	/**
	 * The chosen change's file: its place at its own size, then the file when it lands. A still from the
	 * reference has its numbered list beside it (under it on a narrow window), as text that does not wait.
	 */
	private drawMedia(): void {
		const box = this.pane.querySelector<HTMLElement>(".jet-wn-media");
		const shown = this.current();
		const m = shown?.media;
		if (!box || !shown || !m || !this.media) return;
		const { version, change, at } = shown;
		// Focus stays on the button it was on (a redraw makes it again).
		const was = box.contains(activeDocument.activeElement)
			? (activeDocument.activeElement as HTMLElement).dataset.k
			: null;
		box.empty();
		const legend = m.kind === "shot" && m.legend?.length ? m.legend : null;
		box.toggleClass("has-legend", !!legend);
		const frame = (legend ? box.createDiv({ cls: "jet-wn-stage" }) : box).createDiv({ cls: "jet-wn-frame" });
		frame.setCssProps({ "--jet-wn-ratio": `${m.w} / ${m.h}`, "--jet-wn-ar": String(m.w / m.h) });
		const state = this.media.state(version, m);
		const blob = this.media.blob(version, m);
		const id = `${version}/${m.file}`;
		const playing = m.kind === "rec" && (this.play.get(id) ?? !this.reduce);
		// The recording's still, once it is here.
		const poster = posterOf(m);
		const still = poster && this.media.state(version, poster) === "loaded" ? this.urlOf(version, poster) : null;
		if (state === "loaded" && blob) {
			let url = this.urls.get(id);
			if (!url) {
				url = URL.createObjectURL(blob);
				this.urls.set(id, url);
			}
			if (m.kind === "rec") {
				const v = frame.createEl("video", {
					cls: "jet-wn-img",
					attr: { src: url, "aria-label": `${what(m)}: ${change.name}`, playsinline: "", preload: "auto" },
				});
				v.muted = true;
				v.loop = true;
				v.playsInline = true;
				v.autoplay = playing;
				if (still) v.setAttr("poster", still);
				if (!playing) {
					const big = frame.createEl("button", {
						cls: "jet-wn-play",
						attr: { "aria-label": "Play the recording", "data-k": "play" },
					});
					setIcon(big, "play");
					big.addEventListener("click", () => this.setPlay(id, true));
				}
			} else frame.createEl("img", { cls: "jet-wn-img", attr: { src: url, alt: `${what(m)}: ${change.name}` } });
		} else if (state === "failed") {
			const ph = frame.createDiv({ cls: "jet-wn-ph is-failed" });
			setIcon(ph.createSpan({ cls: "jet-wn-ph-i" }), "cloud-off");
			ph.createSpan({
				cls: "jet-wn-ph-t",
				text: `Couldn't load the ${what(m).toLowerCase()}. The text above says what changed.`,
			});
			const retry = ph.createEl("button", { cls: "jet-wn-retry", text: "Retry", attr: { "data-k": "retry" } });
			retry.addEventListener("click", () => this.media?.retry(version, m));
		} else if (still) {
			// The still in its place, and the bar while the recording comes.
			frame.createEl("img", {
				cls: "jet-wn-img",
				attr: { src: still, alt: `${what(m)}: ${change.name}, loading` },
			});
			frame.createSpan({ cls: "jet-wn-bar is-over" });
		} else {
			const ph = frame.createDiv({
				cls: "jet-wn-ph",
				attr: { role: "img", "aria-label": `${what(m)}, ${sizeText(m.bytes)}, loading` },
			});
			ph.createSpan({ cls: "jet-wn-ph-t", text: `${what(m)}, ${sizeText(m.bytes)}` });
			ph.createSpan({ cls: "jet-wn-bar" });
			ph.createSpan({ text: "Loading…" });
		}
		// Its buttons over it: the pager, Pause, Enlarge.
		const ctl = frame.createDiv({ cls: "jet-wn-ctl" });
		const n = change.media?.length ?? 0;
		if (n > 1) {
			const pager = ctl.createSpan({ cls: "jet-wn-pager" });
			const go = (d: number): void => {
				this.page.set(this.shown, at + d);
				this.drawMedia();
			};
			const prev = pager.createEl("button", {
				cls: "jet-wn-ic",
				attr: { "aria-label": "Previous", "data-k": "prev" },
			});
			setIcon(prev, "chevron-left");
			prev.disabled = at === 0;
			prev.addEventListener("click", () => go(-1));
			pager.createSpan({ text: `${at + 1} of ${n}` });
			const next = pager.createEl("button", {
				cls: "jet-wn-ic",
				attr: { "aria-label": "Next", "data-k": "next" },
			});
			setIcon(next, "chevron-right");
			next.disabled = at === n - 1;
			next.addEventListener("click", () => go(1));
		}
		if (state === "loaded") {
			if (m.kind === "rec") {
				const t = ctl.createEl("button", {
					cls: "jet-wn-ic",
					attr: {
						"aria-label": `${playing ? "Pause" : "Play"} the recording`,
						"aria-keyshortcuts": "Space",
						"data-k": "toggle",
					},
				});
				setIcon(t, playing ? "pause" : "play");
				t.addEventListener("click", () => this.togglePlay());
			}
			const big = ctl.createEl("button", {
				cls: "jet-wn-ic jet-wn-en",
				attr: {
					"aria-label": `Enlarge the ${what(m).toLowerCase()}`,
					"aria-keyshortcuts": "F",
					"data-k": "big",
				},
			});
			setIcon(big.createSpan({ cls: "jet-wn-eni" }), "maximize");
			big.createSpan({ cls: "jet-wn-enl", text: "Enlarge" });
			big.createEl("kbd", { cls: "jet-wn-kbd", text: "F" });
			big.addEventListener("click", () => this.openBig());
		}
		if (!ctl.childElementCount) ctl.remove();
		if (legend) {
			const ol = box.createEl("ol", {
				cls: "jet-wn-legend",
				attr: { role: "list", "aria-label": "The numbers on the screenshot" },
			});
			legend.forEach((x, i) => {
				const li = ol.createEl("li", { cls: "jet-wn-li" });
				// The list's own numbering is read out; this one is drawn, as on the still.
				li.createSpan({ cls: "jet-wn-ln", text: String(i + 1), attr: { "aria-hidden": "true" } });
				const t = li.createDiv({ cls: "jet-wn-lt" });
				t.createEl("b", { cls: "jet-wn-lp", text: x.part });
				appendInline(t.createSpan({ cls: "jet-wn-lw" }), x.what);
			});
		}
		if (was) {
			// The same button, or the pager's other one at an end, or else the change itself (Retry has gone).
			const same = box.querySelector<HTMLButtonElement>(`[data-k="${was}"]`);
			const other = box.querySelector<HTMLButtonElement>(`[data-k="${was === "next" ? "prev" : "next"}"]`);
			const to =
				same && !same.disabled
					? same
					: (was === "next" || was === "prev") && other && !other.disabled
						? other
						: null;
			(to ?? this.pane).focus();
		}
	}

	/** A landed file's object URL, made once and let go when the window closes. */
	private urlOf(version: string, m: Media): string | null {
		const id = `${version}/${m.file}`;
		let url = this.urls.get(id);
		const blob = this.media?.blob(version, m);
		if (!url && blob) {
			url = URL.createObjectURL(blob);
			this.urls.set(id, url);
		}
		return url ?? null;
	}

	/** Play or pause the recording shown (and its enlarged copy), where it is: a pause holds its frame. */
	private setPlay(id: string, on: boolean): void {
		this.play.set(id, on);
		const box = this.pane.querySelector<HTMLElement>(".jet-wn-media");
		const vs = [box?.querySelector<HTMLVideoElement>("video"), this.big?.querySelector<HTMLVideoElement>("video")];
		for (const v of vs) {
			if (!v) continue;
			if (on) void v.play?.()?.catch?.(() => {});
			else v.pause?.();
		}
		if (on) box?.querySelector(".jet-wn-play")?.remove();
		const t = box?.querySelector<HTMLElement>('[data-k="toggle"]');
		if (t) {
			setIcon(t, on ? "pause" : "play");
			t.setAttr("aria-label", `${on ? "Pause" : "Play"} the recording`);
			if (!this.big) t.focus();
		}
		const bp = this.big?.querySelector<HTMLElement>(".jet-wn-bp");
		if (bp) bp.setText(on ? "Pause" : "Play");
	}

	/** Space, or the button: the recording shown plays or pauses; false when there is none to. */
	private togglePlay(): boolean {
		const now = this.current();
		const m = now?.media;
		if (!now || m?.kind !== "rec" || this.media?.state(now.version, m) !== "loaded") return false;
		const id = `${now.version}/${m.file}`;
		this.setPlay(id, !(this.play.get(id) ?? !this.reduce));
		return true;
	}

	/** The file shown, at the size of Obsidian's window (F or Enlarge). */
	private openBig(): void {
		if (!this.current()?.media || !this.media) return;
		this.big = this.modalEl.createDiv({
			cls: "jet-wn-big",
			attr: { role: "dialog", "aria-modal": "true", tabindex: "-1" },
		});
		// Under it, the window is out of reach until it goes.
		this.contentEl.setAttr("inert", "");
		this.drawBig();
	}

	private drawBig(): void {
		const big = this.big;
		const now = this.current();
		const m = now?.media;
		if (!big || !now || !m) return;
		const small = this.pane.querySelector<HTMLVideoElement>(".jet-wn-frame video");
		big.empty();
		big.setAttr("aria-label", `${what(m)}: ${now.change.name}, enlarged`);
		const top = big.createDiv({ cls: "jet-wn-bt" });
		top.createEl("b", { cls: "jet-wn-bn", text: now.change.name });
		top.createSpan({ cls: "jet-wn-bw", text: this.whereEl.textContent ?? "" });
		const x = top.createEl("button", { cls: "jet-wn-bx", attr: { "aria-label": "Back to What's new" } });
		x.createEl("kbd", { cls: "jet-wn-kbd", text: "Esc" });
		x.createSpan({ text: "Back to What's new" });
		setIcon(x.createSpan({ cls: "jet-wn-bxi" }), "x");
		x.addEventListener("click", () => this.closeBig());
		const at = big.createDiv({ cls: "jet-wn-bm" });
		const id = `${now.version}/${m.file}`;
		const state = this.media?.state(now.version, m);
		const url = state === "loaded" ? this.urlOf(now.version, m) : null;
		const poster = posterOf(m);
		const still =
			poster && this.media?.state(now.version, poster) === "loaded" ? this.urlOf(now.version, poster) : null;
		const playing = m.kind === "rec" && (this.play.get(id) ?? !this.reduce);
		if (state === "failed") {
			at.createSpan({ cls: "jet-wn-ph-t", text: `Couldn't load the ${what(m).toLowerCase()}.` });
			const retry = at.createEl("button", { cls: "jet-wn-retry", text: "Retry", attr: { "data-k": "retry" } });
			retry.addEventListener("click", () => this.media?.retry(now.version, m));
		} else if (!url) at.createSpan({ cls: "jet-wn-ph-t", text: "Loading…" });
		else if (m.kind === "rec") {
			const v = at.createEl("video", {
				cls: "jet-wn-bv",
				attr: { src: url, "aria-label": `${what(m)}: ${now.change.name}`, playsinline: "" },
			});
			v.muted = true;
			v.loop = true;
			v.playsInline = true;
			v.autoplay = playing;
			if (still) v.setAttr("poster", still);
			if (small) v.currentTime = small.currentTime;
			if (!playing) {
				const play = at.createEl("button", {
					cls: "jet-wn-play",
					attr: { "aria-label": "Play the recording" },
				});
				setIcon(play, "play");
				play.addEventListener("click", () => {
					play.remove();
					this.setPlay(id, true);
				});
			}
		} else at.createEl("img", { cls: "jet-wn-bv", attr: { src: url, alt: `${what(m)}: ${now.change.name}` } });
		const keys = big.createDiv({ cls: "jet-wn-bk" });
		const hint = (k: string, what: string, cls = ""): void => {
			const s = keys.createSpan({ cls: "jet-wn-key" });
			s.createEl("kbd", { cls: "jet-wn-kbd", text: k });
			s.createSpan({ cls, text: what });
		};
		if (m.kind === "rec") hint("Space", playing ? "Pause" : "Play", "jet-wn-bp");
		hint("← →", "Previous / next page");
		hint("F", "Back to the window");
		// The view itself takes the keys, so Space is its Pause, not a click of Back.
		big.focus();
	}

	/** Back to the window, the recording where the enlarged one was. */
	private closeBig(): void {
		const bv = this.big?.querySelector<HTMLVideoElement>("video");
		const small = this.pane.querySelector<HTMLVideoElement>(".jet-wn-frame video");
		if (bv && small) small.currentTime = bv.currentTime;
		this.big?.remove();
		this.big = null;
		this.contentEl.removeAttribute("inert");
		(this.pane.querySelector<HTMLElement>('[data-k="big"]') ?? this.pane).focus();
	}
}
