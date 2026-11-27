import type { PackBytes } from "./packs";
import type { NoRoute, OcrSource, Route } from "./route";

/** Messages between the OCR client and the OCR worker. */

/** A picture to read: an image file's bytes, or decoded pixels (a scanned page's image). */
export type OcrImage =
	| { type: "encoded"; bytes: ArrayBuffer }
	| { type: "pixels"; width: number; height: number; channels: 1 | 3 | 4; data: ArrayBuffer };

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
	/** A WebGPU adapter was found and PP-OCR runs on it. */
	webgpu: boolean;
	/** The GPU, when the browser names it. */
	gpu?: string;
	/** Packs the worker opened (all checked). */
	packs: string[];
	/** Packs it refused, with the reason. */
	refused: Array<{ id: string; message: string }>;
};

export type OcrRequest =
	| {
			op: "init";
			packs: Record<string, PackBytes>;
			cacheName: string | null;
			fixedShapes?: boolean;
			webgpu?: boolean;
	  }
	| { op: "job"; job: OcrJob }
	| { op: "probe" };

export type OcrMessage =
	| { op: "ready"; caps: OcrCaps; ms: number }
	| { op: "probe"; webgpu: boolean; gpu?: string }
	| { op: "done"; id: number; outcome: OcrOutcome }
	| { op: "error"; message: string };
