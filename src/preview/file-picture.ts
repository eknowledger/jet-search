/**
 * The file itself in the preview: a PDF's page drawn by Obsidian's own PDF engine (pdf.js, loaded by Obsidian
 * when first asked, so nothing of it is in Jet), with the words marked where they are on the page; an image
 * file as the picture. Only for the selected row, only once the selection has rested; a newer selection
 * cancels the drawing. One PDF is kept open at a time. Its text in the preview stays as it is: the picture
 * comes above it, and a file that cannot be drawn (no password, a damaged file, a picture format the
 * window cannot show) simply has none.
 */

/** The part of pdf.js used here (Obsidian's build, 5.x). */
export type PdfJsLib = {
	getDocument(src: Record<string, unknown>): { promise: Promise<PdfDocument>; destroy(): Promise<void> };
	Util: { transform(a: readonly number[], b: readonly number[]): number[] };
};
type PdfDocument = { numPages: number; getPage(n: number): Promise<PdfPage>; destroy(): Promise<void> };
type Viewport = { width: number; height: number; scale: number; transform: number[] };
type PdfPage = {
	getViewport(o: { scale: number }): Viewport;
	render(o: { canvasContext: CanvasRenderingContext2D; viewport: Viewport }): {
		promise: Promise<void>;
		cancel(): void;
	};
	getTextContent(): Promise<{ items: Array<TextItem | { type: string }> }>;
};
export type TextItem = { str: string; transform: number[]; width: number; height: number };

/** A PDF larger than this is not drawn (the text preview stays): its bytes are read whole by the engine. */
export const PICTURE_MAX_BYTES = 64 * 1024 * 1024;
/** Pixels drawn per CSS pixel, at most (a sharp page on a Retina screen, no more). */
const MAX_DPR = 2;

/** A word's place on the drawn page, in CSS pixels from its top left corner. */
export type MarkBox = { x: number; y: number; w: number; h: number };

const fold = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Where the words are on the page: each text run that holds a word (at a word's start, as the index matched
 * it) gives a box, its left and width found by the run's letters measured in proportion. `measure` gives a
 * string's width in any font (the proportions are what count). Upright text only: a turned run is skipped.
 */
export const markBoxes = (
	items: readonly TextItem[],
	terms: readonly string[],
	toPage: (t: readonly number[]) => number[],
	scale: number,
	measure: (s: string) => number,
): MarkBox[] => {
	const words = [...new Set(terms.map(fold).filter((t) => t.length >= 2))];
	if (!words.length) return [];
	const out: MarkBox[] = [];
	for (const it of items) {
		if (!it.str || !it.width) continue;
		const low = fold(it.str);
		if (low.length !== it.str.length) continue;
		const t = toPage(it.transform);
		const [, b, c, d, e, f] = t as [number, number, number, number, number, number];
		if (Math.abs(b) > 1e-3 || Math.abs(c) > 1e-3) continue;
		const h = Math.hypot(c, d) || Math.abs(d) || it.height * scale;
		const total = measure(it.str) || 1;
		const ratio = (it.width * scale) / total;
		for (const w of words) {
			for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + 1)) {
				// At a word's start only ("tax" marks "taxes", not "syntax").
				if (i > 0 && /[\p{L}\p{N}]/u.test(low[i - 1]!)) continue;
				let end = i + w.length;
				while (end < low.length && /[\p{L}\p{N}]/u.test(low[end]!)) end++;
				out.push({
					x: e + measure(it.str.slice(0, i)) * ratio,
					y: f - h,
					w: measure(it.str.slice(i, end)) * ratio,
					h: h * 1.15,
				});
			}
		}
	}
	return out;
};

export class FilePicture {
	private open: { key: string; doc: Promise<PdfDocument>; task: { destroy(): Promise<void> } } | null = null;
	private render: { cancel(): void } | null = null;
	private ctx: CanvasRenderingContext2D | null = null;

	constructor(private readonly load: () => Promise<PdfJsLib>) {}

	/** A string's width in a fixed font, for the marks' proportions. */
	private measure = (s: string): number => {
		this.ctx ??= createEl("canvas").getContext("2d");
		if (!this.ctx) return s.length;
		this.ctx.font = "100px sans-serif";
		return this.ctx.measureText(s).width;
	};

	/**
	 * Draw page `n` of a PDF into `box` (its width is the box's), the words marked. `alive` says whether the
	 * preview still wants it; when it stops, the drawing is cancelled. Resolves false when nothing was drawn.
	 */
	async pdf(
		o: { url: string; key: string; size: number; n: number; terms: readonly string[] },
		box: HTMLElement,
		alive: () => boolean,
	): Promise<boolean> {
		if (o.size > PICTURE_MAX_BYTES) return false;
		this.cancel();
		try {
			const lib = await this.load();
			if (!alive()) return false;
			if (this.open?.key !== o.key) {
				this.close();
				const task = lib.getDocument({ url: o.url, isEvalSupported: false, disableAutoFetch: true });
				this.open = { key: o.key, doc: task.promise, task };
			}
			const doc = await this.open.doc;
			if (!alive() || o.n < 1 || o.n > doc.numPages) return false;
			const page = await doc.getPage(o.n);
			if (!alive()) return false;
			const css = Math.max(1, box.clientWidth);
			const base = page.getViewport({ scale: 1 });
			box.style.aspectRatio = `${base.width} / ${base.height}`;
			const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
			const vp = page.getViewport({ scale: (css / base.width) * dpr });
			const canvas = createEl("canvas", { cls: "fx-pv-canvas" });
			canvas.width = Math.round(vp.width);
			canvas.height = Math.round(vp.height);
			const g = canvas.getContext("2d");
			if (!g) return false;
			const r = page.render({ canvasContext: g, viewport: vp });
			this.render = r;
			await r.promise;
			this.render = null;
			if (!alive()) return false;
			// Drawn off the page, then swapped in whole with its marks.
			const layer = createDiv({ cls: "fx-pv-marks" });
			const items = (await page.getTextContent()).items.filter((i): i is TextItem => "str" in i);
			if (!alive()) return false;
			for (const m of markBoxes(
				items,
				o.terms,
				(t) => lib.Util.transform(vp.transform, t),
				vp.scale,
				this.measure,
			))
				layer.createDiv({
					cls: "fx-pv-mark",
					attr: {
						style: `left:${(m.x / dpr).toFixed(1)}px;top:${(m.y / dpr).toFixed(1)}px;width:${(m.w / dpr).toFixed(1)}px;height:${(m.h / dpr).toFixed(1)}px`,
					},
				});
			box.empty();
			box.append(canvas, layer);
			box.addClass("is-drawn");
			return true;
		} catch {
			// No password, a damaged file, a cancelled drawing: the text preview stays alone.
			this.render = null;
			return false;
		}
	}

	/** An image file, as the window shows it (decoded off the main thread); removed when it cannot be shown. */
	image(url: string, box: HTMLElement): void {
		const img = box.createEl("img", { cls: "fx-pv-img", attr: { alt: "", decoding: "async", src: url } });
		img.addEventListener("error", () => box.remove(), { once: true });
		img.addEventListener("load", () => box.addClass("is-drawn"), { once: true });
	}

	/** Stop a drawing in progress. */
	cancel(): void {
		this.render?.cancel();
		this.render = null;
	}

	/** Let go of the open PDF. */
	close(): void {
		this.cancel();
		const o = this.open;
		this.open = null;
		if (o) void o.task.destroy().catch(() => undefined);
	}
}
