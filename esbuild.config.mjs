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

// `import source from "lazy-worker:./x"`: x bundled the same way, but carried in main.js inside a comment of
// a function, and read back with Function.prototype.toString only when called. A comment is skipped by the
// parser almost for free, where a string literal of the same size is scanned and copied at every plugin
// start (the workers are about 700 KB, and Files' never start in most vaults). "*/" in the source is written
// "*\u0001/" (esbuild prints only ASCII, so the source has no raw control character).
const LAZY_MARK = "@jet-worker-source@";
// The packer (src/files/worker/pack85.ts, which the workers decode with), bundled for this script.
const { pack85 } = await import(
	`data:text/javascript;base64,${Buffer.from(
		(
			await esbuild.build({
				entryPoints: [path.resolve("src/files/worker/pack85.ts")],
				bundle: true,
				write: false,
				format: "esm",
				logLevel: "silent",
			})
		).outputFiles[0].text,
	).toString("base64")}`
);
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
			// Deflated and written 5 characters for 4 bytes (src/files/worker/pack85.ts), with the unpacker in front (src/files/worker/unpack.ts): the worker inflates
			// its own code when it starts. main.js stays a third of the size, which Obsidian reads at every start.
			const packed = pack85(deflateRawSync(Buffer.from(plain, "utf8"), { level: 9 }));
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

// The editor's packages: Obsidian gives a plugin its own at run time, so none of them is bundled.
const EDITOR = [
	"@codemirror/autocomplete",
	"@codemirror/collab",
	"@codemirror/commands",
	"@codemirror/language",
	"@codemirror/lint",
	"@codemirror/search",
	"@codemirror/state",
	"@codemirror/view",
	"@lezer/common",
	"@lezer/highlight",
	"@lezer/lr",
];

// `import { DATA, HEAD } from "whats-new:data"`: every release's text from CHANGELOG.md, for What's new
// (scripts/whats-new-data.mjs). A string, parsed only when the window opens.
const { SOURCES, whatsNewModuleAt } = await import("./scripts/whats-new-data.mjs");
const whatsNew = {
	name: "whats-new",
	setup(build) {
		build.onResolve({ filter: /^whats-new:data$/ }, () => ({ path: "whats-new:data", namespace: "whats-new" }));
		build.onLoad({ filter: /.*/, namespace: "whats-new" }, () => ({
			contents: whatsNewModuleAt(process.cwd()),
			loader: "js",
			watchFiles: SOURCES.map((f) => path.resolve(f)),
		}));
	},
};

const context = await esbuild.context({
	plugins: [lazyWorker, whatsNew],
	// Kept where they are: the lazy workers' sources are such comments.
	legalComments: "inline",
	banner: { js: "/* Jet Search: a bundled file. Source: src/ */" },
	define: { __JET_BUILD_ID__: JSON.stringify(buildId) },
	entryPoints: ["src/main.ts"],
	bundle: true,
	external: ["obsidian", "electron", ...EDITOR, ...builtins],
	format: "cjs",
	target: "es2020",
	logLevel: "info",
	sourcemap: prod || profile ? false : "inline",
	treeShaking: true,
	metafile: true,
	outfile: "main.js",
	minify: prod,
});

if (prod || profile) {
	const result = await context.rebuild();
	// Nothing of the editor's packages may be bundled: Obsidian's own copy is the one that runs.
	const bundled = Object.keys(result.metafile.inputs).filter((f) => /node_modules\/@(codemirror|lezer)\//u.test(f));
	if (bundled.length) {
		console.error(`main.js: the editor's packages must stay outside it: ${bundled.join(", ")}`);
		process.exit(1);
	}
	// Each lazy worker's source must still be in its comment (a minifier that moved or dropped it would
	// leave Jet unable to start).
	const { readFileSync } = await import("node:fs");
	const built = readFileSync("main.js", "utf8");
	if (built.split(`/*!${LAZY_MARK}`).length - 1 < 4) {
		console.error("main.js: the lazy worker sources are missing");
		process.exit(1);
	}
	process.exit(0);
} else {
	await context.watch();
}
