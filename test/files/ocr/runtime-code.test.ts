import { describe, expect, it } from "vitest";
import { runtimeLoader, runtimeScript } from "../../../src/files/ocr/runtime-code";
import { UnexpectedCode } from "../../../src/files/ocr/runtime-patch";
import {
	GPU_BACKEND,
	GPU_DISPATCH,
	GPU_DOWNLOAD,
	GPU_UPLOAD,
	POOL_TABLE,
	REDUCE_PROGRAM,
	RUNTIME_SCRIPT,
	WASM_BACKEND,
	WASM_LOADER,
} from "./runtime-excerpts";

describe("the OCR runtime's code as Jet runs it", () => {
	it("has every change made to the runtime's script and to its loader", () => {
		const script = runtimeScript(RUNTIME_SCRIPT);
		expect(script).not.toContain("[33554432,22]");
		expect(script).toContain('shaderCache:{...e,hint:e.hint+"|"');
		expect(script).toContain("rl=b,c=void 0,m()");
		expect(script).toContain("for(let p=0;p<i;p+=2097152)this.backend.device.queue.writeBuffer(");
		expect(script).toContain("for(let p=0;p<o;p+=2097152){let m=Math.min(2097152,o-p)");
		expect(script).toContain("this.maxDispatchNumber=4;");
		expect(runtimeLoader(WASM_LOADER)).toContain("ta=void 0;delete f.wasmBinary;");
	});

	it("refuses a script that lacks any part a change is written for", () => {
		for (const part of [
			POOL_TABLE,
			REDUCE_PROGRAM,
			WASM_BACKEND,
			GPU_UPLOAD,
			GPU_DOWNLOAD,
			GPU_BACKEND,
			GPU_DISPATCH,
		])
			expect(() => runtimeScript(RUNTIME_SCRIPT.replace(part, ""))).toThrow(UnexpectedCode);
		expect(() => runtimeLoader("async function other(){}")).toThrow(UnexpectedCode);
	});
});
