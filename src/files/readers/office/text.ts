/**
 * Plain text and TeX sources: the bytes decoded by the shared encoding order (byte-order mark, UTF-8, declared
 * charset, detector) and indexed as they are, cut into slices labelled by their line numbers. Also the helpers
 * the record-like readers share to group small items (rows, cues, cells, entries) into units of about a page.
 */

import { budgetFor } from "../common/budget";
import { guardSync, SLICE_CHARS, sliceText, UnitSink } from "../common/doc";
import { decodeFile, wasDetected, type Decoded } from "../enc/encoding";
import type { FileReader, FileReadResult, ReadContext, ReadFlag } from "../types";

/** The slices of a text with the offset where each starts in it. */
export const slicesWithOffsets = (text: string, max = SLICE_CHARS): { text: string; start: number }[] => {
	const parts = sliceText(text, max);
	const out: { text: string; start: number }[] = [];
	let pos = 0;
	for (let k = 0; k < parts.length; k++) {
		const p = parts[k]!;
		out.push({ text: p, start: pos });
		pos += p.length;
		const next = parts[k + 1];
		if (next !== undefined && !text.startsWith(next, pos)) pos++; // the cut dropped one separator
	}
	return out;
};

const countLines = (s: string, from: number, to: number): number => {
	let n = 0;
	for (let i = s.indexOf("\n", from); i >= 0 && i < to; i = s.indexOf("\n", i + 1)) n++;
	return n;
};

/** Adds a text cut into slices labelled "lines a-b" (one slice: `single`). False once the sink is full. */
export const addByLines = (sink: UnitSink, text: string, single: string): boolean => {
	const parts = slicesWithOffsets(text);
	if (parts.length === 1) return sink.add(single, text);
	let line = 1;
	let at = 0;
	for (const p of parts) {
		line += countLines(text, at, p.start);
		const last = line + countLines(text, p.start, p.start + p.text.length);
		if (!sink.add(`lines ${line}-${last}`, p.text)) return false;
		at = p.start;
	}
	return true;
};

export type Item = { text: string };

/**
 * Groups consecutive items into units of at most `max` characters (joined by "\n"); an item longer than that is
 * a group of its own (the caller slices it). Returns [first, last] index pairs.
 */
export const groupItems = (items: readonly Item[], max = SLICE_CHARS): [number, number][] => {
	const out: [number, number][] = [];
	let start = -1;
	let len = 0;
	for (let i = 0; i < items.length; i++) {
		const l = items[i]!.text.length;
		if (start >= 0 && len + 1 + l > max) {
			out.push([start, i - 1]);
			start = -1;
		}
		if (start < 0) {
			start = i;
			len = l;
		} else len += 1 + l;
	}
	if (start >= 0) out.push([start, items.length - 1]);
	return out;
};

/** Adds items grouped by `groupItems`, each group labelled by `label(first, last)`; long single items are sliced. */
export const addGroups = <T extends Item>(
	sink: UnitSink,
	items: readonly T[],
	label: (first: T, last: T) => string,
): boolean => {
	for (const [a, b] of groupItems(items)) {
		const l = label(items[a]!, items[b]!);
		const text = items
			.slice(a, b + 1)
			.map((x) => x.text)
			.join("\n");
		if (!sink.addSliced(l, text, (k) => (k === 1 ? l : `${l}, part ${k}`))) return false;
	}
	return true;
};

/** Decodes a text file or throws (binary bytes are "corrupt" for a text reader). */
export const decodeOrThrow = (bytes: Uint8Array): Decoded => {
	const d = decodeFile(bytes);
	if (!d) throw new Error("binary");
	return d;
};

export const encodingFlags = (d: Decoded): ReadFlag[] => (wasDetected(d.how) ? ["encoding-detected"] : []);

export const finish = (kind: string, sink: UnitSink, flags: ReadFlag[], extra: ReadFlag[] = []): FileReadResult => {
	const all = [...flags, ...extra];
	if (sink.truncated) all.push("truncated");
	return { kind, meta: {}, units: sink.units, flags: [...new Set(all)] };
};

const readPlain = (kind: string) => (bytes: Uint8Array, ctx: ReadContext) =>
	guardSync(bytes, ctx, () => {
		budgetFor(ctx).check();
		const d = decodeOrThrow(bytes);
		const sink = new UnitSink(ctx);
		if (d.text) addByLines(sink, d.text, "text");
		return finish(kind, sink, encodingFlags(d));
	});

/** Plain text files. */
export const textReader: FileReader = {
	id: "text",
	version: 1,
	exts: ["txt", "text"],
	read: readPlain("text"),
};

/** TeX and LaTeX sources, indexed as text (commands included). */
export const texReader: FileReader = {
	id: "tex",
	version: 1,
	exts: ["tex", "ltx", "sty", "cls"],
	read: readPlain("tex"),
};
