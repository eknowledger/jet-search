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

/** Every release's text from CHANGELOG.md, for What's new (scripts/whats-new-data.mjs). */
declare module "whats-new:data" {
	/** Every release as JSON, newest first. */
	export const DATA: string;
	/** The row's words for this version. */
	export const HEAD: { version: string; line: string };
}
