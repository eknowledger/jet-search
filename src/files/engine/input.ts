import { tokenize } from "../../engine/analyzer";
import type { FileReadResult } from "../readers/types";
import { type DocFileInput, type DocUnitInput, UnitKind } from "./segment";

/**
 * A file as the engine indexes it, from what a reader returned: the meta unit (name, folders, title and
 * the reader's own unit 0, such as an outline or slide titles), the properties unit (author, subject,
 * keywords: a name in an author field is not what the file is about) and one unit per page, tokenized
 * with the notes' analyzer. Pure.
 */

/** Terms indexed per file, at most: past this the rest of the file is left out. */
export const MAX_FILE_TERMS = 3_000_000;

/** A word broken at a line end ("exam-\nple") reads as the hyphenated word, which indexes both forms. */
export const dehyphenate = (text: string): string =>
	text.includes("-") ? text.replace(/(\p{L})-[ \t]*\r?\n[ \t]*(?=\p{L})/gu, "$1-") : text;

const terms = (text: string): string[] => tokenize(dehyphenate(text), { parts: true });

export type FileStat = { fileId: number; path: string; kind: number; mtime: number; size: number };

/** The file's name without its extension, and its folders, as words. */
export const nameWords = (path: string): string => {
	const parts = path.split("/");
	const file = parts.pop() ?? "";
	const dot = file.lastIndexOf(".");
	return `${dot > 0 ? file.slice(0, dot) : file} ${parts.join(" ")}`;
};

export const docInput = (file: FileStat, read: FileReadResult | null): DocFileInput => {
	const g = docInputSteps(file, read);
	for (;;) {
		const x = g.next();
		if (x.done) return x.value;
	}
};

/**
 * `docInput` in steps: it yields after each unit, so a worker can answer a query between the pages of
 * a long file (tokenizing 5 MB of text is tens of milliseconds).
 */
export const docInputSteps = function* (file: FileStat, read: FileReadResult | null): Generator<void, DocFileInput> {
	const m = read?.meta ?? {};
	const head = [nameWords(file.path), m.title];
	const extraProps: string[] = [];
	const units: DocUnitInput[] = [];
	const pages: DocUnitInput[] = [];
	let total = 0;
	let count = 0;
	for (const u of read?.units ?? []) {
		if (u.n === 0) {
			// A reader's unit 0: its own words name the file; its extra is the properties (author, publisher).
			head.push(u.text);
			if (u.extra) extraProps.push(u.extra);
			continue;
		}
		count = Math.max(count, u.n);
		if (total >= MAX_FILE_TERMS) continue;
		const t = terms(u.extra ? `${u.text}\n${u.extra}` : u.text);
		yield;
		if (!t.length) continue;
		const room = MAX_FILE_TERMS - total;
		pages.push({ n: u.n, kind: UnitKind.body, terms: t.length > room ? t.slice(0, room) : t });
		total += Math.min(room, t.length);
	}
	const meta = terms(head.filter((x): x is string => !!x).join("\n"));
	if (meta.length) units.push({ n: 0, kind: UnitKind.meta, terms: meta });
	const props = terms([m.author, m.subject, m.keywords, ...extraProps].filter((x): x is string => !!x).join("\n"));
	if (props.length) units.push({ n: 0, kind: UnitKind.props, terms: props });
	units.push(...pages);
	return {
		fileId: file.fileId,
		kind: file.kind,
		mtime: file.mtime,
		size: file.size,
		count: m.count ?? count,
		units,
	};
};
