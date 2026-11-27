import { type FileReader, type FileUnit, ReadError, type ReadFlag } from "../types";
import { result, textOf } from "./common";
import { parseJson } from "./json";
import { META_CHARS, windowUnits } from "./windows";

type CanvasNode = {
	type?: unknown;
	text?: unknown;
	file?: unknown;
	url?: unknown;
	label?: unknown;
	x?: unknown;
	y?: unknown;
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * Obsidian canvas files: the text of the cards in reading order (top to bottom, then left to right),
 * the names of embedded files, links and edge labels; group labels go to the meta unit.
 */
export const canvasReader: FileReader = {
	id: "canvas",
	version: 1,
	exts: ["canvas"],
	read(bytes, ctx) {
		const flags: ReadFlag[] = [];
		const doc = parseJson(textOf(bytes, ctx, flags)) as { nodes?: unknown; edges?: unknown } | null;
		if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new ReadError("corrupt", "not a canvas");
		const nodes = (Array.isArray(doc.nodes) ? doc.nodes : []).filter(
			(n): n is CanvasNode => !!n && typeof n === "object",
		);
		const edges = Array.isArray(doc.edges) ? (doc.edges as Array<{ label?: unknown } | null>) : [];
		nodes.sort((a, b) => num(a.y) - num(b.y) || num(a.x) - num(b.x));
		const groups: string[] = [];
		const parts: string[] = [];
		for (const n of nodes) {
			if (n.type === "group") {
				if (str(n.label)) groups.push(str(n.label));
			} else if (n.type === "text") parts.push(str(n.text));
			else if (n.type === "file") parts.push(str(n.file).split("/").pop() ?? "");
			else if (n.type === "link") parts.push(str(n.url));
		}
		for (const e of edges) if (e && str(e.label)) parts.push(str(e.label));
		const units: FileUnit[] = windowUnits(parts.filter(Boolean).join("\n\n"), ctx, flags);
		// Once, in the meta unit, capped, and counted against the output limit with the text.
		const used = units.reduce((a, u) => a + u.text.length, 0);
		const head = groups.join("\n").slice(0, Math.max(0, Math.min(META_CHARS, ctx.limits.maxOutputChars - used)));
		if (head) units.unshift({ n: 0, label: "groups", text: head });
		return result("canvas", { meta: { count: units.filter((u) => u.n > 0).length }, units, flags });
	},
};
