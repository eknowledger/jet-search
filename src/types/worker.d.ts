/** A worker's source, bundled by esbuild (esbuild.config.mjs, the inline-worker plugin) and inlined as text. */
declare module "worker:*" {
	const code: string;
	export default code;
}

/** The same, read from main.js only when called (esbuild.config.mjs, the lazy-worker plugin). */
declare module "lazy-worker:*" {
	const source: () => string;
	export default source;
}
