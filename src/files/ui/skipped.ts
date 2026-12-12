/**
 * The Skipped files window: why files are not searchable, grouped by reason, with Retry and Never index
 * (one click, Undo in a toast). The list is virtual: only the rows in view (and a few more) are in the
 * page, so 37 rows or 10,000 cost about the same.
 */
import { type App, Modal, setIcon } from "obsidian";
import { crumb } from "../../modal/format";
import { HARD_MAX_FILE_MB } from "../pool/budget";
import {
	limitText,
	MOST_TEXT,
	type NeverRule,
	overMost,
	READ_LIMITS,
	remedyOf,
	type SkippedFile,
	type SkipReason,
	sizeText,
} from "./api";
import { KIND_ICON, kindOf } from "./kinds";

/** The reasons in the window's order, their names, chips and what each group says. */
export const REASONS: ReadonlyArray<{ id: SkipReason; name: string; chip: string }> = [
	{ id: "scan", name: "Scans and images", chip: "Scans and images" },
	{ id: "password", name: "Password protected", chip: "Password" },
	{ id: "size", name: "Too large", chip: "Too large" },
	{ id: "reading", name: "Over a reading limit", chip: "Over a reading limit" },
	{ id: "damaged", name: "Damaged", chip: "Damaged" },
	{ id: "unsupported", name: "Not supported", chip: "Not supported" },
	{ id: "long", name: "Too long", chip: "Too long" },
	{ id: "sync", name: "Waiting for sync", chip: "Waiting for sync" },
];

/** Rows a group shows before "Show N more". */
export const GROUP_SHOWN = 3;
export const HEIGHT = { group: 56, row: 44, more: 32 } as const;
/** Pixels drawn above and below the view. */
const OVERSCAN = 220;

export type View = {
	chip: SkipReason | "all";
	filter: string;
	group: "reason" | "none";
	sort: "name" | "size" | "folder";
	/** Groups whose "Show N more" was chosen. */
	open: ReadonlySet<SkipReason>;
};

export type Line =
	| { type: "group"; reason: SkipReason; count: number }
	| { type: "row"; file: SkippedFile }
	| { type: "more"; reason: SkipReason; n: number };

const nameOf = (p: string): string => p.slice(p.lastIndexOf("/") + 1);

/** The files a view shows (pure): its chip's reason and its filter. A group's buttons act on these only. */
export const keptOf = (files: readonly SkippedFile[], v: View): SkippedFile[] => {
	const q = v.filter.trim().toLowerCase();
	return files.filter((f) => (v.chip === "all" || f.reason === v.chip) && (!q || f.path.toLowerCase().includes(q)));
};

/** The window's lines for a view (pure): filtered, sorted, grouped; a group shows its first rows. */
export const linesOf = (files: readonly SkippedFile[], v: View): Line[] => {
	const kept = keptOf(files, v);
	const cmp: Record<View["sort"], (a: SkippedFile, b: SkippedFile) => number> = {
		name: (a, b) => nameOf(a.path).localeCompare(nameOf(b.path), undefined, { numeric: true }),
		size: (a, b) => b.size - a.size,
		folder: (a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }),
	};
	const sorted = [...kept].sort(cmp[v.sort]);
	if (v.group === "none") return sorted.map((file) => ({ type: "row", file }));
	const out: Line[] = [];
	for (const r of REASONS) {
		const g = sorted.filter((f) => f.reason === r.id);
		if (!g.length) continue;
		out.push({ type: "group", reason: r.id, count: g.length });
		// One reason chosen, or the group opened: all of it.
		const all = v.chip !== "all" || v.open.has(r.id);
		const shown = all ? g : g.slice(0, GROUP_SHOWN);
		for (const file of shown) out.push({ type: "row", file });
		if (shown.length < g.length) out.push({ type: "more", reason: r.id, n: g.length - shown.length });
	}
	return out;
};

/** Each line's top, and the whole height. */
export const layoutOf = (lines: readonly Line[]): { tops: number[]; height: number } => {
	const tops: number[] = [];
	let y = 0;
	for (const l of lines) {
		tops.push(y);
		y += HEIGHT[l.type];
	}
	return { tops, height: y };
};

