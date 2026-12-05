import { describe, expect, it } from "vitest";
import { keyReduceShaders } from "../../../src/files/ocr/reduce-key";

/** The runtime's reduce program, as its build writes it (shortened inside). */
const PROGRAM =
	"na=(r,e,n,t,o,i,a=!1,s=!1)=>{let u=[],l=n[0].dims,c=l.length,d=$.normalizeAxes(o,c),p=!s&&d.length===0;l.forEach(()=>{});let h=u.length,f=$.size(u);return{name:r,shaderCache:e,getShaderSource:y=>{}}}";

describe("the runtime's reduce shaders", () => {
	it("are told apart by the sizes they reduce over, which their code is written with", () => {
		const out = keyReduceShaders(`x=1;${PROGRAM};y=2`);
		expect(out).toContain('shaderCache:{...e,hint:e.hint+"|"+(p?l:d.map(x=>l[x])).join(",")}');
		expect(out.startsWith("x=1;na=(r,e,n,t,o,i,a=!1,s=!1)=>{")).toBe(true);
		expect(out.endsWith(";y=2")).toBe(true);
	});

	it("refuses a runtime without that program, rather than run another size's shader unnoticed", () => {
		expect(() => keyReduceShaders("return{name:r,shaderCache:e,getShaderSource:y=>{}}")).toThrow(/OCR runtime/);
		const head = PROGRAM.slice(0, PROGRAM.indexOf("l.forEach"));
		// its cache key missing, before it, or twice
		expect(() => keyReduceShaders(head)).toThrow(/OCR runtime/);
		expect(() => keyReduceShaders(`return{name:r,shaderCache:e,getShaderSource:0};${head}`)).toThrow(/OCR runtime/);
		expect(() => keyReduceShaders(`${PROGRAM};${PROGRAM}`)).toThrow(/OCR runtime/);
	});
});
