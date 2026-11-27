/**
 * The confirms before any big job, drawn as Jet's model confirm: turning Files on, Rebuild, and scan and
 * image search. Each says the work by kind, the time as a range, the disk and what is left out; nothing
 * starts before its button.
 */
import { type App, Modal, setIcon } from "obsidian";
import { LANG_TAGS, langInfo } from "../ocr/langs";
import { LANG_NAMES, mbText, type OcrOffer, ocrOffer } from "../ocr/offer";
import { PACK_PINS } from "../ocr/pins";
import { aboutText, type Estimate, sizeText, type Speed, spanText } from "./api";

/** Fast is offered from this many cores. */
export const FAST_CORES = 12;

const SPEED_NAME: Readonly<Record<Speed, string>> = { gently: "Gently", balanced: "Balanced", fast: "Fast" };

/** "5,000 files · 10.2 GB". */
const countLine = (files: number, bytes: number): string =>
	`${files.toLocaleString()} file${files === 1 ? "" : "s"} · ${sizeText(bytes)}`;

export type BuildConfirmIo = {
	mode: "first" | "rebuild";
	estimate: Estimate;
	speed: Speed;
	setSpeed(s: Speed): void;
	/** The index's size now (Rebuild says it beside the new one). */
	diskNow: number;
	/** What is left out: skipped, never indexed, folders. */
	left: { skipped: number; never: number; folders: number };
	/** "Set up…" for scans and images; "Review" for what is left out. */
	setUpScans(): void;
	review(): void;
	/** Start: everything, or only the files that changed (Rebuild). */
	start(mode: "all" | "changed"): void;
};

/** A radio line: `html` is built by the caller from Jet's own words (no file names). */
const radio = (parent: HTMLElement, on: boolean, fill: (t: HTMLElement) => void, pick: () => void): HTMLElement => {
	const o = parent.createDiv({ cls: "fx-opt", attr: { role: "radio", "aria-checked": String(on), tabindex: "0" } });
	o.createSpan({ cls: `fx-rd${on ? " is-on" : ""}` });
	fill(o.createSpan({ cls: "fx-t" }));
	o.addEventListener("click", pick);
	o.addEventListener("keydown", (e) => {
		if (e.key === " " || e.key === "Enter") {
			e.preventDefault();
			pick();
		}
	});
	return o;
};

/** "Start reading your files?" (Files turned on) and "Rebuild the Files index?". */
export class BuildConfirm extends Modal {
	private speed: Speed;
	private what: "all" | "changed" = "all";

	constructor(
		app: App,
		private readonly io: BuildConfirmIo,
	) {
		super(app);
		this.speed = io.speed;
	}

	onOpen(): void {
		this.modalEl.addClass("jet-mconfirm-modal");
		this.titleEl.setText(this.io.mode === "first" ? "Start reading your files?" : "Rebuild the Files index?");
		this.draw();
	}

