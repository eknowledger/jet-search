/**
 * The files worker shares a few pure modules with the window (the sort orders, the kinds of files, what a
 * filter keeps). This holds it to them: a window module that came in with them (the modal, Obsidian's API,
 * the host) would make the worker's bundle large or break it where no DOM is, and no other test would see it.
 */
import path from "node:path";
import * as esbuild from "esbuild";
import { describe, expect, it } from "vitest";

/** The modules of the window the worker may take: pure ones, with no DOM and no Obsidian. */
const SHARED = ["src/modal/both.ts", "src/files/ui/kinds.ts"];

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
		const window = inputs.filter(
			(f) =>
				!SHARED.includes(f) &&
				(f.startsWith("src/modal/") ||
					f.startsWith("src/files/ui/") ||
					f.includes("node_modules/obsidian") ||
					["src/main.ts", "src/host.ts", "src/search.ts"].includes(f)),
		);
		expect(window).toEqual([]);
		// The shared ones are there, so the list above is the one in force.
		expect(inputs).toEqual(expect.arrayContaining(SHARED));
	}, 30_000);
});
