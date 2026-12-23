/**
 * The What's new window: the changes on the left, the chosen one on the right. The installed release
 * comes first, as New, Changed and Fixed; every earlier release is a group that starts closed. Everything
 * is drawn when it opens and let go when it closes.
 */
import { type App, Modal, setIcon } from "obsidian";
import { appendInline } from "./format";
import { type Change, type ChangeKind, counts, dateText, type Release } from "./notes";

const BLOB = "https://github.com/eknowledger/jet-search/blob/main";

/** Under this width the window shows one pane at a time. */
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
	private pane!: HTMLElement;
	private sel: Key = "c0:0";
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

		const head = body.createDiv({ cls: "jet-wn-head" });
		const back = head.createEl("button", { cls: "jet-wn-back clickable-icon" });
		setIcon(back.createSpan(), "chevron-left");
		back.appendText("All changes");
		back.addEventListener("click", () => this.toList());
		setIcon(head.createDiv({ cls: "jet-wn-tile" }), "sparkles");
		const t = head.createDiv({ cls: "jet-wn-ttl" });
		t.createDiv({ cls: "jet-wn-title", text: "What's new in Jet Search", attr: { id: "jet-wn-title" } });
		t.createDiv({ cls: "jet-wn-sub", text: `${now.version} · ${dateText(now.date)}` });
		el.setAttr("role", "dialog");
		el.setAttr("aria-modal", "true");
		el.setAttr("aria-labelledby", "jet-wn-title");

		const main = body.createDiv({ cls: "jet-wn-main" });
		const side = main.createDiv({ cls: "jet-wn-side" });
		this.list = side.createDiv({
			cls: "jet-wn-list",
			attr: { role: "tree", "aria-label": "Changes, by release" },
		});
		this.pane = main.createDiv({
			cls: "jet-wn-pane",
			attr: { tabindex: "0", role: "region", "aria-label": "The chosen change" },
		});
		// The list's keys, under it, outside what scrolls.
		const keys = side.createDiv({ cls: "jet-wn-keys" });
		for (const [k, what] of [
			["↑↓", "Choose"],
			["←→", "Open a release"],
			["↵", "Read"],
			["Esc", "Close"],
		] as const) {
			const s = keys.createSpan({ cls: "jet-wn-key" });
			s.createEl("kbd", { cls: "jet-wn-kbd", text: k });
			s.appendText(what);
		}
		this.list.addEventListener("keydown", (e) => this.onKey(e));
		this.list.addEventListener("click", (e) => this.onClick(e));
		this.list.addEventListener("focusin", (e) => {
			const r = (e.target as HTMLElement).closest<HTMLElement>("[data-key]");
			if (r?.dataset.key && r.dataset.key !== this.sel) this.select(r.dataset.key, false);
		});

		const foot = body.createDiv({ cls: "jet-wn-foot" });
		foot.createDiv({ cls: "jet-wn-sp" });
		const full = foot.createEl("button", { cls: "jet-wn-full", text: "Full changelog" });
		setIcon(full.createSpan(), "external-link");
		full.addEventListener("click", () => this.host.open(`${BLOB}/CHANGELOG.md#${now.anchor}`));
		foot.createEl("button", { cls: "jet-wn-done mod-cta", text: "Done" }).addEventListener("click", () =>
			this.close(),
		);

		// Last in the window, so the first change, not ×, is where focus starts.
		const x = body.createEl("button", { cls: "jet-wn-x clickable-icon", attr: { "aria-label": "Close" } });
		setIcon(x, "x");
		x.addEventListener("click", () => this.close());

		this.drawList();
		this.select(this.sel, true);
		this.observer = new ResizeObserver((entries) => {
			const w = entries[0]?.contentRect.width;
			if (w === undefined) return;
			const narrow = w < NARROW;
			el.toggleClass("is-narrow", narrow);
			if (!narrow) el.removeClass("is-pane");
		});
		this.observer.observe(el);
	}

	onClose(): void {
		this.observer?.disconnect();
		this.observer = null;
		this.contentEl.empty();
		this.host.closed?.();
	}

	private get narrow(): boolean {
		return this.modalEl.hasClass("is-narrow");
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

	private select(key: Key, focus: boolean): void {
		this.sel = key;
		this.mark();
		const el = this.row(key);
		if (focus && el) {
			el.focus({ preventScroll: true });
			el.scrollIntoView?.({ block: "nearest" });
		}
		this.drawPane();
		this.pane.scrollTop = 0;
	}

	private toggle(ri: number, open = !this.opened.has(ri)): void {
		if (open === this.opened.has(ri)) return;
		if (open) this.opened.add(ri);
		else this.opened.delete(ri);
		this.drawList();
		this.drawPane();
		// An opened release comes to the top of the list, so its changes are in view.
		const g = open ? this.row(`g${ri}`) : null;
		if (g) this.list.scrollTop += g.getBoundingClientRect().top - this.list.getBoundingClientRect().top - 8;
	}

	private onKey(e: KeyboardEvent): void {
		// A key with Ctrl, ⌘ or Alt is not the list's.
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const all = this.rows();
		const i = all.findIndex((r) => r.dataset.key === this.sel);
		const group = this.sel.startsWith("g");
		const ri = Number(group ? this.sel.slice(1) : this.sel.slice(1).split(":")[0]);
		const go = (n: number): void => {
			e.preventDefault();
			const r = all[Math.max(0, Math.min(all.length - 1, n))];
			if (r?.dataset.key) this.select(r.dataset.key, true);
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
			this.select(`g${ri}`, true);
		} else if ((e.key === "Enter" || e.key === " ") && group) {
			e.preventDefault();
			this.toggle(ri);
		} else if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			this.toPane();
		} else if (e.key === "Tab" && !e.shiftKey && this.narrow && !group) {
			e.preventDefault();
			this.toPane();
		}
	}

	private onClick(e: MouseEvent): void {
		const r = (e.target as HTMLElement).closest<HTMLElement>("[data-key]");
		const key = r?.dataset.key;
		if (!key) return;
		this.select(key, true);
		if (key.startsWith("g")) this.toggle(Number(key.slice(1)));
		else if (this.narrow) this.toPane();
	}

	/** Into the change: on a narrow window, it takes the whole width. */
	private toPane(): void {
		if (this.narrow) this.modalEl.addClass("is-pane");
		this.pane.focus();
	}

	private toList(): void {
		this.modalEl.removeClass("is-pane");
		const el = this.row(this.sel);
		el?.focus();
		el?.scrollIntoView?.({ block: "nearest" });
	}

	private drawPane(): void {
		const p = this.pane;
		p.empty();
		if (this.sel.startsWith("g")) {
			const r = this.releases[Number(this.sel.slice(1))];
			if (!r) return;
			p.createDiv({ cls: "jet-wn-kind", text: `Released ${dateText(r.date)}` });
			p.createEl("h3", { cls: "jet-wn-h", text: r.version });
			const n = counts(r);
			p.createEl("p", { cls: "jet-wn-d", text: `${n.charAt(0).toUpperCase()}${n.slice(1)}.` });
			const ul = p.createEl("ul", { cls: "jet-wn-ls" });
			for (const c of r.changes) {
				const li = ul.createEl("li", { cls: "jet-wn-li" });
				li.createEl("b", { cls: "jet-wn-b", text: c.name });
				li.appendText(": ");
				appendInline(li, c.sentence);
			}
			return;
		}
		const [a, b] = this.sel.slice(1).split(":").map(Number);
		const r = this.releases[a ?? 0];
		const c = r?.changes[b ?? 0];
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
