/**
 * The file itself in the preview: a PDF's page drawn by Obsidian's own PDF engine (pdf.js, loaded by Obsidian
 * when first asked, so nothing of it is in Jet), with the words marked where they are on the page; an image
 * file as the picture. Only for the selected row, only once the selection has rested; a newer selection
 * cancels the drawing. One PDF is kept open at a time. Its text in the preview stays as it is: the picture
 * comes above it, and a file that cannot be drawn (no password, a damaged file, a picture format the
 * window cannot show) simply has none.
 */

import { markedRanges } from "../excerpt/excerpt";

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
	/** Frees what pdf.js keeps of the page after drawing it; a page still drawing lets go once done. */
	cleanup(): boolean;
};
export type TextItem = { str: string; transform: number[]; width: number; height: number; dir?: string };

/** A PDF larger than this is not drawn (the text preview stays): its bytes are read whole by the engine. */
export const PICTURE_MAX_BYTES = 64 * 1024 * 1024;
/**
 * The open PDF is let go of this long after the preview moves off it: typing that brings the same file back
 * finds it open, and pdf.js's worker, the file's bytes and its fonts (tens of MB for a large file) are not
 * kept for files no longer shown.
 */
const DOC_LEFT_MS = 3000;
/**
 * While the preview shows it, the open PDF is let go of after this long without a drawing: reading a page
 * and then typing on to another of its pages finds it open, and a preview left on a PDF does not keep it.
 */
const DOC_SHOWN_MS = 60_000;
/** Pixels drawn per CSS pixel, at most (a sharp page on a Retina screen, no more). */
const MAX_DPR = 2;
/**
 * Pixels of a drawn page, at most (16 MB of canvas). A page as wide as the preview (about 370 CSS pixels in
 * Jet's window) is 0.8 million on a Retina screen; a tall page (a receipt, a scroll) or a preview made wider
 * by a theme is drawn a little less sharp past this, rather than in tens of MB more.
 */
export const MAX_CANVAS_PIXELS = 4_000_000;
/** The longest side a canvas can have in Chromium, in pixels (a page as thin as a ribbon would pass it). */
const MAX_CANVAS_SIDE = 32_767;

/**
 * The scale a page `width` × `height` points is drawn at: `css` pixels wide at `dpr`, within the pixel cap
 * and the longest side.
 */
const drawScale = (width: number, height: number, css: number, dpr: number): number =>
	Math.min(
		(css / width) * dpr,
		Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
		MAX_CANVAS_SIDE / Math.max(width, height),
	);

/** A word's place on the drawn page, in CSS pixels from its top left corner. */
export type MarkBox = { x: number; y: number; w: number; h: number };

/**
 * A text run placed on the page: its left end, baseline and height, its width as drawn (`w`) and as measured,
 * and the direction its text is in.
 */
type Piece = { str: string; x: number; f: number; h: number; w: number; total: number; ratio: number; rtl: boolean };
/** A line of the page: its runs in reading order, and its direction. */
type Line = { rtl: boolean; pieces: Piece[] };

/**
 * A space between two runs of a line wider than this share of the text's size is a word space: the run before
 * ends a word (as the index reads the page) even with no space in either run. Right to left, where letters and
 * their marks come apart, the index takes a wider gap.
 */
const WORD_GAP = 0.12;
const WORD_GAP_RTL = 0.18;
/** Two runs whose baselines are closer than this share of the text's size are on one line. */
const SAME_LINE = 0.2;
/** A run that starts further back than this share of the size from where the last one ended starts a new line. */
const BACK = 0.5;
/** A run drawn again within this share of its width from where it was (bold made by drawing twice) is a copy. */
const COPY = 0.3;
/** Letters of scripts written right to left. */
const RTL_LETTER = /[\p{sc=Arabic}\p{sc=Hebrew}\p{sc=Syriac}\p{sc=Thaana}\p{sc=Nko}]/u;
const ANY_LETTER = /\p{L}/u;
/** Whether a run holds a letter of a right-to-left script (digits, Latin and punctuation do not). */
const rtlLetters = (s: string): boolean => RTL_LETTER.test(s.replace(/[^\p{L}]/gu, ""));

/** The space between two runs of a line, whichever is on the left; below zero when they overlap. */
const gapOf = (p: Piece, q: Piece): number => Math.max(q.x - (p.x + p.w), p.x - (q.x + q.w));

/**
 * The page's lines, from its text runs as pdf.js gives them. Many PDFs come in runs of a letter or a few (each
 * kerning step starts one), so a word is only whole in its line: runs side by side on one baseline joined in
 * reading order, with a space where a gap between them is one. A line's direction is that of its first run
 * with letters; a run without letters (a space, a quote mark, digits) goes with the line it is in. Upright
 * text only: a turned run is skipped.
 */
