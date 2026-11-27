import { type FileReader, type FileUnit, ReadError, type ReadFlag } from "../types";
import { result, textOf } from "./common";
import { parseJson } from "./json";
import { META_CHARS, windowUnits } from "./windows";

type Element = { type?: unknown; text?: unknown; originalText?: unknown; name?: unknown; isDeleted?: unknown };

type Item = { name?: unknown; status?: unknown; elements?: unknown };

/**
 * The element lists of a drawing (`elements`) or of a library: version 2 has `libraryItems`, each with a name
 * and its elements; version 1 has `library`, a list of element lists. Item names go with the frame names.
 */
const listsOf = (doc: Record<string, unknown>, names: string[]): unknown[][] | null => {
	if (Array.isArray(doc.elements)) return [doc.elements as unknown[]];
	if (Array.isArray(doc.libraryItems)) {
		const out: unknown[][] = [];
		for (const raw of doc.libraryItems as unknown[]) {
			if (!raw || typeof raw !== "object") continue;
			const it = raw as Item;
			if (typeof it.name === "string" && it.name.trim()) names.push(it.name.trim());
			if (Array.isArray(it.elements)) out.push(it.elements as unknown[]);
		}
		return out;
	}
	if (Array.isArray(doc.library)) return (doc.library as unknown[]).filter((l): l is unknown[] => Array.isArray(l));
	return null;
};

/**
 * Excalidraw drawings and libraries (`.excalidraw`, `.excalidrawlib`, JSON): the text of their text elements;
 * frame names and library item names go to the meta unit.
 */
export const excalidrawReader: FileReader = {
	id: "excalidraw",
	version: 1,
	exts: ["excalidraw", "excalidrawlib"],
	read(bytes, ctx) {
		const flags: ReadFlag[] = [];
		const doc = parseJson(textOf(bytes, ctx, flags)) as Record<string, unknown> | null;
		const frames: string[] = [];
		const lists = doc && typeof doc === "object" && !Array.isArray(doc) ? listsOf(doc, frames) : null;
		if (!lists) throw new ReadError("corrupt", "not an Excalidraw drawing");
		const texts: string[] = [];
		for (const list of lists)
			for (const raw of list) {
				if (!raw || typeof raw !== "object") continue;
				const e = raw as Element;
				if (e.isDeleted === true) continue;
				if (e.type === "text") {
					const t =
						typeof e.originalText === "string" ? e.originalText : typeof e.text === "string" ? e.text : "";
					if (t) texts.push(t);
				} else if (e.type === "frame" && typeof e.name === "string" && e.name) frames.push(e.name);
			}
		const units: FileUnit[] = windowUnits(texts.join("\n\n"), ctx, flags);
		// Once, in the meta unit, capped, and counted against the output limit with the text.
		const used = units.reduce((a, u) => a + u.text.length, 0);
		const head = frames.join("\n").slice(0, Math.max(0, Math.min(META_CHARS, ctx.limits.maxOutputChars - used)));
		if (head) units.unshift({ n: 0, label: Array.isArray(doc?.elements) ? "frames" : "items", text: head });
		return result("excalidraw", { meta: { count: units.filter((u) => u.n > 0).length }, units, flags });
	},
};
