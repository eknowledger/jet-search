import type { GpuProbe } from "./gpu-probe";
import type { PackBytes, PackSet } from "./packs";
import type { NoRoute, OcrSource, Route } from "./route";

/** Messages between the OCR client and the OCR worker. */

/**
 * A picture to read: an image file's bytes, decoded pixels, or a scanned PDF page's image as the PDF reader hands
 * it out (see `fromScanImage`): JPEG or JPEG 2000 bytes, or raw gray rows, with its placement on the page.
 */
export type OcrImage =
	| { type: "encoded"; bytes: ArrayBuffer }
	| { type: "pixels"; width: number; height: number; channels: 1 | 3 | 4; data: ArrayBuffer }
	| {
			type: "page";
			kind: "jpeg" | "jpx" | "raw";
			width: number;
			height: number;
			bytes: ArrayBuffer;
			/** JPEG and JPEG 2000: the components the PDF declares (4: CMYK). Raw: 1. */
			channels?: number;
			/** Raw: 1 (packed, 1 = white) or 8 (0 = black). */
			bpc?: number;
			/** The image's unit square on the page, [a b c d e f]; and the page's /Rotate. */
			matrix: number[];
			rotate: number;
	  }
	/**
	 * A scanned page of a PDF the OCR worker reads itself (ranged reads of the file's resource URL), so the
	 * page's image is never decoded on the main thread: the first layer the PDF reader hands out, text first.
	 */
	| { type: "pdf"; url: string; size: number; page: number }
	/** A page of a TIFF file (0-based), which the OCR worker decodes itself (`tiff.ts`). */
	| { type: "tiff"; bytes: ArrayBuffer; page: number };

export type OcrJob = {
	id: number;
	source: OcrSource;
	image: OcrImage;
	route: Route | NoRoute;
	/** Milliseconds this picture may take (the worker stops between steps; the client kills it a little later). */
	timeMs: number;
};

export type OcrFailure = "timeout" | "too-large" | "bad-image" | "no-model" | "engine" | "killed";

export type OcrOutcome =
	| {
			ok: true;
			text: string;
			conf: number;
			/** The engine and models that read it, for example "tesseract:eng", "ppocr:v6", "checker". */
			engine: string;
			/** The checker said there is no text: nothing was read. */
			noText: boolean;
			cached: boolean;
			ms: number;
	  }
	| { ok: false; reason: OcrFailure; message: string; ms: number };

/** What the worker can do, once its packs are open. */
export type OcrCaps = {
	/** A WebGPU adapter was found and PP-OCR runs on it (not the half-precision packs without shader-f16). */
	webgpu: boolean;
	/** The GPU, when the browser names it. */
	gpu?: string;
	/** The adapter has `shader-f16`. */
	f16: boolean;
	/** Packs the worker opened (all checked). */
	packs: string[];
	/** Packs it refused, with the reason. */
	refused: Array<{ id: string; message: string }>;
	/** Node globals the worker found and hid from the engines. */
	hiddenNode?: string[];
};

export type OcrRequest =
	| {
			op: "init";
			packs: Record<string, PackBytes>;
			/** The set the PP-OCR packs are of. */
			set: PackSet;
			/** What the worker's WebGPU check found (the client's first request): the lanes run with it. */
			gpu: GpuProbe;
			cacheName: string | null;
			fixedShapes?: boolean;
	  }
	| { op: "job"; job: OcrJob }
	| { op: "probe" }
	/** The answer to a `need`: the manifest and the files asked for, as stored (none, and why, on a failure). */
	| { op: "files"; id: number; pack: PackBytes | null; message?: string };

export type OcrMessage =
	| { op: "ready"; caps: OcrCaps; ms: number }
	| ({ op: "probe" } & GpuProbe)
	| { op: "done"; id: number; outcome: OcrOutcome }
	| { op: "error"; message: string }
	/**
	 * The worker asks for some of a pack's files again while it reads a picture: it lets go of a model once
	 * its session is open, and needs it again to open it once more (on the CPU, after the GPU failed).
	 */
	| { op: "need"; id: number; pack: string; names: string[] }
	/**
	 * The worker rests `ms` while it reads a picture (after a GPU session opened, or after its first run): the
	 * picture's time limit does not count it, and the client's wait for the reply moves on by as much.
	 */
	| { op: "rest"; ms: number };
