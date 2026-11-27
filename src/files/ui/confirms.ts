/**
 * The confirms before any big job, drawn as Jet's model confirm: turning Files on, Rebuild, and scan and
 * image search. Each says the work by kind, the time as a range, the disk and what is left out; nothing
 * starts before its button.
 */
import { type App, Modal, setIcon } from "obsidian";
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

/** Pack sizes for scan and image search, in MB: scanned pages (English), images and photos, the text check. */
export const OCR_PACKS = { scans: 6, images: 38, check: 2 } as const;
/** Seconds per scanned page and per image (WebGPU), and per image without WebGPU (measured on Apple Silicon). */
export const OCR_SPEED = { page: [0.26, 0.64] as const, image: 0.46, imageCpu: 3.8 };

/** The time scan and image search takes, as a range, with and without WebGPU (pure). */
export const ocrTime = (pages: number, images: number): { gpu: [number, number]; cpu: number } => {
	const lo = pages * OCR_SPEED.page[0] + images * OCR_SPEED.image;
	const hi = pages * OCR_SPEED.page[1] + images * OCR_SPEED.image;
	return { gpu: [lo * 0.6, hi * 1.6], cpu: pages * OCR_SPEED.page[1] + images * OCR_SPEED.imageCpu };
};

/** Scan and image search's confirm: what was found, what is downloaded, its size and time. */
export class OcrConfirm extends Modal {
	constructor(
		app: App,
		private readonly found: { pages: number; images: number; webgpu: boolean },
		private readonly go: () => string | null,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("jet-mconfirm-modal");
		this.titleEl.setText("Search text in scans and images?");
		const c = this.contentEl;
		c.addClass("jet-mconfirm");
		const f = this.found;
		const lead = c.createEl("p");
		lead.appendText("Found ");
		const parts: string[] = [];
		if (f.pages) parts.push(`${f.pages.toLocaleString()} scanned PDF page${f.pages === 1 ? "" : "s"}`);
		parts.push(`${f.images.toLocaleString()} image${f.images === 1 ? "" : "s"}`);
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
		const total = OCR_PACKS.scans + OCR_PACKS.images + OCR_PACKS.check;
		row("Scanned pages", `${OCR_PACKS.scans} MB, English`);
		row("Images and photos", `${OCR_PACKS.images} MB`, "Latin, Chinese, Japanese");
		row("Text check", `${OCR_PACKS.check} MB`, "skips pictures with no text");
		row("Download", "").createEl("b", { text: `${total} MB, once` });
		const tm = ocrTime(f.pages, f.images);
		row(
			"Time",
			spanText(tm.gpu),
			f.webgpu
				? `(${aboutText(tm.cpu)} without WebGPU)`
				: "(this computer has no WebGPU: the slower figure applies)",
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
		button("Languages…", "languages").addEventListener("click", () =>
			status.setText("The languages to read come with the downloads."),
		);
		button(`Download ${total} MB and start`, "download", true).addEventListener("click", () => {
			const why = this.go();
			if (why) status.setText(why);
			else this.close();
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
