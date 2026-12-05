/**
 * ONNX Runtime kept the wasm binary's bytes it was given (29.5 MB) for the worker's life, after it had
 * instantiated them: its wasm loader in a variable of its own and on its module object, and its wasm
 * backend in the variable it read them into (a function it keeps, on the module, holds that variable's
 * scope). Nothing reads them again (the compiled module is kept apart), so each lets go of them once the
 * instance is made. Each change is made only to the code it was written for: other code is refused.
 */

/** The loader: where it keeps the bytes it was given, and where it hands on the instance it made. */
const LOADER_KEEPS = "f.wasmBinary&&(ta=f.wasmBinary);";
const LOADER_MADE = "return function(c){return a(c.instance,c.module)}(await Va(b))";
const LOADER_DROPS = "return function(c){ta=void 0;delete f.wasmBinary;return a(c.instance,c.module)}(await Va(b))";

/** The backend: where it reads the bytes from its settings, and where its module is ready. */
const RUNTIME_READS = "c=r.wasmBinary,";
const RUNTIME_READY = "rl=b,m(),d&&URL.revokeObjectURL(d)";
const RUNTIME_DROPS = "rl=b,c=void 0,m(),d&&URL.revokeObjectURL(d)";

const once = (src: string, part: string): boolean => {
	const at = src.indexOf(part);
	return at >= 0 && src.indexOf(part, at + 1) < 0;
};

/** The wasm loader's code, letting go of the binary once instantiated. Throws on any other code. */
export const dropLoaderBinary = (src: string): string => {
	if (!once(src, LOADER_KEEPS) || !once(src, LOADER_MADE))
		throw new Error("the OCR runtime's wasm loader is not the expected one");
	return src.replace(LOADER_MADE, LOADER_DROPS);
};

/** The runtime's code, letting go of the binary once its wasm backend started. Throws on any other code. */
export const dropRuntimeBinary = (src: string): string => {
	if (!once(src, RUNTIME_READS) || !once(src, RUNTIME_READY))
		throw new Error("the OCR runtime is not the expected one");
	return src.replace(RUNTIME_READY, RUNTIME_DROPS);
};