/** The lines that meet the view (with some above and below), as [first, end). */
export const inView = (tops: readonly number[], height: number, scroll: number, view: number): [number, number] => {
	const lo = scroll - OVERSCAN;
	const hi = scroll + view + OVERSCAN;
	let a = 0;
	while (a < tops.length && (tops[a + 1] ?? height) <= lo) a++;
	let b = a;
	while (b < tops.length && (tops[b] as number) < hi) b++;
	return [a, b];
};

export type SkippedIo = {
	load(): Promise<{ skipped: SkippedFile[]; never: readonly NeverRule[]; folders: readonly string[] }>;
	retry(paths: readonly string[]): Promise<void>;
	/** Read it whatever the limit (the limit is lifted for these files). */
	indexAnyway(paths: readonly string[]): Promise<void>;
	never(paths: readonly string[]): Promise<void>;
	unnever(paths: readonly string[]): Promise<void>;
	reveal(path: string): void;
	open(path: string): void;
	/** Scan and image search, from its offer; the size limit; the leave-out list. */
	setUpScans(): void;
	raiseLimit(): void;
	openSettings(): void;
	maxMB(): number;
	/** Files in a folder rule (its names are left out too). */
	filesIn(folder: string): number;
};

/** What a group says under its name. */
const groupDesc = (r: SkipReason, maxMB: number): string => {
	switch (r) {
		case "scan":
			return "The text exists only as a picture.";
		case "password":
			// Jet never asks for a password: it would have to keep it, or the text would sit unprotected in the index.
			return "Remove the password in the file's own app, then Retry.";
		case "size":
			return `Over ${limitText(maxMB)}.`;
		case "reading":
			return `Over ${READ_LIMITS.pages}, ${READ_LIMITS.unzipped}, ${READ_LIMITS.seconds} seconds of reading, or another reading limit.`;
		case "damaged":
			return "The file could not be read.";
		case "unsupported":
			return "A variant of the format Jet does not read yet.";
		case "long":
			return "More text than Jet keeps for one file.";
		case "sync":
			return "Jet checks again by itself.";
		default:
			return "";
	}
};

export class SkippedModal extends Modal {
	private tab: "skipped" | "never" = "skipped";
	private view: View = { chip: "all", filter: "", group: "reason", sort: "name", open: new Set() };
	private files: SkippedFile[] = [];
	private never: readonly NeverRule[] = [];
	private folders: readonly string[] = [];
	private lines: Line[] = [];
	private tops: number[] = [];
	private listEl!: HTMLElement;
	private spaceEl!: HTMLElement;
	private toastEl: HTMLElement | null = null;
	private toastTimer: number | null = null;
	private frame = 0;

	constructor(
		app: App,
		private readonly io: SkippedIo,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("fx-sk");
		this.titleEl.remove();
		void this.reload();
	}

	onClose(): void {
		if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
		window.cancelAnimationFrame(this.frame);
		this.contentEl.empty();
	}

	private async reload(): Promise<void> {
		const d = await this.io.load();
		this.files = d.skipped;
		this.never = d.never;
		this.folders = d.folders;
		this.draw();
	}

