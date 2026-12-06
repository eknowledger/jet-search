import { CJK, langInfo, type LangPlan, type RecModel, type Script } from "./langs";
import { inSet, type PackSet } from "./packs";

/**
 * Which engine reads what. Scanned PDF pages go to Tesseract, except when the vault's main script is
 * Chinese, Japanese or Korean: those go to PP-OCR. Image files (photos, screenshots) go first to the
 * checker ("is there text in this picture?") and, when it says yes, to PP-OCR. Tesseract never reads
 * photos: it prints junk on most pictures without text and reads rotated phone photos of pages at 2%.
 */

export type OcrSource = "pdf-page" | "image";

export type TessRoute = {
	lane: "tesseract";
	/** Language files to try, best first; the next one runs only when the first reads poorly. */
	langs: string[];
};

export type PpRoute = {
	lane: "ppocr";
	/** The checker runs first (images only). */
	gate: boolean;
	/** The detector: v6-small with the v6 recogniser, else the v5-mobile one. */
	det: "v6" | "v5";
	/** Recognisers run on every line; the most confident reading of a line wins. */
	rec: RecModel[];
	/** Longest side of the detector's input, in pixels. */
	limit: number;
};

export type Route = (TessRoute | PpRoute) & {
	/** Tried when the first lane reads poorly (mean confidence under `FALLBACK_BELOW`). */
	fallback?: TessRoute | PpRoute;
	/**
	 * Also read with Tesseract when the picture is a page (PP-OCR found at least `minLines` lines): both
	 * texts are kept. For scripts Tesseract reads better on pages (Arabic, Greek, Tamil, Hindi...).
	 */
	also?: TessRoute & {
		minLines: number;
		/** Each language's script, in the order of `langs`: a language runs only when PP-OCR read its script. */
		scripts: Script[];
	};
};

export type NoRoute = { lane: "skip"; reason: "no-model" };

/** A reading under this mean confidence (0 to 1) tries the fallback lane, when there is one. */
export const FALLBACK_BELOW = 0.6;

/** Detector input: photos at 1280 px, pages at 1920 px (fixed per kind, as measured). */
export const PHOTO_LIMIT = 1280;
export const PAGE_LIMIT = 1920;
/**
 * A picture with this many lines is a page (a scan or a photo of a page): 98% of printed scans and 80% of
 * noisy ones in the test set, 11% of street and shop photos.
 */
export const PAGE_LINES = 12;
/** The checker reads a small copy: the v6-tiny detector at 640 px. */
export const GATE_LIMIT = 640;

const pp = (rec: RecModel[], gate: boolean, limit: number): PpRoute => ({
	lane: "ppocr",
	gate,
	det: rec.includes("v6") ? "v6" : "v5",
	rec,
	limit,
});

export const route = (source: OcrSource, plan: LangPlan): Route | NoRoute => {
	const main = plan.scripts[0]!;
	if (source === "pdf-page") {
		const cjk = plan.rec.filter((r) => r === "v6" || r === "korean");
		if (CJK.has(main) && cjk.length) {
			const r: Route = pp(cjk, false, PAGE_LIMIT);
			const others = plan.scripts.some((s) => !CJK.has(s));
			if (others) r.fallback = { lane: "tesseract", langs: plan.tess };
			return r;
		}
		const r: Route = { lane: "tesseract", langs: plan.tess };
		if (plan.scripts.some((s) => CJK.has(s)) && cjk.length) r.fallback = pp(cjk, false, PAGE_LIMIT);
		return r;
	}
	if (!plan.rec.length) return { lane: "skip", reason: "no-model" };
	const r: Route = pp(plan.rec, true, PHOTO_LIMIT);
	// A page in a script other than Latin, Chinese, Japanese or Korean: Tesseract too (printed Arabic scans
	// 59.6 with PP-OCR alone, 76.7 with both; Greek 38.4 to 91.4).
	const other: string[] = [];
	const scripts: Script[] = [];
	for (const l of plan.langs) {
		const i = langInfo(l);
		if (i?.tess && i.script !== "latin" && !CJK.has(i.script) && !other.includes(i.tess)) {
			other.push(i.tess);
			scripts.push(i.script);
		}
	}
	if (other.length) r.also = { lane: "tesseract", langs: other, minLines: PAGE_LINES, scripts };
	return r;
};

/** The packs a lane needs, its PP-OCR packs from `set`. */
export const lanePacks = (r: TessRoute | PpRoute, set: PackSet): string[] => {
	if (r.lane === "tesseract") return ["scan", ...r.langs.filter((l) => l !== "eng").map((l) => `scan-${l}`)];
	const out = ["photo"];
	if (r.gate) out.push("checker");
	if (r.det === "v5") out.push("photo-det5");
	for (const m of r.rec) if (m !== "v6") out.push(`photo-${m}`);
	return out.map((p) => inSet(p, set));
};

/** The packs needed for a route, the fallback lane included, its PP-OCR packs from `set`. */
export const routePacks = (r: Route | NoRoute, set: PackSet): string[] => {
	if (r.lane === "skip") return [];
	const out = new Set(lanePacks(r, set));
	if (r.fallback) for (const p of lanePacks(r.fallback, set)) out.add(p);
	if (r.also) for (const p of lanePacks(r.also, set)) out.add(p);
	return [...out];
};

/**
 * The packs the OCR worker opens for a vault: what its pages and pictures are read with, and the scan pack
 * (its JPEG 2000 decoder serves every scanned page). Packs installed for other languages stay on disk.
 */
export const packsFor = (plan: LangPlan, set: PackSet): string[] => [
	...new Set(["scan", ...routePacks(route("pdf-page", plan), set), ...routePacks(route("image", plan), set)]),
];

/** A short, stable name of a route's engines and models: part of the cache key. */
export const routeKey = (r: TessRoute | PpRoute): string =>
	r.lane === "tesseract" ? `t:${r.langs.join("+")}` : `p:${r.det}:${r.rec.join("+")}:${r.limit}${r.gate ? ":g" : ""}`;
