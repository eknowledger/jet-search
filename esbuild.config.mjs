import esbuild from "esbuild";
import process from "process";
import { builtinModules as builtins } from "node:module";
import path from "node:path";
import { deflateRawSync } from "node:zlib";

const prod = process.argv[2] === "production";
// For the CPU profiler: built like production but not minified, so profiles name functions.
const profile = process.argv[2] === "profile";
// The id of this build (src/build-id.ts), so a running build can be told from an older one.
// "jetbuild-" rather than "jet-": the bundle also contains the plugin id "jet-search".
// A production build is the same bytes every time (a release has to be rebuildable from its source
// and compared), so its id is fixed. A watch or profile build gets a unique one, and so does any build
// that sets JET_BUILD_ID (the A/B labs, which swap builds in and check which one is running).
const buildId = process.env.JET_BUILD_ID ?? (prod ? "jetbuild-release" : `jetbuild-${Date.now().toString(36)}`);

// `import code from "worker:./x"`: x bundled on its own (no externals: a worker has no
// Obsidian) and inlined as text, so the plugin stays one main.js.
const inlineWorker = {
	name: "inline-worker",
	setup(build) {
		build.onResolve({ filter: /^worker:/ }, (args) => ({
			path: path.resolve(args.resolveDir, `${args.path.slice("worker:".length)}.ts`),
			namespace: "inline-worker",
		}));
		build.onLoad({ filter: /.*/, namespace: "inline-worker" }, async (args) => {
			const out = await esbuild.build({
				entryPoints: [args.path],
				bundle: true,
				write: false,
				metafile: true,
				format: "iife",
				target: "es2020",
				minify: prod,
				logLevel: "silent",
			});
			return {
				contents: `export default ${JSON.stringify(out.outputFiles[0].text)};`,
				loader: "js",
				watchFiles: Object.keys(out.metafile.inputs).map((f) => path.resolve(f)),
			};
		});
	},
};

// `import source from "lazy-worker:./x"`: x bundled the same way, but carried in main.js inside a comment of
// a function, and read back with Function.prototype.toString only when called. A comment is skipped by the
// parser almost for free, where a string literal of the same size is scanned and copied at every plugin
// start (Files' workers are about 600 KB and most vaults never start them). "*/" in the source is written
// "*\u0001/" (esbuild prints only ASCII, so the source has no raw control character).
const LAZY_MARK = "@jet-worker-source@";
// The unpacker every lazy worker starts with, bundled once per build.
let unpackerCode = null;
const unpacker = async () =>
	(unpackerCode ??= (
		await esbuild.build({
			entryPoints: [path.resolve("src/files/worker/unpack.ts")],
			bundle: true,
			write: false,
			format: "iife",
			target: "es2020",
			minify: true,
			charset: "ascii",
			logLevel: "silent",
		})
	).outputFiles[0].text);
const lazyWorker = {
	name: "lazy-worker",
	setup(build) {
		build.onResolve({ filter: /^lazy-worker:/ }, (args) => ({
			path: path.resolve(args.resolveDir, `${args.path.slice("lazy-worker:".length)}.ts`),
			namespace: "lazy-worker",
		}));
		build.onLoad({ filter: /.*/, namespace: "lazy-worker" }, async (args) => {
			const out = await esbuild.build({
				entryPoints: [args.path],
				bundle: true,
				write: false,
				metafile: true,
				format: "iife",
				target: "es2020",
				minify: prod,
				charset: "ascii",
				logLevel: "silent",
			});
			const plain = out.outputFiles[0].text;
			if (plain.includes(LAZY_MARK))
				throw new Error(`${args.path}: the worker source cannot be carried in a comment`);
			// Deflated and in base64, with the unpacker in front (src/files/worker/unpack.ts): the worker inflates
			// its own code when it starts. main.js stays a third of the size, which Obsidian reads at every start.
			const packed = deflateRawSync(Buffer.from(plain, "utf8"), { level: 9 }).toString("base64");
			const code = `self.__jetPacked=${JSON.stringify(packed)};${await unpacker()}`;
			if (code.includes("\u0001") || code.includes(LAZY_MARK))
				throw new Error(`${args.path}: the worker source cannot be carried in a comment`);
			const body = code.replaceAll("*/", "*\u0001/");
			const mark = JSON.stringify(LAZY_MARK);
			return {
				contents:
					`const f = function () {/*!${LAZY_MARK}${body}${LAZY_MARK}*/};\n` +
					`export default () => { const t = f.toString(); const a = t.indexOf(${mark}) + ${LAZY_MARK.length}; ` +
					`const b = t.lastIndexOf(${mark}); if (a < ${LAZY_MARK.length} || b < a) throw new Error("Jet Search: a worker's source is missing"); ` +
					`return t.slice(a, b).replaceAll("*\\u0001/", "*/"); };`,
				loader: "js",
				watchFiles: Object.keys(out.metafile.inputs).map((f) => path.resolve(f)),
			};
		});
	},
};

const context = await esbuild.context({
	plugins: [inlineWorker, lazyWorker],
	// Kept where they are: the lazy workers' sources are such comments.
	legalComments: "inline",
	banner: { js: "/* Jet Search: a bundled file. Source: src/ */" },
	define: { __JET_BUILD_ID__: JSON.stringify(buildId) },
	entryPoints: ["src/main.ts"],
	bundle: true,
	external: ["obsidian", "electron", "@codemirror/state", "@codemirror/view", ...builtins],
	format: "cjs",
	target: "es2020",
	logLevel: "info",
	sourcemap: prod || profile ? false : "inline",
	treeShaking: true,
	outfile: "main.js",
	minify: prod,
});

if (prod || profile) {
	await context.rebuild();
	// Each lazy worker's source must still be in its comment (a minifier that moved or dropped it would
	// leave Files unable to start).
	const { readFileSync } = await import("node:fs");
	const built = readFileSync("main.js", "utf8");
	if (built.split(`/*!${LAZY_MARK}`).length - 1 < 3) {
		console.error("main.js: the lazy worker sources are missing");
		process.exit(1);
	}
	process.exit(0);
} else {
	await context.watch();
}