	/** The whole window (the tabs, the bar, the chips, the list, the foot). */
	private draw(): void {
		const m = this.modalEl;
		for (const el of Array.from(
			m.querySelectorAll(
				":scope > .fx-sk-head, :scope > .fx-sk-bar, :scope > .fx-sk-chips, :scope > .fx-sk-list, :scope > .fx-sk-foot",
			),
		))
			el.remove();
		this.contentEl.remove();
		const sync = this.files.filter((f) => f.reason === "sync").length;
		const skipped = this.files.length - sync;
		const head = m.createDiv({ cls: "fx-sk-head" });
		const title = head.createDiv({ cls: "fx-sk-title" });
		// Obsidian's own close button sits at the title's right.
		title.createDiv({ cls: "modal-title", text: "Skipped files" });
		head.createDiv({
			cls: "fx-sk-sub",
			text:
				this.tab === "never"
					? "Names stay searchable."
					: this.files.length
						? `${skipped.toLocaleString()} skipped${sync ? `, ${sync.toLocaleString()} waiting for sync` : ""}.`
						: "All files are searchable.",
		});
		const tabs = head.createDiv({ cls: "fx-sk-tabs", attr: { role: "tablist" } });
		const tab = (id: "skipped" | "never", name: string, n: number): void => {
			const t = tabs.createSpan({ cls: `fx-sk-tab${this.tab === id ? " is-on" : ""}`, attr: { role: "tab" } });
			t.appendText(name);
			t.createEl("b", { text: n.toLocaleString() });
			t.addEventListener("click", () => {
				this.tab = id;
				this.draw();
			});
		};
		tab("skipped", "Skipped", skipped);
		tab("never", "Never indexed", this.never.length + this.folders.length);
		if (this.tab === "skipped" && this.files.length) this.drawBar(m);
		this.listEl = m.createDiv({ cls: "fx-sk-list" });
		this.spaceEl = this.listEl.createDiv({ cls: "fx-sk-space" });
		this.listEl.addEventListener("scroll", () => {
			window.cancelAnimationFrame(this.frame);
			this.frame = window.requestAnimationFrame(() => this.drawRows());
		});
		const foot = m.createDiv({ cls: "fx-sk-foot" });
		foot.createSpan({ cls: "sp" });
		foot.createEl("button", { cls: "mod-cta", text: "Close" }).addEventListener("click", () => this.close());
		if (this.toastEl) m.append(this.toastEl);
		this.layout();
	}

	private drawBar(m: HTMLElement): void {
		const bar = m.createDiv({ cls: "fx-sk-bar" });
		const input = bar.createEl("input", { attr: { type: "search", placeholder: "Filter by name or folder…" } });
		input.value = this.view.filter;
		input.addEventListener("input", () => {
			this.view = { ...this.view, filter: input.value };
			this.layout();
		});
		const select = <T extends string>(
			value: T,
			options: ReadonlyArray<readonly [T, string]>,
			set: (v: T) => void,
		): void => {
			const s = bar.createEl("select", { cls: "dropdown" });
			for (const [v, label] of options) s.createEl("option", { text: label, attr: { value: v } });
			s.value = value;
			s.addEventListener("change", () => set(s.value as T));
		};
		select(
			this.view.group,
			[
				["reason", "Group by reason"],
				["none", "No groups"],
			],
			(g) => {
				this.view = { ...this.view, group: g };
				this.layout();
			},
		);
		select(
			this.view.sort,
			[
				["name", "Name"],
				["size", "Size"],
				["folder", "Folder"],
			],
			(s) => {
				this.view = { ...this.view, sort: s };
				this.layout();
			},
		);
		const chips = m.createDiv({ cls: "fx-sk-chips" });
		const chip = (id: SkipReason | "all", name: string, n: number): void => {
			const c = chips.createSpan({
				cls: `fx-sk-chip${this.view.chip === id ? " is-on" : ""}`,
				attr: { role: "button" },
			});
			c.appendText(name);
			c.createEl("b", { text: n.toLocaleString() });
			c.addEventListener("click", () => {
				this.view = { ...this.view, chip: id };
				for (const el of Array.from(chips.children)) el.toggleClass("is-on", el === c);
				this.layout();
			});
		};
		chip("all", "All", this.files.length);
		for (const r of REASONS) {
			const n = this.files.filter((f) => f.reason === r.id).length;
			if (n) chip(r.id, r.chip, n);
		}
	}

	/** The lines for the view, their places, then the ones in view. */
	private layout(): void {
		if (this.tab === "never") {
			this.drawNever();
			return;
		}
		if (!this.files.length) {
			this.spaceEl.empty();
			this.spaceEl.addClass("is-full");
			const e = this.spaceEl.createDiv({ cls: "fx-sk-empty" });
			setIcon(e.createSpan({ cls: "big" }), "check");
			e.createEl("b", { text: "No skipped files" });
			return;
		}
		this.spaceEl.removeClass("is-full");
		this.lines = linesOf(this.files, this.view);
		const l = layoutOf(this.lines);
		this.tops = l.tops;
		this.spaceEl.style.height = `${l.height}px`;
		this.drawRows();
	}

