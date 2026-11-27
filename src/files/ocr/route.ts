import { CJK, type LangPlan, type RecModel } from "./langs";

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
};

export type NoRoute = { lane: "skip"; reason: "no-model" };

/** A reading under this mean confidence (0 to 1) tries the fallback lane, when there is one. */
export const FALLBACK_BELOW = 0.6;

/** Detector input: photos at 1280 px, pages at 1920 px (fixed per kind, as measured). */
export const PHOTO_LIMIT = 1280;
export const PAGE_LIMIT = 1920;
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
	return pp(plan.rec, true, PHOTO_LIMIT);
};

/** The packs a lane needs. */
export const lanePacks = (r: TessRoute | PpRoute): string[] => {
	if (r.lane === "tesseract") return ["scan", ...r.langs.filter((l) => l !== "eng").map((l) => `scan-${l}`)];
	const out = ["photo"];
	if (r.gate) out.push("checker");
	if (r.det === "v5") out.push("photo-det5");
	for (const m of r.rec) if (m !== "v6") out.push(`photo-${m}`);
	return out;
};

/** The packs needed for a route, the fallback lane included. */
export const routePacks = (r: Route | NoRoute): string[] => {
	if (r.lane === "skip") return [];
	const out = new Set(lanePacks(r));
	if (r.fallback) for (const p of lanePacks(r.fallback)) out.add(p);
	return [...out];
};

/** A short, stable name of a route's engines and models: part of the cache key. */
export const routeKey = (r: TessRoute | PpRoute): string =>
	r.lane === "tesseract" ? `t:${r.langs.join("+")}` : `p:${r.det}:${r.rec.join("+")}:${r.limit}${r.gate ? ":g" : ""}`;