const pageLines = (
	items: readonly TextItem[],
	toPage: (t: readonly number[]) => number[],
	scale: number,
	measure: (s: string) => number,
): Line[] => {
	const lines: Line[] = [];
	let line: Piece[] = [];
	// The line's direction (null while it has no letters), and where its last run ended.
	let dir: boolean | null = null;
	let end = 0;
	const close = (): void => {
		if (line.length) lines.push({ rtl: dir === true, pieces: line });
		line = [];
		dir = null;
	};
	for (const it of items) {
		if (!it.str || !it.width) continue;
		const [, b, c, d, e, f] = toPage(it.transform) as [number, number, number, number, number, number];
		if (Math.abs(b) > 1e-3 || Math.abs(c) > 1e-3) continue;
		const h = Math.hypot(c, d) || Math.abs(d) || it.height * scale;
		const total = measure(it.str) || 1;
		const w = it.width * scale;
		const p: Piece = { str: it.str, x: e, f, h, w, total, ratio: w / total, rtl: it.dir === "rtl" };
		const last = line.at(-1);
		const size = Math.max(h, last?.h ?? 0);
		const sameLine = !!last && Math.abs(last.f - f) <= SAME_LINE * size;
		// Bold drawn twice, run by run: the copy adds nothing.
		if (sameLine && last.str === p.str && Math.abs(last.x - e) < COPY * w) continue;
		const own = ANY_LETTER.test(p.str) ? p.rtl : null;
		const goes = own ?? dir;
		// Left to right, a run goes on from about where the last one ended; right to left, its runs may come
		// in either order along the line (they are put in order below).
		const joins =
			sameLine && (own === null || dir === null || own === dir) && (goes === true || e >= end - BACK * size);
		if (!joins) close();
		line.push(p);
		dir ??= own;
		end = e + w;
	}
	close();
	for (const l of lines) {
		if (!l.rtl || l.pieces.length < 2) continue;
		// Right to left, in reading order: from the right end of the line, but digits and Latin within it read
		// from left to right (a stretch of runs with no right-to-left letter is turned back, its runs as such).
		const ps = l.pieces.sort((p, q) => q.x - p.x);
		for (let i = 0; i < ps.length;) {
			let j = i;
			while (j < ps.length && !rtlLetters((ps[j] as Piece).str)) j++;
			if (j - i > 1)
				ps.splice(
					i,
					j - i,
					...ps
						.slice(i, j)
						.reverse()
						.map((p) => ({ ...p, rtl: false })),
				);
			else if (j > i) (ps[i] as Piece).rtl = false;
			i = Math.max(j, i + 1);
		}
		// Left to right, the runs are kept in the order they came, which is the line's (a mark drawn back over
		// its letter stays after it).
	}
	return lines;
};

/** Where the boundary before letter `i` of a run is on the page, in reading order. */
const edge = (p: Piece, i: number, measure: (s: string) => number): number => {
	const before = measure(p.str.slice(0, i)) * p.ratio;
	return p.rtl ? p.x + p.total * p.ratio - before : p.x + before;
};

/**
 * Where the words are on the page: the words the list marks for the same search (the same terms, whole words,
 * a longer word only for the word being typed: `markedRanges`), found in the page's lines. Each gives a box over
 * its letters, across the runs it is in, its ends found by each run's letters measured in proportion. `measure`
 * gives a string's width in any font (the proportions are what count).
 */
