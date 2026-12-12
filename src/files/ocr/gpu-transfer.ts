/**
 * Chromium's WebGPU client moves what is written to the GPU and read back from it through blocks of shared
 * memory, mapped in the window and in the GPU process: a block as large as the transfer (in 2 MB steps),
 * kept for the device's life, a new one made whenever no block kept has room. ONNX Runtime writes a model's
 * input and reads its output in one transfer each, and the detector's input reaches the GPU as 32-bit
 * floats (12 bytes a pixel, up to 19 MB at 1280 px): over a vault's photos, each larger picture than any
 * before grew another block, to about 100 MB in each process. Moved in pieces of `GPU_TRANSFER_PIECE`, the
 * same blocks serve every transfer: about 23 MB, at the same speed (280 photos on WebGPU, Chrome on macOS).
 * Each change is made only to the code it was written for: other code is refused.
 */

import { replaceOnce } from "./runtime-patch";

/** The most bytes written or read back at once (a multiple of 16, as the runtime's buffer sizes are). */
export const GPU_TRANSFER_PIECE = 2 * 1024 * 1024;

const P = GPU_TRANSFER_PIECE;
const NAME = "OCR runtime";

/** The upload: its tensor written at once, from its own bytes, or from a copy padded to 16 bytes. */
const WRITES_ALIGNED = "this.backend.device.queue.writeBuffer(s.gpuData.buffer,0,t,o,i);else{";
const WRITES_PADDED = "u.set(n),this.backend.device.queue.writeBuffer(s.gpuData.buffer,0,u,0,a)}";
/** The same, a piece at a time. */
const PIECES_ALIGNED = `for(let p=0;p<i;p+=${P})this.backend.device.queue.writeBuffer(s.gpuData.buffer,p,t,o+p,Math.min(${P},i-p));else{`;
const PIECES_PADDED = `u.set(n);for(let p=0;p<a;p+=${P})this.backend.device.queue.writeBuffer(s.gpuData.buffer,p,u,p,Math.min(${P},a-p))}`;

/**
 * The read-back of `n` bytes of buffer `e` (`t`, when given, is where they go: a view of the wasm memory,
 * asked for once they are there): one buffer to map, as large as the data.
 */
const READS =
	"pl=async(r,e,n,t)=>{let o=cl(n),i=r.device.createBuffer({size:o,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});try{let a=r.getCommandEncoder();r.endComputePass(),a.copyBufferToBuffer(e,0,i,0,o),r.flush(),await i.mapAsync(GPUMapMode.READ);let s=i.getMappedRange();if(t){let u=t();return u.set(new Uint8Array(s,0,n)),u}else return new Uint8Array(s.slice(0,n))}finally{i.destroy()}}";
/**
 * The same, a piece at a time, each piece's buffer destroyed before the next is made. The target is asked
 * for anew after each wait: a view of the wasm memory taken before is stale once the memory grew.
 */
const READS_PIECES = `pl=async(r,e,n,t)=>{let o=cl(n),u=t?null:new Uint8Array(n);for(let p=0;p<o;p+=${P}){let m=Math.min(${P},o-p),i=r.device.createBuffer({size:m,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});try{let a=r.getCommandEncoder();r.endComputePass(),a.copyBufferToBuffer(e,p,i,0,m),r.flush(),await i.mapAsync(GPUMapMode.READ);(u??t()).set(new Uint8Array(i.getMappedRange(),0,Math.min(m,n-p)),p)}finally{i.destroy()}}return u??t()}`;

/** The runtime's code with its uploads and read-backs made in pieces. Throws on any other code. */
export const pieceTransfers = (src: string): string =>
	replaceOnce(
		replaceOnce(replaceOnce(src, WRITES_ALIGNED, PIECES_ALIGNED, NAME), WRITES_PADDED, PIECES_PADDED, NAME),
		READS,
		READS_PIECES,
		NAME,
	);
