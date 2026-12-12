import type { LangPlan } from "./langs";
import { downloadBytes, type PackSet } from "./packs";
import { route, routePacks } from "./route";

/**
 * The estimate before OCR starts (the confirm: "Found N scanned pages and M images. Download X MB?") and
 * the time left while it runs. Speeds measured on an Apple Silicon Mac (M3 Pro), one engine thread:
 * Tesseract 0.26 s per page (median) to 0.64 s (dense scans); PP-OCR v6-small 0.46 s per image with
 * WebGPU and 3.8 s on the CPU (Obsidian is not cross-origin isolated, so the CPU runtime has one thread);
 * the checker about 0.1 s. Other machines are not measured, hence a range.
 */

export const SPEED = {
	/** Seconds per scanned page, Tesseract: median and dense. */
	tess: [0.26, 0.64],
	/** Seconds per image, PP-OCR, with WebGPU and without. */
	ppGpu: 0.46,
	ppCpu: 3.8,
	/** The checker, per image (the v6-tiny detector at 640 px; on the CPU at most 0.1 s). */
	gate: 0.1,
} as const;

/** The range around a PP-OCR central time: lines per image vary more than pages per scan. */
const PP_RANGE = [0.8, 1.6] as const;

export type OcrCounts = {
	/** Scanned PDF pages (pages the PDF reader marked for OCR). */
	pages: number;
	/** Image files. */
	images: number;
};

export type OcrEstimate = OcrCounts & {
	/** Packs to download (not yet installed), needs first. */
	packs: string[];
	downloadBytes: number;
	/** Seconds, low and high. */
	seconds: [number, number];
	/** Whether the time assumes WebGPU (null: not known yet, the range covers both). */
	webgpu: boolean | null;
};

/** Seconds for one picture of a lane, low and high. */
const perItem = (lane: "tesseract" | "ppocr", gate: boolean, webgpu: boolean | null): [number, number] => {
	if (lane === "tesseract") return [SPEED.tess[0], SPEED.tess[1]];
	const g = gate ? SPEED.gate : 0;
	const lo = (webgpu === false ? SPEED.ppCpu : SPEED.ppGpu) * PP_RANGE[0] + g;
	const hi = (webgpu === true ? SPEED.ppGpu : SPEED.ppCpu) * PP_RANGE[1] + g;
	return [lo, hi];
};

export const estimateOcr = (
	counts: OcrCounts,
	plan: LangPlan,
	opts: {
		installed?: ReadonlySet<string>;
		webgpu?: boolean | null;
		/** The set of PP-OCR packs to download (pack-set.ts `offerSet`); full precision by default. */
		set?: PackSet;
		workers?: number;
	} = {},
): OcrEstimate => {
	const webgpu = opts.webgpu ?? null;
	const set = opts.set ?? "f32";
	const workers = Math.max(1, opts.workers ?? 1);
	const want = new Set<string>();
	let lo = 0;
	let hi = 0;
	const add = (source: "pdf-page" | "image", n: number): void => {
		if (!n) return;
		const r = route(source, plan);
		if (r.lane === "skip") return;
		for (const p of routePacks(r, set)) want.add(p);
		const [a, b] = perItem(r.lane, r.lane === "ppocr" && r.gate, webgpu);
		// Tesseract runs one engine per worker; PP-OCR does not gain from more workers (one GPU, one CPU thread each)
		const k = r.lane === "tesseract" ? workers : 1;
		lo += (a * n) / k;
		hi += (b * n) / k;
	};
	add("pdf-page", counts.pages);
	add("image", counts.images);
	const installed = opts.installed ?? new Set<string>();
	const packs = [...want].filter((p) => !installed.has(p));
	return {
		...counts,
		packs,
		downloadBytes: downloadBytes(packs, installed),
		seconds: [lo, hi],
		webgpu,
	};
};

/**
 * Time left while OCR runs: the work left at the measured median per picture once a few are done (else at
 * the table's speeds), as a range that narrows as the work goes (x0.6 to x1.6 at the start, x0.8 to x1.25
 * near the end).
 */
export const timeLeft = (
	left: { pages: number; images: number },
	measured: { pageMs: number[]; imageMs: number[] },
	plan: LangPlan,
	webgpu: boolean | null,
	doneShare: number,
): [number, number] => {
	const med = (xs: number[]): number | null => {
		if (xs.length < 5) return null;
		const s = xs.slice().sort((a, b) => a - b);
		return s[s.length >> 1]! / 1000;
	};
	const table = estimateOcr(left, plan, { webgpu });
	const mp = med(measured.pageMs);
	const mi = med(measured.imageMs);
	if (mp === null && mi === null) return table.seconds;
	const tablePage = (SPEED.tess[0] + SPEED.tess[1]) / 2;
	const tableImage = (webgpu === false ? SPEED.ppCpu : SPEED.ppGpu) + SPEED.gate;
	const central = left.pages * (mp ?? tablePage) + left.images * (mi ?? tableImage);
	const f = Math.min(1, Math.max(0, doneShare));
	return [central * (0.6 + 0.2 * f), central * (1.6 - 0.35 * f)];
};
