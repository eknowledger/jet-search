import { cacheKey, type OcrCache } from "./cache";
import { sha256 } from "../../sha256";
import { OcrTimeout } from "./ppocr";
import type { OcrImage, OcrJob, OcrOutcome } from "./protocol";
import type { Script } from "./langs";
import { FALLBACK_BELOW, type PpRoute, type Route, routeKey, type TessRoute } from "./route";

/**
 * What the OCR worker does with one picture, apart from the engines themselves (which `lanes` provide):
 * look it up by content, decode it within the caps, run the checker and the lane, try the fallback lane
 * when the first reads poorly and then the picture upside down, keep the result. Pure enough to test with stand-in engines.
 */

/**
 * A decoded picture. Its RGBA is made on demand, once: Tesseract and PP-OCR both read it (PP-OCR skips
 * the alpha), so no RGB copy is made.
 */
export type Decoded = {
	width: number;
	height: number;
	rgba(): { data: Uint8ClampedArray; width: number; height: number };
	/**
	 * The picture at w x h, RGBA; with `next`, the size likely asked next is made in the same pass (the
	 * checker's 640 px look, then its second look and the detector at 1280 px: one read of the picture). A
	 * size asked again is not made again. Readers must not change a copy, and read it before they ask for
	 * a size not made yet: the decoder makes every picture's copies in the same arrays.
	 */
	scaled(w: number, h: number, next?: { w: number; h: number }): Promise<Uint8Array | Uint8ClampedArray>;
	close(): void;
};

export type LaneResult = { text: string; conf: number; engine: string };

/**
 * A reading under this mean confidence is tried upside down too. Measured with Tesseract on 82 real scans
 * turned upside down: they all read under 0.47; upright, 34 of the 82 (noisy scans mostly) read under 0.5.
 */
export const TURN_BELOW = 0.5;
/** A turned reading is kept only when it is this much more confident (two readings of noise differ a little). */
const TURN_GAIN = 0.1;

/**
 * The picture turned: half a turn (a page scanned upside down, its file saying nothing of it), or a quarter
 * turn either way (a page photographed sideways). Each pixel is moved; `quarter` swaps width and height.
 */
export type Turn = "half" | "left" | "right";

/** Files whose turn is remembered, at most (the oldest is forgotten first). */
const TURN_FILES = 500;

/**
 * An axis-aligned turn or flip, as a canvas transform's [a b c d]: the picture's +x goes along (a, b) in the
 * turned one, its +y along (c, d), each a unit axis.
 */
export type Orientation = readonly [number, number, number, number];

const TURNS: Record<Turn, Orientation> = { half: [-1, 0, 0, -1], right: [0, 1, -1, 0], left: [0, -1, 1, 0] };

/** Whether `o` is a quarter turn, which swaps width and height. */
export const swapsSides = (o: Orientation): boolean => o[0] === 0;

/** A w x h RGBA picture's pixels moved by `o` into `out` (of as many bytes). */
export const orientPixels = <T extends Uint8Array | Uint8ClampedArray>(
	src: ArrayLike<number>,
	w: number,
	h: number,
	o: Orientation,
	out: T,
): T => {
	const [a, b, c, d] = o;
	const W = swapsSides(o) ? h : w;
	// The pixel at (x, y) goes to (a x + c y + ex, b x + d y + ey) in the turned picture.
	const ex = (a < 0 ? w - 1 : 0) + (c < 0 ? h - 1 : 0);
	const ey = (b < 0 ? w - 1 : 0) + (d < 0 ? h - 1 : 0);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const s = (y * w + x) * 4;
			const t = ((b * x + d * y + ey) * W + (a * x + c * y + ex)) * 4;
			out[t] = src[s]!;
			out[t + 1] = src[s + 1]!;
			out[t + 2] = src[s + 2]!;
			out[t + 3] = src[s + 3]!;
		}
	return out;
};

/**
 * A w x h RGBA picture flipped or turned half by `o` where it is, without a second array: each of these moves
 * is its own undoing, so pixels are swapped in pairs, four bytes at once (the bytes must start at a multiple
 * of 4, as every array the decoder makes does). Quarter turns change the size and need `orientPixels`.
 */