	/** Only the lines in view are in the page. */
	private drawRows(): void {
		if (this.tab !== "skipped" || !this.files.length) return;
		const view = this.listEl.clientHeight || 420;
		const total = this.lines.length ? (this.tops.at(-1) ?? 0) + HEIGHT[(this.lines.at(-1) as Line).type] : 0;
		const [a, b] = inView(this.tops, total, this.listEl.scrollTop, view);
		this.spaceEl.empty();
		for (let i = a; i < b; i++) this.drawLine(this.lines[i] as Line, this.tops[i] as number);
	}

	private drawLine(l: Line, top: number): void {
		const max = this.io.maxMB();
		if (l.type === "group") {
			const g = this.spaceEl.createDiv({ cls: "fx-sk-grp" });
			g.style.top = `${top}px`;
			const t = g.createDiv({ cls: "t" });
			const n = t.createDiv({ cls: "n", text: REASONS.find((r) => r.id === l.reason)?.name ?? "" });
			n.createSpan({ text: l.count.toLocaleString() });
			const d = groupDesc(l.reason, max);
			if (d) t.createDiv({ cls: "d", text: d });
			const a = g.createDiv({ cls: "a" });
			// The files the group shows: none the filter hides.
			const group = (): SkippedFile[] => keptOf(this.files, this.view).filter((f) => f.reason === l.reason);
			const paths = (): string[] => group().map((f) => f.path);
			const btn = (text: string, run: () => void): void => {
				a.createEl("button", { text }).addEventListener("click", run);
			};
			// They go to a setting: the window closes first, so what they open is not hidden behind it.
			if (l.reason === "scan")
				btn("Set up…", () => {
					this.close();
					this.io.setUpScans();
				});
			// At the most Jet reads, there is no higher limit to go to.
			if (l.reason === "size" && max < HARD_MAX_FILE_MB)
				btn("Raise limit…", () => {
					this.close();
					this.io.raiseLimit();
				});
			// Each group offers only what helps its files: a size limit is lifted, never read again within it,
			// and past a reading limit a Retry would only fail again.
			if (l.reason === "size") {
				const can = (): string[] =>
					group()
						.filter((f) => remedyOf(f) === "anyway")
						.map((f) => f.path);
				const n = can().length;
				if (n > 1)
					btn(
						n === l.count ? `Index all ${n.toLocaleString()} anyway` : `Index ${n.toLocaleString()} anyway`,
						() => void this.act(() => this.io.indexAnyway(can())),
					);
			} else if (l.reason !== "reading" && l.reason !== "sync" && l.count > 1)
				btn(`Retry all ${l.count.toLocaleString()}`, () => void this.act(() => this.io.retry(paths())));
			if (l.reason !== "sync" && l.count > 1) btn("Never index these", () => this.leaveOut(paths()));
			return;
		}
		if (l.type === "more") {
			const m = this.spaceEl.createDiv({
				cls: "fx-sk-more",
				text: `Show ${l.n.toLocaleString()} more`,
				attr: { role: "button" },
			});
			m.style.top = `${top}px`;
			m.addEventListener("click", () => {
				this.view = { ...this.view, open: new Set([...this.view.open, l.reason]) };
				this.layout();
			});
			return;
		}
		const f = l.file;
		const r = this.spaceEl.createDiv({ cls: "fx-sk-row" });
		r.style.top = `${top}px`;
		setIcon(r.createSpan({ cls: "ic" }), KIND_ICON[kindOf(f.path)]);
		const b = r.createDiv({ cls: "b" });
		const l1 = b.createDiv({ cls: "l1" });
		l1.createSpan({ cls: "nm", text: nameOf(f.path) });
		const folder = crumb(f.path);
		if (folder) l1.createSpan({ cls: "fo", text: folder });
		const detail =
			f.reason === "size"
				? overMost(f.size)
					? `Over ${MOST_TEXT}`
					: f.size > max * 1024 * 1024
						? `Limit ${limitText(max)}`
						: ""
				: f.reason === "reading"
					? f.code === "timeout"
						? "Reading took too long"
						: "More than Jet reads of one file"
					: f.reason === "sync"
						? "Checked again soon"
						: f.pages
							? `${f.pages.toLocaleString()} page${f.pages === 1 ? "" : "s"}`
							: "";
		if (detail) b.createDiv({ cls: "l2", text: detail });
		r.createSpan({ cls: "sz", text: sizeText(f.size) });
		const ac = r.createSpan({ cls: "ac" });
		const btn = (text: string, run: () => void): void => {
			ac.createEl("button", { text }).addEventListener("click", run);
		};
		// Only what can help it: past the most Jet reads, or a page or unzip limit, neither would.
		const remedy = remedyOf(f);
		if (remedy === "anyway") btn("Index anyway", () => void this.act(() => this.io.indexAnyway([f.path])));
		else if (remedy === "retry")
			btn(f.reason === "sync" ? "Check now" : "Retry", () => void this.act(() => this.io.retry([f.path])));
		btn("Never index", () => this.leaveOut([f.path]));
		const icon = (name: string, label: string, run: () => void): void => {
			const i = ac.createSpan({ cls: "ib", attr: { role: "button", "aria-label": label } });
			setIcon(i, name);
			i.addEventListener("click", run);
		};
		icon("folder-open", "Reveal in folder", () => this.io.reveal(f.path));
		icon("arrow-up-right", "Open file", () => this.io.open(f.path));
	}

