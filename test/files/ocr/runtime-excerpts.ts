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

/** How the GPU data manager writes a tensor to the GPU (a method of its class). */
export const GPU_UPLOAD =
	'upload(e,n){let t=n.buffer,o=n.byteOffset,i=n.byteLength,a=cl(i),s=this.storageCache.get(e);if(!s)throw new Error("gpu data for uploading does not exist");if(Number(s.originalSize)!==i)throw new Error(`inconsistent data size. gpu data size=${s.originalSize}, data size=${i}`);if(a===i&&o%4===0)this.backend.device.queue.writeBuffer(s.gpuData.buffer,0,t,o,i);else{let u=new Uint8Array(a);u.set(n),this.backend.device.queue.writeBuffer(s.gpuData.buffer,0,u,0,a)}de("verbose",()=>`[WebGPU] GpuDataManager.upload(id=${e})`)}';

/** How it reads a GPU buffer back (`cl` rounds a size up to 16 bytes). */
export const GPU_DOWNLOAD =
	"pl=async(r,e,n,t)=>{let o=cl(n),i=r.device.createBuffer({size:o,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});try{let a=r.getCommandEncoder();r.endComputePass(),a.copyBufferToBuffer(e,0,i,0,o),r.flush(),await i.mapAsync(GPUMapMode.READ);let s=i.getMappedRange();if(t){let u=t();return u.set(new Uint8Array(s,0,n)),u}else return new Uint8Array(s.slice(0,n))}finally{i.destroy()}}";

/** The WebGPU backend's start: how many dispatches it records before it submits them. */
export const GPU_BACKEND =
	"this.commandEncoder=null;this.computePassEncoder=null;this.maxDispatchNumber=16;this.pendingDispatchNumber=0;";

/** The end of a dispatch: the commands are submitted once that many are recorded. */
export const GPU_DISPATCH =
	'this.backend.pendingDispatchNumber++,(this.backend.pendingDispatchNumber>=this.backend.maxDispatchNumber||this.backend.queryType==="at-passes")&&this.backend.endComputePass(),this.backend.pendingDispatchNumber>=this.backend.maxDispatchNumber&&this.backend.flush()';

/** A runtime script with every part Jet changes. */
export const RUNTIME_SCRIPT = `${POOL_TABLE};${REDUCE_PROGRAM};${WASM_BACKEND};x={${GPU_UPLOAD}};${GPU_DOWNLOAD};${GPU_BACKEND};${GPU_DISPATCH}`;