export const orientInPlace = (data: Uint8Array | Uint8ClampedArray, w: number, h: number, o: Orientation): void => {
	if (swapsSides(o)) throw new Error("a quarter turn cannot be made in place");
	if (data.byteOffset % 4) throw new Error("the pixels to turn do not start at a multiple of 4 bytes");
	const [a, , , d] = o;
	const px = new Uint32Array(data.buffer, data.byteOffset, w * h);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const s = y * w + x;
			const t = (d < 0 ? h - 1 - y : y) * w + (a < 0 ? w - 1 - x : x);
			if (t <= s) continue;
			const v = px[s]!;
			px[s] = px[t]!;
			px[t] = v;
		}
};

/**
 * The picture turned or flipped by `o`, each pixel moved (its RGBA once, when asked). A quarter turn swaps
 * width and height. The picture it turns is closed by its owner.
 */
export const orientedPicture = (img: Decoded, o: Orientation): Decoded => {
	const swap = swapsSides(o);
	let rgba: { data: Uint8ClampedArray; width: number; height: number } | null = null;
	return {
		width: swap ? img.height : img.width,
		height: swap ? img.width : img.height,
		rgba: () => {
			if (rgba) return rgba;
			const src = img.rgba();
			const data = orientPixels(src.data, src.width, src.height, o, new Uint8ClampedArray(src.data.length));
			rgba = { data, width: swap ? src.height : src.width, height: swap ? src.width : src.height };
			return rgba;
		},
		scaled: async (w, h, next) => {
			// The turned picture at w x h is the stored one at h x w when a quarter turn is undone.
			const storedW = swap ? h : w;
			const storedH = swap ? w : h;
			const src = await img.scaled(storedW, storedH, next && (swap ? { w: next.h, h: next.w } : next));
			return orientPixels(src, storedW, storedH, o, new Uint8ClampedArray(src.length));
		},
		close: () => {
			rgba = null;
		},
	};
};

export const turnedPicture = (img: Decoded, turn: Turn): Decoded => orientedPicture(img, TURNS[turn]);

const lineCount = (text: string): number => text.split("\n").filter((l) => l.trim()).length;

/** Letters of each script Tesseract may be asked to read on top of PP-OCR. */
const SCRIPT_LETTERS: Partial<Record<Script, RegExp>> = {
	arabic: /[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufefc]/gu,
	hebrew: /[\u0590-\u05ff]/gu,
	syriac: /[\u0700-\u074f]/gu,
	greek: /[\u0370-\u03ff\u1f00-\u1fff]/gu,
	cyrillic: /[\u0400-\u04ff]/gu,
	devanagari: /[\u0900-\u097f]/gu,
	bengali: /[\u0980-\u09ff]/gu,
	tamil: /[\u0b80-\u0bff]/gu,
	malayalam: /[\u0d00-\u0d7f]/gu,
	thai: /[\u0e00-\u0e7f]/gu,
};

/**
 * The languages worth a Tesseract reading of a page: those whose script makes at least a fifth of the letters
 * PP-OCR read. A Japanese page in a vault that also has Arabic is not read as Arabic (Tesseract prints junk in
 * a script that is not on the page).
 */
export const alsoLangs = (text: string, langs: readonly string[], scripts: readonly Script[]): string[] => {
	const letters = text.match(/\p{L}/gu)?.length ?? 0;
	if (!letters) return [];
	return langs.filter((_, i) => {
		const re = SCRIPT_LETTERS[scripts[i]!];
		return !!re && (text.match(re)?.length ?? 0) >= 0.2 * letters;
	});
};

export type Lanes = {
	tesseract(img: Decoded, r: TessRoute, deadline: number): Promise<LaneResult>;
	/** Whether the checker finds text in the picture. */
	gate(img: Decoded, deadline: number): Promise<boolean>;
	ppocr(img: Decoded, r: PpRoute, deadline: number): Promise<LaneResult>;
	/** Packs the lanes have (all checked). */
	has(pack: string): boolean;
	/** The time the lanes have rested so far, in ms: a picture's time limit does not count it. */
	rested(): number;
};

/** Caps on one picture: encoded size, and pixels (bigger pictures are scaled down when decoded). */
export const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
export const MAX_PIXELS = 25_000_000;

/** A picture as the worker decodes it (a PDF page asked for by number is first turned into its image). */
export type PictureImage = Exclude<OcrImage, { type: "pdf" }>;

/** Decodes a picture (a decoder that can stop early stops at `deadline`, a `performance.now()` time). */
export type Decode = (img: PictureImage, maxPixels: number, deadline: number) => Promise<Decoded>;

