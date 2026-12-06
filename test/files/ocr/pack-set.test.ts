import { describe, expect, it } from "vitest";
import type { GpuProbe } from "../../../src/files/ocr/gpu-probe";
import { langPlan } from "../../../src/files/ocr/langs";
import { offerSet, packsToOpen, runSet } from "../../../src/files/ocr/pack-set";

const F32 = new Set(["scan", "photo", "checker"]);
const F16 = new Set(["scan", "photo-f16", "checker-f16"]);
const BOTH = new Set([...F32, ...F16]);
const NONE = new Set<string>();

const withF16: GpuProbe = { webgpu: true, f16: true };
const withoutF16: GpuProbe = { webgpu: true, f16: false };
const noWebGpu: GpuProbe = { webgpu: false, f16: false };
const en = langPlan(["en"]);

describe("the set of PP-OCR packs a machine reads with", () => {
	it("keeps the full-precision set where it is the one installed, shader-f16 or not (no download forced)", () => {
		expect(runSet(F32, en, withF16)).toBe("f32");
		expect(runSet(F32, en, withoutF16)).toBe("f32");
	});

	it("runs the half-precision set where it is installed, on the CPU when the GPU has no shader-f16", () => {
		expect(runSet(F16, en, withF16)).toBe("f16");
		expect(runSet(F16, en, withoutF16)).toBe("f16");
		expect(runSet(F16, en, noWebGpu)).toBe("f16");
	});

	it("takes half precision where WebGPU runs it and both are installed, else full precision", () => {
		expect(runSet(BOTH, en, withF16)).toBe("f16");
		expect(runSet(BOTH, en, withoutF16)).toBe("f32");
		expect(runSet(BOTH, en, noWebGpu)).toBe("f32");
		expect(runSet(BOTH, en, null)).toBe("f32");
	});

	it("takes only a set installed whole for the vault's languages", () => {
		const ar = langPlan(["en", "ar"]);
		const f16Only = new Set([...BOTH, "scan-ara", "photo-arabic-f16"]);
		expect(runSet(f16Only, ar, withoutF16)).toBe("f16");
		expect(runSet(new Set([...BOTH, "scan-ara", "photo-arabic"]), ar, withF16)).toBe("f32");
		expect(runSet(BOTH, ar, withF16)).toBeNull();
		expect(runSet(NONE, en, withF16)).toBeNull();
		expect(runSet(new Set(["scan", "photo-f16", "checker"]), en, withF16)).toBeNull();
	});
});

describe("the packs the OCR worker opens", () => {
	it("are the installed ones of the set it reads with", () => {
		expect(packsToOpen(BOTH, en, withF16)).toEqual({ set: "f16", ids: ["scan", "photo-f16", "checker-f16"] });
		expect(packsToOpen(BOTH, en, withoutF16)).toEqual({ set: "f32", ids: ["scan", "photo", "checker"] });
		// half precision alone, without shader-f16: opened, and read on the CPU (the lanes never take it to WebGPU)
		expect(packsToOpen(F16, en, withoutF16)).toEqual({ set: "f16", ids: ["scan", "photo-f16", "checker-f16"] });
	});

	it("are the full-precision ones there are while neither set is installed whole", () => {
		expect(packsToOpen(new Set(["scan", "photo"]), en, withF16)).toEqual({ set: "f32", ids: ["scan", "photo"] });
	});
});

describe("the set of PP-OCR packs offered for download", () => {
	it("is half precision where WebGPU has shader-f16, full precision otherwise, with nothing installed", () => {
		expect(offerSet(NONE, withF16)).toBe("f16");
		expect(offerSet(NONE, withoutF16)).toBe("f32");
		expect(offerSet(NONE, noWebGpu)).toBe("f32");
		// the check did not answer: the set every machine runs on its GPU
		expect(offerSet(NONE, null)).toBe("f32");
	});

	it("adds to the full-precision set where it is installed, shader-f16 or not", () => {
		expect(offerSet(F32, withF16)).toBe("f32");
		expect(offerSet(F32, withoutF16)).toBe("f32");
	});

	it("adds to the half-precision set where WebGPU runs it; else offers full precision", () => {
		expect(offerSet(F16, withF16)).toBe("f16");
		expect(offerSet(F16, withoutF16)).toBe("f32");
		expect(offerSet(BOTH, withF16)).toBe("f16");
		expect(offerSet(BOTH, withoutF16)).toBe("f32");
	});

	it("follows the runtime installed when the check did not answer: no answer is not a GPU without shader-f16", () => {
		expect(offerSet(F16, null)).toBe("f16");
		expect(offerSet(new Set([...F16, "photo-greek-f16"]), null)).toBe("f16");
		expect(offerSet(F32, null)).toBe("f32");
		expect(offerSet(BOTH, null)).toBe("f32");
	});
});
