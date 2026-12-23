/**
 * The What's new window: one change at a time, the whole width, with Previous and Next in the footer across
 * every release. The map of all of them (the installed release first, as New, Changed and Fixed, then every
 * earlier release as a group that starts closed) opens over the change and closes once you choose one; it
 * starts closed each time. Everything is drawn when it opens and let go when it closes.
 */
import { type App, Modal, setIcon } from "obsidian";
import { appendInline } from "./format";
import { type Change, type ChangeKind, counts, dateText, type Release } from "./notes";

const BLOB = "https://github.com/eknowledger/jet-search/blob/main";

/** Under this width the buttons keep their icons only and the map takes the whole window. */
const NARROW = 560;

export type WhatsNewHost = {
	/** Open a web page in the browser. */
	open(url: string): void;
	/** The window closed: what it holds can go. */
	closed?(): void;
};

const KINDS: readonly ChangeKind[] = ["New", "Changed", "Fixed"];

/** A row's key: `c<release>:<change>` for a change, `g<release>` for an earlier release. */
type Key = string;

export class WhatsNewModal extends Modal {
	private list!: HTMLElement;
	private side!: HTMLElement;
	private pane!: HTMLElement;
	private mapBtn!: HTMLElement;
	private prevBtn!: HTMLButtonElement;
	private nextBtn!: HTMLButtonElement;
	private whereEl!: HTMLElement;
	private live!: HTMLElement;
	/** The change shown, `c<release>:<change>`. */
	private shown: Key = "c0:0";
	/** The map's selected row (a change or an earlier release). */
	private sel: Key = "c0:0";
	/** Every change, in the map's order: Previous and Next walk it. */
	private order: Key[] = [];
	private readonly opened = new Set<number>();
	private observer: ResizeObserver | null = null;

	constructor(
		app: App,
		private readonly host: WhatsNewHost,
		private readonly releases: Release[],
	) {
		super(app);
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
		this.order = this.releases.flatMap((r, ri) =>
			(ri
				? r.changes.map((_, i) => i)
				: KINDS.flatMap((k) => r.changes.flatMap((c, i) => (c.kind === k ? [i] : [])))
			).map((i) => `c${ri}:${i}`),
		);
		this.shown = this.order[0] ?? "c0:0";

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

		const foot = body.createDiv({ cls: "jet-wn-foot" });
		foot.createDiv({ cls: "jet-wn-sp" });
		const nav = foot.createDiv({ cls: "jet-wn-nav" });
		this.prevBtn = nav.createEl("button", { cls: "jet-wn-prev", attr: { "aria-keyshortcuts": "ArrowLeft" } });
		this.whereEl = nav.createSpan({ cls: "jet-wn-where" });
		this.nextBtn = nav.createEl("button", { cls: "jet-wn-next", attr: { "aria-keyshortcuts": "ArrowRight" } });
		this.prevBtn.addEventListener("click", () => this.step(-1));
		this.nextBtn.addEventListener("click", () => this.step(1));
		const full = foot.createEl("button", { cls: "jet-wn-full", text: "Full changelog" });
		setIcon(full.createSpan(), "external-link");
		full.addEventListener("click", () => this.host.open(`${BLOB}/CHANGELOG.md#${now.anchor}`));
		foot.createEl("button", { cls: "jet-wn-done mod-cta", text: "Done" }).addEventListener("click", () =>
			this.close(),
		);

		// Last in the window, so the change, not ×, is where focus starts.
		const x = body.createEl("button", { cls: "jet-wn-x clickable-icon", attr: { "aria-label": "Close" } });
		setIcon(x, "x");
		x.addEventListener("click", () => this.close());

		// Esc closes the map first, then the window: it replaces the Modal's own.
		const scope = this.scope as unknown as { keys?: Array<{ key: string | null }>; unregister(h: unknown): void };
		for (const k of (scope.keys ?? []).filter((k) => k.key === "Escape")) scope.unregister(k);
		this.scope.register([], "Escape", (e) => {
			if (e.isComposing) return;
			if (this.mapOpen) this.closeMap(this.mapBtn);
			else this.close();
			return false;
		});

		this.show(this.shown, false);
		this.pane.focus();
		// Obsidian gives a new window's first button the keys once it is drawn: the change takes them back.
		this.modalEl.win.requestAnimationFrame(() => {
			const a = activeDocument.activeElement;
			if (this.modalEl.isConnected && !this.mapOpen && (a === this.mapBtn || !this.modalEl.contains(a)))
				this.pane.focus();
		});
		this.observer = new ResizeObserver((entries) => {
			const w = entries[0]?.contentRect.width;
			if (w !== undefined) el.toggleClass("is-narrow", w < NARROW);
		});
		this.observer.observe(el);
	}

	onClose(): void {
		this.observer?.disconnect();
		this.observer = null;
		this.contentEl.empty();
		this.host.closed?.();
	}

	private get mapOpen(): boolean {
		return this.modalEl.hasClass("is-map");
	}

	/** A change's release and place in it. */
	private at(key: Key): { ri: number; ci: number; r: Release | undefined; c: Change | undefined } {
		const [ri = 0, ci = 0] = key.slice(1).split(":").map(Number);
		const r = this.releases[ri];
		return { ri, ci, r, c: r?.changes[ci] };
	}

	/** "Files, new in 0.9.0": the change's name for a screen reader. */
	private named(key: Key): string {
		const { r, c } = this.at(key);
		return c && r ? `${c.name}, ${c.kind.toLowerCase()} in ${r.version}` : "";
	}

	/** Show a change; `said` reads the move aloud once. */
	private show(key: Key, said: boolean): void {
		this.shown = key;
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
	}