/** A PDF page asked for by its file and number, as the page image to read (within the deadline). */
export type PdfPageImage = (img: Extract<OcrImage, { type: "pdf" }>, deadline: number) => Promise<PictureImage>;

/** The picture's content hash: its bytes, and for raw pixels and page images what is needed to read them alike. */
const pixelsKey = async (img: PictureImage): Promise<string> => {
	if (img.type === "encoded") return sha256(img.bytes);
	if (img.type === "tiff") return `${await sha256(img.bytes)}:${img.page}`;
	const head =
		img.type === "pixels"
			? `${img.width}x${img.height}x${img.channels}:`
			: `${img.kind}:${img.width}x${img.height}x${img.channels ?? 0}x${img.bpc ?? 0}:${img.rotate}:${img.matrix.map((v) => Math.sign(Math.round(v))).join(",")}:`;
	const body = img.type === "pixels" ? img.data : img.bytes;
	const h = new TextEncoder().encode(head);
	const all = new Uint8Array(h.length + body.byteLength);
	all.set(h);
	all.set(new Uint8Array(body), h.length);
	return sha256(all);
};

const imageBytes = (img: PictureImage): number => (img.type === "pixels" ? img.data.byteLength : img.bytes.byteLength);

export class OcrCore {
	constructor(
		private readonly lanes: Lanes,
		private readonly decode: Decode,
		private readonly cache: OcrCache | null,
		private readonly now: () => number = () => performance.now(),
		private readonly pdfPage: PdfPageImage | null = null,
	) {}

	async run(job: OcrJob): Promise<OcrOutcome> {
		const t0 = this.now();
		const ms = (): number => this.now() - t0;
		const r = job.route;
		if (r.lane === "skip")
			return { ok: false, reason: "no-model", message: "no OCR model reads this script in images", ms: 0 };
		const deadline = t0 + job.timeMs;
		let image: PictureImage;
		if (job.image.type === "pdf") {
			if (!this.pdfPage) return { ok: false, reason: "bad-image", message: "PDF pages are not read here", ms: 0 };
			try {
				image = await this.pdfPage(job.image, deadline);
			} catch (e) {
				return {
					ok: false,
					reason: "bad-image",
					message: e instanceof Error ? e.message : String(e),
					ms: ms(),
				};
			}
		} else image = job.image;
		if (imageBytes(image) > MAX_IMAGE_BYTES)
			return { ok: false, reason: "too-large", message: "the picture is larger than the OCR limit", ms: ms() };
		const key = this.cache
			? cacheKey(
					await pixelsKey(image),
					routeKey(r) +
						(r.fallback ? `>${routeKey(r.fallback)}` : "") +
						(r.also ? `&${routeKey(r.also)}@${r.also.minLines}` : ""),
				)
			: "";
		if (this.cache) {
			const hit = await this.cache.get(key).catch(() => undefined);
			if (hit)
				return {
					ok: true,
					text: hit.text,
					conf: hit.conf,
					engine: hit.engine,
					noText: !!hit.noText,
					cached: true,
					ms: ms(),
				};
		}
		let img: Decoded;
		try {
			img = await this.decode(image, MAX_PIXELS, deadline);
		} catch (e) {
			return { ok: false, reason: "bad-image", message: e instanceof Error ? e.message : String(e), ms: ms() };
		}
		// The lanes' rests (after a GPU session opens and after its first run) do not count against the limit.
		const rested = this.lanes.rested();
		const due = (): number => deadline + this.lanes.rested() - rested;
		try {
			// Turns are learnt per file: a PDF's pages, a TIFF's pages share their way up.
			const file =
				job.image.type === "pdf"
					? job.image.url
					: job.image.type === "tiff"
						? `tiff:${await sha256(job.image.bytes)}`
						: "";
			const out = await this.read(img, r, due, file);
			if (this.cache)
				await this.cache
					.put(key, {
						text: out.text,
						conf: out.conf,
						engine: out.engine,
						noText: out.noText || undefined,
						at: Date.now(),
					})
					.catch(() => undefined);
			return { ok: true, ...out, cached: false, ms: ms() };
		} catch (e) {
			if (e instanceof OcrTimeout || this.now() > due())
				return {
					ok: false,
					reason: "timeout",
					message: "the picture took longer than its time limit",
					ms: ms(),
				};
			return { ok: false, reason: "engine", message: e instanceof Error ? e.message : String(e), ms: ms() };
		} finally {
			img.close();
		}
	}

