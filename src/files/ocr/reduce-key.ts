/**
 * ONNX Runtime 1.31's WebGPU backend writes the sizes it reduces over (ArgMax, and ReduceMean, ReduceMax and
 * the others on their plain path) into each shader's code, but keys its shader cache by the input's rank
 * only. A second model with another size along that axis then runs the first model's shader: a recogniser
 * with 749 characters read with the loop of one with 570 lost every character past 570, and one with 11,947
 * read nonsense. The sizes reduced over are added to the key, so each size gets its own shader.
 */

/** The reduce program's start, and where it hands its cache key. */
const HEAD = "na=(r,e,n,t,o,i,a=!1,s=!1)=>{let u=[],l=n[0].dims,c=l.length,d=$.normalizeAxes(o,c),p=!s&&d.length===0;";
const KEY = "return{name:r,shaderCache:e,getShaderSource:";
/** The axes it loops over: all of them (p), else the ones asked (d). */
const KEYED = 'return{name:r,shaderCache:{...e,hint:e.hint+"|"+(p?l:d.map(x=>l[x])).join(",")},getShaderSource:';

/** The runtime's code with its reduce shaders keyed by the sizes they reduce over; any other code as it is. */
export const keyReduceShaders = (src: string): string => {
	const at = src.indexOf(HEAD);
	if (at < 0 || src.indexOf(HEAD, at + 1) >= 0) return src;
	const key = src.indexOf(KEY, at);
	if (key < 0) return src;
	return src.slice(0, key) + KEYED + src.slice(key + KEY.length);
};
