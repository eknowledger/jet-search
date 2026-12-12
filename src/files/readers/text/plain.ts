import type { FileReader } from "../types";
import { result, textOf } from "./common";
import { windowUnits } from "./windows";

/** Plain text and text markup other than notes: windows of the text, labelled by their lines. */
export const plainTextReader: FileReader = {
	id: "text",
	version: 1,
	exts: [
		"txt",
		"text",
		"log",
		"markdown",
		"mdown",
		"mkd",
		"mdx",
		"rst",
		"org",
		"adoc",
		"asciidoc",
		"textile",
		"wiki",
		"nfo",
	],
	read(bytes, ctx) {
		const flags: ReturnType<typeof result>["flags"] = [];
		const text = textOf(bytes, ctx, flags);
		const units = windowUnits(text, ctx, flags);
		return result("text", { meta: { count: units.length }, units, flags });
	},
};