export const markBoxes = (
	items: readonly TextItem[],
	terms: readonly string[],
	toPage: (t: readonly number[]) => number[],
	scale: number,
	measure: (s: string) => number,
	typing?: string,
): MarkBox[] => {
	if (!terms.length) return [];
	// The page's text, a line to a line of it, with a space where a gap between two runs is one, and where each
	// run starts in it.
	const lines = pageLines(items, toPage, scale, measure);
	let text = "";
	const starts: number[][] = [];
	for (const { rtl, pieces } of lines) {
		if (text) text += "\n";
		const at: number[] = [];
		for (const [k, p] of pieces.entries()) {
			const prev = pieces[k - 1];
			if (prev && gapOf(prev, p) > (rtl ? WORD_GAP_RTL : WORD_GAP) * Math.max(p.h, prev.h)) text += " ";
			at.push(text.length);
			text += p.str;
		}
		starts.push(at);
	}
	const out: MarkBox[] = [];
	// The marks come in order, so the line and the run of each are found going forward.
	let n = 0;
	let k = 0;
	for (const [a, z] of markedRanges(text, terms, { whole: true, ...(typing ? { typing } : {}) })) {
		if (z <= a) continue;
		while (n + 1 < lines.length && (starts[n + 1]?.[0] ?? Infinity) <= a) {
			n++;
			k = 0;
		}
		const line = (lines[n] as Line).pieces;
		const at = starts[n] as number[];
		// The run that holds letter `i` of the text, from run `j` on.
		const runOf = (i: number, j: number): number => {
			while (j + 1 < at.length && (at[j + 1] as number) <= i) j++;
			return j;
		};
		// The mark's first letter and its last: in one run, or in two with the runs between them.
		const ka = (k = runOf(a, k));
		const kz = runOf(z - 1, ka);
		const pa = line[ka] as Piece;
		const pz = line[kz] as Piece;
		const one = edge(pa, a - (at[ka] as number), measure);
		const two = edge(pz, z - (at[kz] as number), measure);
		let h = 0;
		for (let j = ka; j <= kz; j++) h = Math.max(h, (line[j] as Piece).h);
		out.push({ x: Math.min(one, two), y: pa.f - h, w: Math.abs(two - one), h: h * 1.15 });
	}
	return out;
};

/**
 * Frees the pictures under `el` the preview lets go of. A canvas holds its pixels on the GPU, and an image
 * its file and decoded picture, until the garbage collector finds the element, and the window collects
 * seldom: 240 file searches kept 740 MB of canvases.
 */
export const freePictures = (el: HTMLElement): void => {
	for (const c of Array.from(el.querySelectorAll("canvas"))) {
		c.width = 0;
		c.height = 0;
	}
	// Without a source an image lets go of its picture (an empty source would report an error instead).
	for (const img of Array.from(el.querySelectorAll("img"))) img.removeAttribute("src");
};

/** The page drawn last, kept while the preview shows it, to be shown again without drawing it. */
type Drawn = {
	key: string;
	n: number;
	/** The box width (CSS pixels) and the pixel ratio it was drawn for. */
	css: number;
	dpr: number;
	canvas: HTMLCanvasElement;
	aspect: string;
	/** For marking words on it: its text runs, where they go on the canvas, and canvas pixels per CSS pixel. */
	items: TextItem[];
	toPage: (t: readonly number[]) => number[];
	scale: number;
	px: number;
};

export class FilePicture {
	private open: { key: string; doc: Promise<PdfDocument>; task: { destroy(): Promise<void> } } | null = null;
	private render: { cancel(): void } | null = null;
	private drawn: Drawn | null = null;
	private ctx: CanvasRenderingContext2D | null = null;
	/** The countdown to letting go of the open PDF, and when it ends. */
	private idle: { timer: number; at: number } | null = null;
	/** The drawings asked for so far: only the latest one starts the countdown when it ends. */
	private drawings = 0;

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
	 * preview still wants it; when it stops, the drawing is cancelled. The page drawn last, at the same size,
	 * is shown again as it was drawn, only its marks new. Resolves false when nothing was drawn.
	 */
	async pdf(
		o: { url: string; key: string; size: number; n: number; terms: readonly string[]; typing?: string },
		box: HTMLElement,
		alive: () => boolean,
	): Promise<boolean> {
		if (o.size > PICTURE_MAX_BYTES) return false;
		this.cancel();
		this.stopIdle();
		const drawing = ++this.drawings;
		let page: PdfPage | null = null;
		// The canvas being drawn: freed at the end unless it is in the preview by then.
		let canvas: HTMLCanvasElement | null = null;
		try {
			const css = Math.max(1, box.clientWidth);
			const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
			const last = this.drawn;
			// Its canvas still holding the page (nothing freed it under the preview it was taken from).
			if (
				last?.key === o.key &&
				last.n === o.n &&
				last.css === css &&
				last.dpr === dpr &&
				last.canvas.width > 0
			) {
				this.place(last, box, o.terms, o.typing);
				return true;
			}
			// Drawn anew: the page kept (another size) goes now, not only once the new drawing is done.
			this.forget();
			const lib = await this.load();
			if (!alive()) return false;
			if (this.open?.key !== o.key) {
				this.closeDocument();
				const task = lib.getDocument({ url: o.url, isEvalSupported: false, disableAutoFetch: true });
				this.open = { key: o.key, doc: task.promise, task };
			}
			const doc = await this.open.doc;
			if (!alive() || o.n < 1 || o.n > doc.numPages) return false;
			page = await doc.getPage(o.n);
			if (!alive()) return false;
			const base = page.getViewport({ scale: 1 });
			const aspect = `${base.width} / ${base.height}`;
			box.style.aspectRatio = aspect;
			const vp = page.getViewport({ scale: drawScale(base.width, base.height, css, dpr) });
			canvas = createEl("canvas", { cls: "fx-pv-canvas" });
			canvas.width = Math.round(vp.width);
			canvas.height = Math.round(vp.height);
			const g = canvas.getContext("2d");
			if (!g) return false;
			const r = page.render({ canvasContext: g, viewport: vp });
			this.render = r;
			try {
				await r.promise;
			} finally {
				// A newer drawing may have started meanwhile: its task stays the one to cancel.
				if (this.render === r) this.render = null;
			}
			if (!alive()) return false;
			const items = (await page.getTextContent()).items.filter((i): i is TextItem => "str" in i);
			if (!alive()) return false;
			this.drawn = {
				key: o.key,
				n: o.n,
				css,
				dpr,
				canvas,
				aspect,
				items,
				toPage: (t) => lib.Util.transform(vp.transform, t),
				scale: vp.scale,
				// The pixel ratio, less on a page drawn within the pixel cap.
				px: vp.width / css,
			};
			canvas = null;
			this.place(this.drawn, box, o.terms, o.typing);
			return true;
		} catch {
			// No password, a damaged file, a cancelled drawing: the text preview stays alone.
			return false;
		} finally {
			if (canvas) canvas.width = canvas.height = 0;
			// pdf.js keeps a drawn page's decoded pictures (often on the GPU) and its drawing commands for drawing
			// it again, until asked to let go: the page is on the canvas now, so they go. The fonts and the
			// pictures shared by pages belong to the whole PDF and go when it is closed.
			page?.cleanup();
			// The countdown starts again while the preview still shows the drawing. Had the preview moved on, it
			// set the countdown itself; had Jet closed, nothing is open any more.
			if (this.open && drawing === this.drawings && alive()) this.closeAfter(DOC_SHOWN_MS);
		}
	}

