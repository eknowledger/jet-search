/**
 * ONNX Runtime's WebGPU backend keeps the GPU buffers it is done with, to use them again: by size, up to
 * 22 of 32 MB, 6 of 160 MB and more, about 4 GB in all, sized for large language models. Jet's models are
 * small and every picture brings its own sizes, so the pool held most of the 3 GB of GPU memory OCR took,
 * in buffers seldom used again. Only buffers up to `GPU_POOL_MAX` are kept; larger ones are freed when a
 * run is done with them (about 7% slower on a large photo).
 */

import { replaceOnce } from "./runtime-patch";

/** The largest buffer the pool keeps, in bytes. */
export const GPU_POOL_MAX = 256 * 1024;

/** The runtime's table of the sizes it keeps and how many of each, found by its first entries. */
const TABLE = /(\w+=new Map\(\[)(\[64,250\],\[128,200\],[\d,[\]]*\])(\]\))/;

/** The runtime's code with the pool's large sizes taken out of its table. Throws on any other code. */
export const capGpuPool = (src: string): string =>
	replaceOnce(
		src,
		TABLE,
		(_all, head = "", list = "", tail = "") => {
			const kept = [...list.matchAll(/\[(\d+),(\d+)\]/g)].filter((m) => Number(m[1]) <= GPU_POOL_MAX);
			return head + kept.map((m) => m[0]).join(",") + tail;
		},
		"OCR runtime",
	);
