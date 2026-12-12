/**
 * ONNX Runtime's WebGPU backend records 16 dispatches before it submits them, and the buffers those are done
 * with are freed (or pooled, gpu-pool.ts) only once they are submitted. A detector's first layers at 1280 px
 * make tensors of 14 to 28 MB each: 16 dispatches of them held up to 290 MB the run was done with, beside the
 * 230 MB it was using. Submitted every `GPU_SUBMIT_EVERY` dispatches, they come to 150 MB at most: over 280
 * photos the GPU process's highest readings fell by about 80 MB, and the run took 3% less time (every dispatch
 * alone: 77 MB, but 9% slower). The change is made only to the code it was written for: other code is refused.
 */

import { onlyAt, replaceOnce } from "./runtime-patch";

/** Dispatches recorded before they are submitted. */
export const GPU_SUBMIT_EVERY = 4;

/** The backend's setting, and the rule that submits by it at the end of each dispatch. */
const SETTING = "this.maxDispatchNumber=16;";
const RULE = "this.backend.pendingDispatchNumber>=this.backend.maxDispatchNumber&&this.backend.flush()";

const NAME = "OCR runtime";

/** The runtime's code submitting every `GPU_SUBMIT_EVERY` dispatches. Throws on any other code. */
export const submitSooner = (src: string): string => {
	onlyAt(src, RULE, NAME);
	return replaceOnce(src, SETTING, `this.maxDispatchNumber=${GPU_SUBMIT_EVERY};`, NAME);
};
