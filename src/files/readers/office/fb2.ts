/**
 * FictionBook 2: one XML file, often in windows-1251. Paragraphs, titles, sections and verse lines end a line;
 * `<binary>` holds base64 images and is never indexed.
 */

import { budgetFor } from "../common/budget";
import { guardSync, newDoc, toResult } from "../common/doc";
import { XmlScanner } from "../common/xml";
import { sniffXmlEncoding } from "../common/zip";
import type { FileReader } from "../types";

export const fb2Text = (u8: Uint8Array): string => {
	let skip = 0;
	let text = "";
	const sc = new XmlScanner({
		open(n, _a, s) {
			if (skip) {
				if (!s) skip++;
				return;
			}
			if (n === "binary") {
				if (!s) skip = 1;
				return;
			}
			if (n === "p" || n === "title" || n === "section" || n === "v" || n === "empty-line") text += "\n";
		},
		close(n) {
			if (skip) {
				skip--;
				return;
			}
			if (n === "p" || n === "title" || n === "section") text += "\n";
		},
		text(t) {
			if (!skip) text += t;
		},
	});
	sc.write(new TextDecoder(sniffXmlEncoding(u8)).decode(u8));
	sc.end();
	return text;
};

/** FictionBook: the book as one unit, cut into slices. */
export const fb2Reader: FileReader = {
	id: "fb2",
	version: 1,
	exts: ["fb2"],
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			budgetFor(ctx).check();
			const doc = newDoc("fb2");
			doc.units.push({ ref: "book", text: fb2Text(bytes) });
			return toResult(doc, ctx, "fb2", { slice: true, label: () => "book" });
		}),
};
