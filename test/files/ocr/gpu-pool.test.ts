import { describe, expect, it } from "vitest";
import { capGpuPool, GPU_POOL_MAX } from "../../../src/files/ocr/gpu-pool";
import { POOL_TABLE } from "./runtime-excerpts";

describe("the runtime's GPU buffer pool", () => {
	it("keeps only small buffers: large ones are freed once a run is done with them", () => {
		const src = `a=1;${POOL_TABLE},ll=[];b=2`;
		const out = capGpuPool(src);
		expect(out).toBe(
			"a=1;Dg=new Map([[64,250],[128,200],[256,200],[512,200],[2048,230],[4096,200],[8192,50],[262144,50]]),ll=[];b=2",
		);
		const kept = [...out.matchAll(/\[(\d+),\d+\]/g)].map((m) => Number(m[1]));
		expect(Math.max(...kept)).toBeLessThanOrEqual(GPU_POOL_MAX);
	});

	it("refuses a runtime without that table, or with two, rather than keep every buffer unnoticed", () => {
		expect(() => capGpuPool("x=new Map([[1,2]]);")).toThrow(/OCR runtime/);
		expect(() => capGpuPool(`a=1;${POOL_TABLE};${POOL_TABLE}`)).toThrow(/OCR runtime/);
	});
});