	private async lane(img: Decoded, r: TessRoute | PpRoute, due: () => number): Promise<LaneResult> {
		return r.lane === "tesseract" ? this.lanes.tesseract(img, r, due()) : this.lanes.ppocr(img, r, due());
	}

	/** Per file: the turn that read its pages better, and how many poor pages no turn helped. */
	private readonly turns = new Map<string, { turn: Turn | null; wins: number; misses: number }>();

	private async read(
		img: Decoded,
		r: Route,
		due: () => number,
		file = "",
	): Promise<LaneResult & { noText: boolean }> {
		// Scanned pages only (Tesseract): a photo knows its way up (EXIF), and PP-OCR turns sideways lines itself.
		if (r.lane !== "tesseract") return this.readAs(img, r, due);
		const known = file ? this.turns.get(file) : undefined;
		const learn = (turn: Turn | null): void => {
			if (!file) return;
			const k = this.turns.get(file) ?? { turn: null, wins: 0, misses: 0 };
			if (turn) {
				k.wins = k.turn === turn ? k.wins + 1 : 1;
				k.turn = turn;
			} else k.misses++;
			if (this.turns.size > TURN_FILES) this.turns.delete(this.turns.keys().next().value as string);
			this.turns.set(file, k);
		};
		// A file whose pages read better turned, twice: its next page is read turned first.
		if (known?.turn && known.wins >= 2) {
			const first = await this.lane(turnedPicture(img, known.turn), r, due);
			if (first.conf >= TURN_BELOW) return { ...first, noText: false };
			const plain = await this.readAs(img, r, due);
			return plain.conf >= first.conf ? plain : { ...first, noText: false };
		}
		const best = await this.readAs(img, r, due);
		if (best.noText || best.conf >= TURN_BELOW || this.now() > due()) return best;
		// A file where turning helped none of two poor pages: its pages are read the way they are.
		if (known && !known.turn && known.misses >= 2) return best;
		// Read poorly: perhaps the page is upside down, or (a wide picture of a page) sideways. Read again
		// turned, with the first lane; the clearly more confident reading wins.
		const turns: Turn[] = img.width > img.height * 1.1 ? ["half", "left", "right"] : ["half"];
		if (known?.turn) turns.sort((a, b) => (a === known.turn ? -1 : b === known.turn ? 1 : 0));
		let out = best;
		let won: Turn | null = null;
		for (const t of turns) {
			if (this.now() > due()) break;
			try {
				const r2 = await this.lane(turnedPicture(img, t), r, due);
				if (r2.conf >= out.conf + TURN_GAIN) {
					out = { ...r2, noText: false };
					won = t;
				}
			} catch (e) {
				if (e instanceof OcrTimeout) break;
				throw e;
			}
			if (out.conf >= TURN_BELOW) break;
		}
		learn(won);
		return out;
	}

	private async readAs(img: Decoded, r: Route, due: () => number): Promise<LaneResult & { noText: boolean }> {
		if (r.lane === "ppocr" && r.gate && this.lanes.has("checker") && !(await this.lanes.gate(img, due())))
			return { text: "", conf: 0, engine: "checker", noText: true };
		if (this.now() > due()) throw new OcrTimeout();
		const first = await this.lane(img, r, due);
		const also =
			r.also && lineCount(first.text) >= r.also.minLines
				? alsoLangs(first.text, r.also.langs, r.also.scripts)
				: [];
		if (r.also && also.length && this.now() < due()) {
			// A page in a script Tesseract reads better: it reads it too, and both texts are kept (its reading first).
			try {
				const t = await this.lane(img, { lane: "tesseract", langs: also }, due);
				if (t.text.trim())
					return {
						text: `${t.text}\n\n${first.text}`,
						conf: Math.max(t.conf, first.conf),
						engine: `${t.engine}+${first.engine}`,
						noText: false,
					};
			} catch (e) {
				if (!(e instanceof OcrTimeout)) throw e;
			}
			return { ...first, noText: false };
		}
		if (!r.fallback || first.conf >= FALLBACK_BELOW || this.now() > due()) return { ...first, noText: false };
		try {
			const second = await this.lane(img, r.fallback, due);
			return { ...(second.conf > first.conf ? second : first), noText: false };
		} catch (e) {
			if (e instanceof OcrTimeout) return { ...first, noText: false };
			throw e;
		}
	}
}
