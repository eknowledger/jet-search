import { describe, expect, it } from "vitest";
import { GPU_SUBMIT_EVERY, submitSooner } from "../../../src/files/ocr/gpu-submit";
import { GPU_BACKEND, GPU_DISPATCH } from "./runtime-excerpts";

/** The dispatch's end, changed, run `n` times on a backend: how many times it submitted. */
const submits = (src: string, n: number): number => {
	const backend = {
		maxDispatchNumber: 0,
		pendingDispatchNumber: 0,
		queryType: "none",
		flushes: 0,
		endComputePass: () => undefined,
		flush() {
			this.flushes++;
			this.pendingDispatchNumber = 0;
		},
	};
	const start = src.slice(0, src.indexOf(";this.backend."));
	new Function(start).call(backend);
	const dispatch = new Function(`${src.slice(src.indexOf("this.backend."))}`);
	for (let i = 0; i < n; i++) dispatch.call({ backend });
	return backend.flushes;
};

describe("the runtime's submits to the GPU", () => {
	it(`come every ${GPU_SUBMIT_EVERY} dispatches, not 16, so the buffers a run is done with go sooner`, () => {
		const src = `${GPU_BACKEND};${GPU_DISPATCH}`;
		const out = submitSooner(src);
		expect(out).toContain(`this.maxDispatchNumber=${GPU_SUBMIT_EVERY};`);
		expect(out.replace(`=${GPU_SUBMIT_EVERY};`, "=16;")).toBe(src);
		expect(submits(src, 32)).toBe(2);
		expect(submits(out, 32)).toBe(32 / GPU_SUBMIT_EVERY);
	});

	it("refuses a runtime that records another number, or does not submit by it, rather than run unchanged", () => {
		expect(() => submitSooner(`${GPU_BACKEND.replace("=16;", "=32;")};${GPU_DISPATCH}`)).toThrow(/OCR runtime/);
		expect(() => submitSooner(GPU_BACKEND)).toThrow(/OCR runtime/);
		expect(() => submitSooner(`${GPU_BACKEND};${GPU_BACKEND};${GPU_DISPATCH}`)).toThrow(/OCR runtime/);
	});
});