	/** The Never indexed tab: each file with the date it was left out, then the folder rules. */
	private drawNever(): void {
		this.spaceEl.empty();
		this.spaceEl.removeClass("is-full");
		if (!this.never.length && !this.folders.length) {
			this.spaceEl.addClass("is-full");
			const e = this.spaceEl.createDiv({ cls: "fx-sk-empty" });
			setIcon(e.createSpan({ cls: "big" }), "check");
			e.createEl("b", { text: "Nothing is left out" });
			return;
		}
		let top = 0;
		const row = (
			icon: string,
			name: string,
			folder: string,
			detail: string,
			size: string,
			button: string,
			run: () => void,
		): void => {
			const r = this.spaceEl.createDiv({ cls: "fx-sk-row" });
			r.style.top = `${top}px`;
			top += HEIGHT.row;
			setIcon(r.createSpan({ cls: "ic" }), icon);
			const b = r.createDiv({ cls: "b" });
			const l1 = b.createDiv({ cls: "l1" });
			l1.createSpan({ cls: "nm", text: name });
			if (folder) l1.createSpan({ cls: "fo", text: folder });
			if (detail) b.createDiv({ cls: "l2", text: detail });
			r.createSpan({ cls: "sz", text: size });
			r.createSpan({ cls: "ac" }).createEl("button", { text: button }).addEventListener("click", run);
		};
		const when = (at: number): string =>
			new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
		for (const n of this.never) {
			const f = this.app.vault.getFileByPath(n.path);
			row(
				KIND_ICON[kindOf(n.path)],
				nameOf(n.path),
				crumb(n.path),
				when(n.at),
				f ? sizeText(f.stat.size) : "",
				"Search again",
				() => void this.act(() => this.io.unnever([n.path])),
			);
		}
		for (const d of this.folders) {
			const n = this.io.filesIn(d);
			row(
				"folder",
				`${d}/`,
				"",
				`Folder · ${n.toLocaleString()} file${n === 1 ? "" : "s"}, names too`,
				"",
				"Open settings",
				() => {
					this.close();
					this.io.openSettings();
				},
			);
		}
		this.spaceEl.style.height = `${top}px`;
	}

	/** Run an action, then the list again (Retry only queues: the file leaves the list). */
	private async act(run: () => Promise<void>): Promise<void> {
		await run();
		await this.reload();
	}

	/** Never index: at once, with Undo in a toast for ten seconds. */
	private leaveOut(paths: readonly string[]): void {
		void this.act(() => this.io.never(paths)).then(() => {
			this.toastEl?.remove();
			if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
			const t = this.modalEl.createDiv({ cls: "fx-sk-toast" });
			t.appendText(
				paths.length === 1
					? `${nameOf(paths[0] as string)} left out.`
					: `${paths.length.toLocaleString()} files left out.`,
			);
			const u = t.createEl("u", { text: "Undo", attr: { role: "button" } });
			u.addEventListener("click", () => {
				this.toastEl?.remove();
				this.toastEl = null;
				void this.act(() => this.io.unnever(paths));
			});
			this.toastEl = t;
			this.toastTimer = window.setTimeout(() => {
				this.toastEl?.remove();
				this.toastEl = null;
			}, 10_000);
		});
	}
}