	private draw(): void {
		const io = this.io;
		const e = io.estimate;
		const c = this.contentEl;
		c.empty();
		c.addClass("jet-mconfirm");
		const lead = c.createEl("p");
		lead.appendText("Jet will read ");
		lead.createEl("b", { text: `${e.files.toLocaleString()} file${e.files === 1 ? "" : "s"}` });
		lead.appendText(io.mode === "first" ? "." : " again.");
		const t = c.createEl("table").createEl("tbody");
		const row = (k: string): HTMLElement => {
			const r = t.createEl("tr");
			r.createEl("td", { text: k });
			return r.createEl("td");
		};
		for (const f of e.families) row(f.label).setText(countLine(f.files, f.bytes));
		if (!e.families.length) row("Files").setText("None of the types you chose are in this vault.");
		const time = row("Time");
		const speeds: Speed[] = e.cores >= FAST_CORES ? ["gently", "balanced", "fast"] : ["gently", "balanced"];
		for (const sp of speeds)
			radio(
				time,
				sp === this.speed,
				(x) => {
					x.createEl("b", { text: SPEED_NAME[sp] });
					x.appendText(" ");
					x.createSpan({ text: spanText(e.seconds[sp]) });
				},
				() => {
					this.speed = sp;
					io.setSpeed(sp);
					this.draw();
				},
			);
		const disk = row("Disk");
		disk.setText(
			io.mode === "rebuild" && io.diskNow > 0
				? `${sizeText(e.disk)} (now ${sizeText(io.diskNow)})`
				: sizeText(e.disk),
		);
		if (e.images || e.scannedPdfs) {
			const ni = row("Not included");
			const parts = [
				e.images ? `${e.images.toLocaleString()} image${e.images === 1 ? "" : "s"}` : "",
				e.scannedPdfs ? `${e.scannedPdfs.toLocaleString()} PDF${e.scannedPdfs === 1 ? "" : "s"}` : "",
			].filter(Boolean);
			ni.appendText(`Text in scans and images: ${parts.join(", ")} `);
			const link = ni.createSpan({ cls: "fx-link", text: "Set up…", attr: { role: "button" } });
			link.addEventListener("click", () => {
				this.close();
				io.setUpScans();
			});
		}
		const left = row("Left out");
		const l = io.left;
		const bits =
			io.mode === "first"
				? [l.folders ? `${l.folders} folder${l.folders === 1 ? "" : "s"}` : "", "Obsidian's excluded files"]
				: [
						l.skipped ? `${l.skipped.toLocaleString()} skipped` : "",
						l.never ? `${l.never.toLocaleString()} never indexed` : "",
						l.folders ? `${l.folders} folder${l.folders === 1 ? "" : "s"}` : "",
					];
		left.appendText(`${bits.filter(Boolean).join(", ") || "Nothing"} `);
		const rv = left.createSpan({ cls: "fx-link", text: "Review", attr: { role: "button" } });
		rv.addEventListener("click", () => {
			this.close();
			io.review();
		});
		if (io.mode === "rebuild") {
			const ch = c.createDiv({ cls: "fx-choice" });
			radio(
				ch,
				this.what === "all",
				(x) => x.appendText("Rebuild everything"),
				() => {
					this.what = "all";
					this.draw();
				},
			);
			radio(
				ch,
				this.what === "changed",
				(x) => {
					x.appendText("Only files that changed ");
					x.createSpan({
						cls: "fx-faint",
						text: `(${e.changed.files.toLocaleString()} file${e.changed.files === 1 ? "" : "s"}, ${spanText(e.changed.seconds)})`,
					});
				},
				() => {
					this.what = "changed";
					this.draw();
				},
			);
		}
		c.createEl("p", { cls: "jet-mstatus" });
		const btns = c.createDiv({ cls: "jet-mbtns" });
		const cancel = btns.createEl("button", { text: io.mode === "first" ? "Not now" : "Cancel" });
		cancel.addEventListener("click", () => this.close());
		const go = btns.createEl("button", {
			cls: "mod-cta",
			text: io.mode === "first" ? "Start reading" : this.what === "changed" ? "Update" : "Rebuild",
		});
		go.addEventListener("click", () => {
			this.close();
			io.start(this.what);
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export type OcrConfirmIo = {
	/** What was found, the downloads and the time, for the languages chosen now (asked again after Languages…). */
	offer(): Promise<OcrOffer>;
	/** Languages…: the languages dialog; `done` is called when they changed. */
	languages(done: () => void): void;
	/** Download the packs (checked) and turn it on; throws with the reason when that fails. */
	start(o: OcrOffer, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<void>;
};

/** Scan and image search's confirm: what was found, what is downloaded, its size and time. */
export class OcrConfirm extends Modal {
	private abort: AbortController | null = null;

	constructor(
		app: App,
		private readonly io: OcrConfirmIo,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("jet-mconfirm-modal");
		this.titleEl.setText("Search text in scans and images?");
		this.contentEl.addClass("jet-mconfirm");
		void this.draw();
	}

	private async draw(): Promise<void> {
		const c = this.contentEl;
		const f = await this.io.offer();
		c.empty();
		const lead = c.createEl("p");
		const parts: string[] = [];
		if (f.pages) parts.push(`${f.pages.toLocaleString()} scanned PDF page${f.pages === 1 ? "" : "s"}`);
		parts.push(`${f.images.toLocaleString()} image${f.images === 1 ? "" : "s"}`);
		lead.appendText("Found ");
		parts.forEach((p, i) => {
			if (i) lead.appendText(" and ");
			lead.createEl("b", { text: p });
		});
		lead.appendText(". Jet reads the words in them on this device.");
		const t = c.createEl("table").createEl("tbody");
		const row = (k: string, v: string, faint = ""): HTMLElement => {
			const r = t.createEl("tr");
			r.createEl("td", { text: k });
			const d = r.createEl("td");
			d.appendText(v);
			if (faint) d.createSpan({ cls: "fx-faint", text: ` ${faint}` });
			return d;
		};
		const size = (b: number): string => (b ? mbText(b) : "installed");
		row(
			"Scanned pages",
			`${size(f.scans.bytes)}, English`,
			f.scans.extra.map((x) => `+ ${x.name} ${size(x.bytes)}`).join(" "),
		);
		row("Images and photos", size(f.photos.bytes), f.photos.scripts);
		row("Text check", size(f.check.bytes), "skips pictures with no text");
		row("Download", "").createEl("b", {
			text: f.download ? `${mbText(f.download)}, once` : "Nothing: all installed",
		});
		row(
			"Time",
			spanText(f.seconds),
			f.webgpu === false
				? "(this computer has no WebGPU: the slower figure applies)"
				: `(${aboutText(f.cpuSeconds)} without WebGPU)`,
		);
		c.createEl("p", {
			cls: "fx-foot",
			text: "Runs only when the computer is idle. You can pause it. Nothing is downloaded before you press the button.",
		});
		const status = c.createEl("p", { cls: "jet-mstatus" });
		const btns = c.createDiv({ cls: "jet-mbtns" });
		const button = (text: string, icon: string | null, cta = false): HTMLButtonElement => {
			const b = btns.createEl("button", { cls: cta ? "mod-cta" : "" });
			if (icon) setIcon(b.createSpan({ cls: "jet-mbi" }), icon);
			b.createSpan({ text });
			return b;
		};
		button("Cancel", null).addEventListener("click", () => this.close());
		const langs = button("Languages…", "languages");
		langs.addEventListener("click", () => this.io.languages(() => void this.draw()));
		const go = button(f.download ? `Download ${mbText(f.download)} and start` : "Start", "download", true);
		go.addEventListener("click", () => {
			go.disabled = true;
			langs.disabled = true;
			const abort = (this.abort = new AbortController());
			status.setText(f.download ? "Downloading…" : "Starting…");
			this.io
				.start(
					f,
					(done, total) => status.setText(`Downloading ${mbText(done)} of ${mbText(total)}…`),
					abort.signal,
				)
				.then(
					() => {
						this.abort = null;
						this.close();
					},
					(e: unknown) => {
						this.abort = null;
						go.disabled = false;
						langs.disabled = false;
						status.setText(
							abort.signal.aborted
								? "Cancelled: nothing was turned on."
								: `Nothing was turned on: ${e instanceof Error ? e.message : String(e)}`,
						);
					},
				);
		});
	}

	onClose(): void {
		// Closing while it downloads stops the download; what was checked and stored stays for next time.
		this.abort?.abort();
		this.contentEl.empty();
	}
}

export type OcrLangsIo = {
	chosen: readonly string[];
	installed: ReadonlySet<string>;
	save(langs: string[]): void;
};

/** Languages for scans and images: each language or script a small download of its own; English always. */
export class OcrLangs extends Modal {
	private pick: Set<string>;

	constructor(
		app: App,
		private readonly io: OcrLangsIo,
	) {
		super(app);
		this.pick = new Set(["en", ...io.chosen]);
	}

	onOpen(): void {
		this.modalEl.addClass("jet-mconfirm-modal");
		this.titleEl.setText("Languages for scans and images");
		this.contentEl.addClass("jet-mconfirm");
		this.draw();
	}

	private draw(): void {
		const c = this.contentEl;
		c.empty();
		c.createEl("p", { text: "Each language or script is a separate, small download." });
		const packBytes = (id: string): number => (this.io.installed.has(id) ? 0 : (PACK_PINS[id]?.bytes ?? 0));
		const group = (title: string, tags: readonly string[]): void => {
			if (!tags.length) return;
			const g = c.createDiv({ cls: "fx-lg" });
			g.createDiv({ cls: "fx-lh", text: title });
			for (const tag of tags) {
				const info = langInfo(tag);
				if (!info) continue;
				const locked = tag === "en";
				const on = this.pick.has(tag);
				const r = g.createDiv({ cls: "fx-lr" });
				const ck = r.createSpan({ cls: `fx-ck${on ? " is-on" : ""}${locked ? " is-lock" : ""}` });
				if (on) setIcon(ck, "check");
				const nm = r.createSpan({ cls: "nm", text: LANG_NAMES[tag] ?? tag });
				const scan = info.tess && info.tess !== "eng" ? packBytes(`scan-${info.tess}`) : 0;
				const photo = info.rec && info.rec !== "v6" ? packBytes(`photo-${info.rec}`) : 0;
				const note = locked
					? "included · photos use the image download"
					: !info.tess && info.rec === "v6"
						? "read by the image download"
						: photo
							? `photos add ${mbText(photo)}`
							: info.tess === "eng"
								? "read with English"
								: "";
				if (note) nm.createEl("i", { text: note });
				r.createSpan({ cls: "sz", text: locked || (!scan && !photo) ? "included" : mbText(scan || photo) });
				if (!locked)
					r.addEventListener("click", () => {
						if (on) this.pick.delete(tag);
						else this.pick.add(tag);
						this.draw();
					});
			}
		};
		const latin = LANG_TAGS.filter((t) => langInfo(t)?.script === "latin" && t !== "nb");
		const cjk = LANG_TAGS.filter((t) => ["chinese", "japanese", "korean"].includes(langInfo(t)?.script ?? ""));
		const other = LANG_TAGS.filter((t) => !latin.includes(t) && !cjk.includes(t) && t !== "nb");
		group("Latin script", latin);
		group("Other scripts", other);
		group("Chinese, Japanese and Korean", cjk);
		c.createEl("p", { cls: "jet-mstatus" });
		const btns = c.createDiv({ cls: "jet-mbtns" });
		const chosen = LANG_TAGS.filter((t) => this.pick.has(t));
		const o = ocrOffer({ pages: 1, images: 1 }, chosen, { installed: this.io.installed });
		const sum = btns.createSpan({ cls: "fx-faint fx-lsum" });
		sum.setText(
			`${chosen.map((t) => LANG_NAMES[t] ?? t).join(", ")} · ${o.download ? mbText(o.download) : "installed"}`,
		);
		btns.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
		btns.createEl("button", { cls: "mod-cta", text: "Use these" }).addEventListener("click", () => {
			this.io.save(chosen);
			this.close();
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
