import { describe, expect, it } from "vitest";
import { dropLoaderBinary, dropRuntimeBinary } from "../../../src/files/ocr/wasm-binary";
import { WASM_BACKEND, WASM_LOADER } from "./runtime-excerpts";

describe("the runtime's wasm binary", () => {
	it("is let go of by the loader once instantiated, from its variable and its module", () => {
		const out = dropLoaderBinary(WASM_LOADER);
		expect(out).toContain(
			"return function(c){ta=void 0;delete f.wasmBinary;return a(c.instance,c.module)}(await Va(b))",
		);
		expect(out.replace("ta=void 0;delete f.wasmBinary;", "")).toBe(WASM_LOADER);
	});

	it("is let go of by the runtime once its backend started (a function it keeps would hold it)", () => {
		const out = dropRuntimeBinary(WASM_BACKEND);
		expect(out).toContain("rl=b,c=void 0,m(),d&&URL.revokeObjectURL(d)");
		expect(out.replace("c=void 0,", "")).toBe(WASM_BACKEND);
	});

	it("is not changed in code it does not know, which is refused rather than keep the bytes unnoticed", () => {
		expect(() => dropLoaderBinary("async function other(){}")).toThrow(/wasm loader/);
		expect(() => dropLoaderBinary(WASM_LOADER.replace("f.wasmBinary&&(ta=f.wasmBinary);", ""))).toThrow(
			/wasm loader/,
		);
		expect(() => dropLoaderBinary(WASM_LOADER + WASM_LOADER)).toThrow(/wasm loader/);
		expect(() => dropRuntimeBinary(WASM_BACKEND.replace("c=r.wasmBinary,", "c=r.binary,"))).toThrow(/runtime/);
		expect(() => dropRuntimeBinary(`${WASM_BACKEND};${WASM_BACKEND}`)).toThrow(/runtime/);
	});
});
