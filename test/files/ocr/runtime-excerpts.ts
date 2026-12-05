/**
 * The parts of onnxruntime-web 1.31's code that Jet changes, as its build writes them (shortened inside):
 * what the tests of each change, and the fake runtime of the lanes' tests, are made of.
 */

/** The GPU buffer pool's table of the sizes it keeps (and how many of each). */
export const POOL_TABLE =
	"Dg=new Map([[64,250],[128,200],[256,200],[512,200],[2048,230],[4096,200],[8192,50],[262144,50],[524288,50],[33554432,22],[167772160,6]])";

/** The reduce program, with its shader cache key. */
export const REDUCE_PROGRAM =
	"na=(r,e,n,t,o,i,a=!1,s=!1)=>{let u=[],l=n[0].dims,c=l.length,d=$.normalizeAxes(o,c),p=!s&&d.length===0;l.forEach(()=>{});let h=u.length,f=$.size(u);return{name:r,shaderCache:e,getShaderSource:y=>{}}}";

/** The wasm loader (the runtime's ort-wasm.mjs). */
export const WASM_LOADER =
	'async function ortWasmThreaded(moduleArg={}){var f=moduleArg,ta;async function Ca(){function a(c,e){return c}var b=Wa();Sa??="x.wasm";return function(c){return a(c.instance,c.module)}(await Va(b))}f.wasmBinary&&(ta=f.wasmBinary);f.stackSave=()=>L();}';

/** The start of the wasm backend. */
export const WASM_BACKEND =
	"let o=r.wasmPaths,u=o?.wasm,l=u?.href??u,c=r.wasmBinary,[d,p]=await hg(s,i,n>1,!!c||!!l),h=!1,f=[];f.push(new Promise((m,y)=>{let g={numThreads:n};if(c)g.wasmBinary=c,g.locateFile=b=>b;p(g).then(b=>{Vi=!1,ol=!0,rl=b,m(),d&&URL.revokeObjectURL(d)},b=>{Vi=!1,mg=!0,y(b)})}))";

/** A runtime script with every part Jet changes. */
export const RUNTIME_SCRIPT = `${POOL_TABLE};${REDUCE_PROGRAM};${WASM_BACKEND}`;