	/**
	 * Put a drawn page in `box` with its marks for `terms` (and `typing`, the word still being typed): drawn off
	 * the page, then swapped in whole.
	 */
	private place(d: Drawn, box: HTMLElement, terms: readonly string[], typing?: string): void {
		const layer = createDiv({ cls: "fx-pv-marks" });
		for (const m of markBoxes(d.items, terms, d.toPage, d.scale, this.measure, typing))
			layer.createDiv({
				cls: "fx-pv-mark",
				attr: {
					style: `left:${(m.x / d.px).toFixed(1)}px;top:${(m.y / d.px).toFixed(1)}px;width:${(m.w / d.px).toFixed(1)}px;height:${(m.h / d.px).toFixed(1)}px`,
				},
			});
		box.style.aspectRatio = d.aspect;
		box.empty();
		box.append(d.canvas, layer);
		box.addClass("is-drawn");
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

	/**
	 * The preview moves on to page `n` of the PDF of `key`, or to something else (null). The page drawn last
	 * is taken out of the preview it leaves when it is that page, to be shown again, and freed when it is not.
	 * The open PDF stays while the preview shows that file, and goes soon when it does not. Called before
	 * the preview frees what it leaves, so that the page taken out is not freed with it.
	 */
	keep(page: { key: string; n: number } | null): void {
		const d = this.drawn;
		if (d && d.key === page?.key && d.n === page.n) d.canvas.remove();
		else this.forget();
		if (!this.open) return;
		if (this.open.key === page?.key) this.closeAfter(DOC_SHOWN_MS);
		else this.closeAfter(DOC_LEFT_MS, true);
	}

	/** Let go of the open PDF and of the page drawn last. */
	close(): void {
		this.forget();
		this.closeDocument();
	}

	/** Free the page drawn last. */
	private forget(): void {
		const d = this.drawn;
		this.drawn = null;
		if (d) d.canvas.width = d.canvas.height = 0;
	}

	private closeDocument(): void {
		this.cancel();
		this.stopIdle();
		const o = this.open;
		this.open = null;
		if (o) void o.task.destroy().catch(() => undefined);
	}

	/** Let go of the open PDF in `ms`; `sooner`: or when the countdown already running ends, if earlier. */
	private closeAfter(ms: number, sooner = false): void {
		const at = Date.now() + ms;
		if (sooner && this.idle && this.idle.at <= at) return;
		this.stopIdle();
		const timer = window.setTimeout(() => {
			this.idle = null;
			this.closeDocument();
		}, ms);
		this.idle = { timer, at };
	}

	private stopIdle(): void {
		if (this.idle) window.clearTimeout(this.idle.timer);
		this.idle = null;
	}
}
