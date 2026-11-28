import { cacheKey, type OcrCache } from "./cache";
import { sha256 } from "./packs";
import { OcrTimeout } from "./ppocr";
import type { OcrImage, OcrJob, OcrOutcome } from "./protocol";
import { FALLBACK_BELOW, type PpRoute, type Route, routeKey, type TessRoute } from "./route";

/**
 * What the OCR worker does with one picture, apart from the engines themselves (which `lanes` provide):
 * look it up by content, decode it within the caps, run the checker and the lane, try the fallback lane
 * when the first reads poorly, keep the result. Pure enough to test with stand-in engines.
 */

/** A decoded picture. RGB and RGBA are made on demand (a page for Tesseract needs only RGBA). */
export type Decoded = {
	width: number;
	height: number;
	rgb(): Uint8Array;
	rgba(): { data: Uint8ClampedArray; width: number; height: number };
	/** The picture at w x h, RGB, with the browser's scaler. */
	scaled(w: number, h: number): Promise<Uint8Array>;
	close(): void;
};

export type LaneResult = { text: string; conf: number; engine: string };

const lineCount = (text: string): number => text.split("\n").filter((l) => l.trim()).length;

export type Lanes = {
	tesseract(img: Decoded, r: TessRoute, deadline: number): Promise<LaneResult>;
	/** Whether the checker finds text in the picture. */
	gate(img: Decoded, deadline: number): Promise<boolean>;
	ppocr(img: Decoded, r: PpRoute, deadline: number): Promise<LaneResult>;
	/** Packs the lanes have (all checked). */
	has(pack: string): boolean;
};

/** Caps on one picture: encoded size, and pixels (bigger pictures are scaled down when decoded). */
export const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
export const MAX_PIXELS = 25_000_000;

/** A picture as the worker decodes it (a PDF page asked for by number is first turned into its image). */
export type PictureImage = Exclude<OcrImage, { type: "pdf" }>;

export type Decode = (img: PictureImage, maxPixels: number) => Promise<Decoded>;

/** A PDF page asked for by its file and number, as the page image to read (within the deadline). */
export type PdfPageImage = (img: Extract<OcrImage, { type: "pdf" }>, deadline: number) => Promise<PictureImage>;

/** The picture's content hash: its bytes, and for raw pixels and page images what is needed to read them alike. */
const pixelsKey = async (img: PictureImage): Promise<string> => {
	if (img.type === "encoded") return sha256(img.bytes);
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
			img = await this.decode(image, MAX_PIXELS);
		} catch (e) {
			return { ok: false, reason: "bad-image", message: e instanceof Error ? e.message : String(e), ms: ms() };
		}
		try {
			const out = await this.read(img, r, deadline);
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
			if (e instanceof OcrTimeout || this.now() > deadline)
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

	private async lane(img: Decoded, r: TessRoute | PpRoute, deadline: number): Promise<LaneResult> {
		return r.lane === "tesseract" ? this.lanes.tesseract(img, r, deadline) : this.lanes.ppocr(img, r, deadline);
	}

	private async read(img: Decoded, r: Route, deadline: number): Promise<LaneResult & { noText: boolean }> {
		if (r.lane === "ppocr" && r.gate && this.lanes.has("checker") && !(await this.lanes.gate(img, deadline)))
			return { text: "", conf: 0, engine: "checker", noText: true };
		if (this.now() > deadline) throw new OcrTimeout();
		const first = await this.lane(img, r, deadline);
		if (r.also && lineCount(first.text) >= r.also.minLines && this.now() < deadline) {
			// A page: Tesseract reads it too, and both texts are kept (its reading first: on pages it is the better one).
			try {
				const t = await this.lane(img, r.also, deadline);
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
		if (!r.fallback || first.conf >= FALLBACK_BELOW || this.now() > deadline) return { ...first, noText: false };
		try {
			const second = await this.lane(img, r.fallback, deadline);
			return { ...(second.conf > first.conf ? second : first), noText: false };
		} catch (e) {
			if (e instanceof OcrTimeout) return { ...first, noText: false };
			throw e;
		}
	}
}
