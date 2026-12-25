/**
 * The files worker shares a few pure modules with the window (the sort orders, the kinds of files, what a
 * filter keeps). This holds it to the code meant for it: a window module that came in with them (the modal,
 * the settings, Obsidian's API) would make the worker's bundle large or break it where no DOM is, and no other
 * test would see it.
 */
import path from "node:path";
import * as esbuild from "esbuild";
import { describe, expect, it } from "vitest";

/** The modules of the window the worker may take: pure ones, with no DOM and no Obsidian. */
const SHARED = ["src/modal/both.ts", "src/files/ui/kinds.ts"];

/** Where the rest of the worker's code may come from: the index, its readers and what they share. */
const WORKER = [
	"src/files/worker/",
	"src/files/readers/",
	"src/files/pool/",
	"src/files/engine/",
	"src/files/meaning/",
	"src/files/ocr/",
	"src/files/keep.ts",
	"src/engine/",
	"src/excerpt/",
	"src/meaning/",
	"src/pins/",
];

const allowed = (f: string): boolean =>
	SHARED.includes(f) ||
	WORKER.some((w) => f.startsWith(w)) ||
	(f.startsWith("node_modules/") &&
		!f.startsWith("node_modules/obsidian/") &&
		!f.startsWith("node_modules/@codemirror/"));

describe("the files worker's bundle", () => {
	it("takes from the window only its pure shared modules, and nothing of Obsidian", async () => {
		const out = await esbuild.build({
			entryPoints: [path.resolve("src/files/worker/doc-worker.ts")],
			bundle: true,
			write: false,
			metafile: true,
			format: "iife",
			logLevel: "silent",
		});
		const inputs = Object.keys(out.metafile.inputs).map((f) => f.replaceAll("\\", "/"));
		expect(inputs.filter((f) => !allowed(f))).toEqual([]);
		// The shared ones are there, so the list above is the one in force.
		expect(inputs).toEqual(expect.arrayContaining(SHARED));
	}, 30_000);
});