	private drawNav(): void {
		const i = this.order.indexOf(this.shown);
		const here = this.at(this.shown);
		const r = here.r;
		const inRel = this.order.filter((k) => k.startsWith(`c${here.ri}:`));
		this.whereEl.setText(r ? `${inRel.indexOf(this.shown) + 1} of ${inRel.length} in ${r.version}` : "");
		for (const [b, d, dir, icon] of [
			[this.prevBtn, -1, "Previous", "chevron-left"],
			[this.nextBtn, 1, "Next", "chevron-right"],
		] as const) {
			const to = this.order[i + d];
			const there = to ? this.at(to) : null;
			b.empty();
			b.disabled = !there?.c;
			const ic = createSpan({ cls: "jet-wn-ni" });
			setIcon(ic, icon);
			const name = createSpan({ cls: "jet-wn-nn", text: there?.c?.name ?? dir });
			const ver = createSpan({
				cls: "jet-wn-nv",
				text: there && there.ri !== here.ri ? (there.r?.version ?? "") : "",
			});
			if (d < 0) b.append(ic, name, ver);
			else b.append(ver, name, ic);
			b.setAttr("aria-label", there?.c ? `${dir} change: ${there.c.name}, in ${there.r?.version ?? ""}` : dir);
		}
		// At an end the button that had the keys goes; the other one takes them.
		const gone = [this.prevBtn, this.nextBtn].find((b) => b.disabled && b === activeDocument.activeElement);
		const other = gone === this.prevBtn ? this.nextBtn : this.prevBtn;
		if (gone) (other.disabled ? this.pane : other).focus();
	}

	private toggleMap(): void {
		if (this.mapOpen) this.closeMap(this.mapBtn);
		else this.openMap();
	}

	/** The map, over the change: on the change shown, its release open. */
	private openMap(): void {
		const { ri } = this.at(this.shown);
		if (ri > 0) this.opened.add(ri);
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
		const [now, ...earlier] = this.releases;
		if (!now) return;
		for (const k of KINDS) {
			const n = now.changes.filter((c) => c.kind === k).length;
			if (!n) continue;
			const h = list.createDiv({ cls: "jet-wn-lh", attr: { role: "presentation" } });
			h.appendText(k);
			h.createSpan({ cls: "jet-wn-n", text: String(n) });
			now.changes.forEach((c, i) => {
				if (c.kind === k) this.changeRow(0, i, c, 1);
			});
		}
		if (earlier.length)
			list.createDiv({ cls: "jet-wn-lh is-earlier", text: "Earlier releases", attr: { role: "presentation" } });
		earlier.forEach((r, j) => {
			const ri = j + 1;
			const open = this.opened.has(ri);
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
			g.createSpan({ cls: "jet-wn-cnt", text: String(r.changes.length), attr: { title: counts(r) } });
			if (open) r.changes.forEach((c, i) => this.changeRow(ri, i, c, 2));
		});
		list.scrollTop = top;
		this.mark();
		if (focused) this.row(this.sel)?.focus({ preventScroll: true });
	}

	private changeRow(ri: number, i: number, c: Change, level: number): void {
		const r = this.releases[ri];
		const row = this.list.createDiv({
			cls: `jet-wn-row${level > 1 ? " is-sub" : ""}`,
			attr: {
				role: "treeitem",
				"aria-level": String(level),
				"aria-selected": "false",
				"data-key": `c${ri}:${i}`,
				tabindex: "-1",
				"aria-description": `${c.kind} in ${r?.version ?? ""}. ${c.sentence.replaceAll("`", "")}`,
			},
		});
		row.createSpan({ cls: "jet-wn-gl" });
		const rt = row.createSpan({ cls: "jet-wn-rt" });
		rt.createSpan({ cls: "jet-wn-rn", text: c.name });
		// Shown on a narrow window only; a screen reader has it as the row's description.
		appendInline(rt.createSpan({ cls: "jet-wn-rs", attr: { "aria-hidden": "true" } }), c.sentence);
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
		if (open) this.opened.add(ri);
		else this.opened.delete(ri);
		this.drawList();
		// An opened release comes to the top of the map, so its changes are in view.
		const g = open ? this.row(`g${ri}`) : null;
		if (g) this.list.scrollTop += g.getBoundingClientRect().top - this.list.getBoundingClientRect().top - 8;
	}

	/** The window's keys while the map is closed (the map has its own). */
	private onKey(e: KeyboardEvent): void {
		// A key with Ctrl, ⌘ or Alt is not the window's; nor is a key the map took.
		if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return;
		if (e.key === "l" || e.key === "L") {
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
		} else if (e.key === "ArrowLeft" && ri > 0) {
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

	/** A change chosen in the map: shown, the map closed, the change in focus. */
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
		const { ri: a, r, c } = this.at(this.shown);
		if (!r || !c) return;
		p.createDiv({ cls: "jet-wn-kind", text: `${c.kind} in ${r.version}${a ? ` · ${dateText(r.date)}` : ""}` });
		p.createEl("h3", { cls: "jet-wn-h", text: c.name });
		appendInline(p.createEl("p", { cls: "jet-wn-s" }), c.sentence);
		if (c.detail) appendInline(p.createEl("p", { cls: "jet-wn-d" }), c.detail);
		if (c.guide) {
			const url = `${BLOB}/docs/guide.md#${c.guide}`;
			const g = p.createEl("a", {
				cls: "jet-wn-guide",
				text: "Read more in the guide",
				attr: { href: url, title: "Opens the guide in your browser" },
			});
			setIcon(g.createSpan(), "external-link");
			g.addEventListener("click", (e) => {
				e.preventDefault();
				this.host.open(url);
			});
		}
	}
}
