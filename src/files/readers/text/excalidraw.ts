import { type FileReader, type FileUnit, ReadError, type ReadFlag } from "../types";
import { result, textOf } from "./common";
import { parseJson } from "./json";
import { META_CHARS, windowUnits } from "./windows";

type Element = { type?: unknown; text?: unknown; originalText?: unknown; name?: unknown; isDeleted?: unknown };

/** Excalidraw drawings (`.excalidraw`, JSON): the text of their text elements; frame names go to the meta unit. */
export const excalidrawReader: FileReader = {
	id: "excalidraw",
	version: 1,
	exts: ["excalidraw"],
	read(bytes, ctx) {
		const flags: ReadFlag[] = [];
		const doc = parseJson(textOf(bytes, ctx, flags)) as { elements?: unknown } | null;
		if (!doc || typeof doc !== "object" || !Array.isArray(doc.elements))
			throw new ReadError("corrupt", "not an Excalidraw drawing");
		const texts: string[] = [];
		const frames: string[] = [];
		for (const raw of doc.elements as unknown[]) {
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
		if (head) units.unshift({ n: 0, label: "frames", text: head });
		return result("excalidraw", { meta: { count: units.filter((u) => u.n > 0).length }, units, flags });
	},
};
