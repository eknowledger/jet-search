import { describe, expect, it } from "vitest";
import { dropLoaderBinary, dropRuntimeBinary } from "../../../src/files/ocr/wasm-binary";

/** The runtime's wasm loader, as its build writes it (shortened around the parts the change touches). */
const LOADER =
	'async function ortWasmThreaded(moduleArg={}){var f=moduleArg,ta;async function Ca(){function a(c,e){return c}var b=Wa();Sa??="x.wasm";return function(c){return a(c.instance,c.module)}(await Va(b))}f.wasmBinary&&(ta=f.wasmBinary);f.stackSave=()=>L();}';

/** The runtime's start of its wasm backend, likewise. */
const RUNTIME =
	"let o=r.wasmPaths,u=o?.wasm,l=u?.href??u,c=r.wasmBinary,[d,p]=await hg(s,i,n>1,!!c||!!l),h=!1,f=[];f.push(new Promise((m,y)=>{let g={numThreads:n};if(c)g.wasmBinary=c,g.locateFile=b=>b;p(g).then(b=>{Vi=!1,ol=!0,rl=b,m(),d&&URL.revokeObjectURL(d)},b=>{Vi=!1,mg=!0,y(b)})}))";

describe("the runtime's wasm binary", () => {
	it("is let go of by the loader once instantiated, from its variable and its module", () => {
		const out = dropLoaderBinary(LOADER);
		expect(out).toContain(
			"return function(c){ta=void 0;delete f.wasmBinary;return a(c.instance,c.module)}(await Va(b))",
		);
		expect(out.replace("ta=void 0;delete f.wasmBinary;", "")).toBe(LOADER);
	});

	it("is let go of by the runtime once its backend started (a function it keeps would hold it)", () => {
		const out = dropRuntimeBinary(RUNTIME);
		expect(out).toContain("rl=b,c=void 0,m(),d&&URL.revokeObjectURL(d)");
		expect(out.replace("c=void 0,", "")).toBe(RUNTIME);
	});

	it("is not changed in code it does not know, which is refused rather than keep the bytes unnoticed", () => {
		expect(() => dropLoaderBinary("async function other(){}")).toThrow(/wasm loader/);
		expect(() => dropLoaderBinary(LOADER.replace("f.wasmBinary&&(ta=f.wasmBinary);", ""))).toThrow(/wasm loader/);
		expect(() => dropLoaderBinary(LOADER + LOADER)).toThrow(/wasm loader/);
		expect(() => dropRuntimeBinary(RUNTIME.replace("c=r.wasmBinary,", "c=r.binary,"))).toThrow(/runtime/);
		expect(() => dropRuntimeBinary(`${RUNTIME};${RUNTIME}`)).toThrow(/runtime/);
	});
});
