/**
 * Jupyter notebooks: the source of markdown and code cells and the text outputs (stream text, text/plain
 * results, error name and message, at most 4,000 characters per output). Images, HTML outputs and metadata are
 * left out. Consecutive cells are grouped into units of about a page; markdown headings go to unit 0.
 */

import { budgetFor } from "../common/budget";
import { guardSync, metaText, newDoc, UnitSink } from "../common/doc";
import type { FileReader } from "../types";
import { addGroups, decodeOrThrow, encodingFlags, finish } from "./text";

type Json = Record<string, unknown>;

const obj = (x: unknown): Json | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Json) : null);
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? (x as unknown[]) : []);

/** Notebook strings are a string or a list of lines. */
const joined = (x: unknown): string => {
	if (Array.isArray(x))
		return (x as unknown[])
			.map((v) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : ""))
			.join("");
	if (typeof x === "string") return x;
	return typeof x === "number" ? String(x) : "";
};

export type NotebookCell = { n: number; type: string; text: string };

/** The cells that carry text, numbered from 1 over all cells, and the markdown headings. */
export const notebookCells = (s: string, maxOutput = 4000): { cells: NotebookCell[]; headings: string[] } => {
	const nb = obj(JSON.parse(s) as unknown);
	if (!nb) throw new Error("not a notebook");
	const ws = obj(arr(nb.worksheets)[0]);
	const cells = Array.isArray(nb.cells) ? arr(nb.cells) : ws ? arr(ws.cells) : [];
	const out: NotebookCell[] = [];
	const headings: string[] = [];
	let i = 0;
	for (const raw of cells) {
		i++;
		const c = obj(raw) ?? {};
		let text = joined(c.source ?? c.input);
		const type = typeof c.cell_type === "string" ? c.cell_type : "";
		if (type === "code" && c.outputs)
			for (const ro of arr(c.outputs)) {
				const o = obj(ro) ?? {};
				const data = obj(o.data);
				const t = o.text
					? joined(o.text)
					: data?.["text/plain"]
						? joined(data["text/plain"])
						: o.ename
							? joined(o.ename) + ": " + joined(o.evalue)
							: "";
				if (t) text += "\n" + t.slice(0, maxOutput);
			}
		if (type === "markdown") for (const m of text.matchAll(/^#{1,3}\s+(.+)$/gm)) headings.push(m[1]!.trim());
		if (text.trim()) out.push({ n: i, type, text });
	}
	return { cells: out, headings };
};

/** Jupyter notebooks. */
export const ipynbReader: FileReader = {
	id: "ipynb",
	version: 1,
	exts: ["ipynb"],
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			budgetFor(ctx).check();
			const d = decodeOrThrow(bytes);
			const { cells, headings } = notebookCells(d.text);
			const sink = new UnitSink(ctx);
			const doc = newDoc("ipynb");
			doc.headings = headings;
			const mt = metaText(doc);
			if (mt.trim()) sink.add("properties", mt, undefined, 0);
			addGroups(sink, cells, (a, b) => (a === b ? `cell ${a.n}` : `cells ${a.n}-${b.n}`));
			return finish("ipynb", sink, encodingFlags(d));
		}),
};
