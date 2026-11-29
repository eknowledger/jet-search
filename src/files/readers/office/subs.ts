/**
 * SubRip (.srt) and WebVTT (.vtt) subtitles: the text of every cue, tags and styling codes removed, one line per
 * cue, with the start time of each cue. Cues are grouped into units of at most a page and ten seconds, labelled
 * by the time of their first cue.
 */

import { budgetFor } from "../common/budget";
import { guardSync, SLICE_CHARS, UnitSink } from "../common/doc";
import type { FileReader } from "../types";
import { decodeOrThrow, encodingFlags, finish } from "./text";

// hours have at most three digits: an open digit run before the ":" would make long digit lines quadratic
/**
 * The markup subtitles use: SubRip and WebVTT tags (i, b, u, s, font, c, v, lang, ruby, rt, span), WebVTT cue
 * timestamps, ASS/SSA codes in braces. Only these are removed: other text in angle brackets is subtitle text
 * ("<Theme song>"). Bounded and unable to span another bracket, so long runs of "<" stay linear.
 */
const TAGS =
	/<\/?(?:i|b|u|s|font|c|v|lang|ruby|rt|span)(?:[ .\t][^<>]{0,500})?>|<\d{1,2}(?::\d{2}){1,2}[.,]\d{3}>|\{\\[^{}]{0,500}\}/gi;

const TS = /(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{3})\s*-->/;

/** `notes`: WebVTT comments, the title after WEBVTT and named cue identifiers. */
export type SubsText = { text: string; off: Uint32Array; t: Uint32Array; notes: string[] };

/** The cue texts joined by "\n", with the offset and start time (ms) of each cue. */
export const extractSubs = (s: string): SubsText => {
	let text = "";
	const off: number[] = [];
	const t: number[] = [];
	let cueStart: number | null = null;
	let buf: string[] = [];
	const flush = (): void => {
		if (cueStart !== null && buf.length) {
			if (text) text += "\n";
			off.push(text.length);
			t.push(cueStart);
			text += buf.join(" ").replace(TAGS, "").replace(/\s+/g, " ").trim();
		}
		cueStart = null;
		buf = [];
	};
	// WebVTT comments (NOTE blocks), the title after WEBVTT and named cue identifiers: not cue text, kept apart
	const notes: string[] = [];
	let first = true; // the next line starts a block
	let inNote = false;
	let skipBlock = false; // a STYLE or REGION block
	let pending: string | null = null; // the first line of a block, until it shows to be a cue identifier
	for (const line of s.split(/\r?\n/)) {
		const m = TS.exec(line);
		if (m) {
			flush();
			if (pending !== null && !/^\d+$/.test(pending.trim())) notes.push(pending.trim());
			pending = null;
			first = false;
			cueStart = (+(m[1] ?? 0) * 3600 + +m[2]! * 60 + +m[3]!) * 1000 + +m[4]!;
			continue;
		}
		if (line.trim() === "") {
			flush();
			first = true;
			inNote = false;
			skipBlock = false;
			pending = null;
			continue;
		}
		if (first) {
			first = false;
			if (/^NOTE(\s|$)/.test(line)) {
				inNote = true;
				if (line.slice(4).trim()) notes.push(line.slice(4).trim());
				continue;
			}
			if (/^WEBVTT(\s|$)/.test(line)) {
				if (line.slice(6).trim())
					notes.push(
						line
							.slice(6)
							.replace(/^\s*-?\s*/, "")
							.trim(),
					);
				skipBlock = true; // header settings follow
				continue;
			}
			if (/^(STYLE|REGION)\s*$/.test(line)) {
				skipBlock = true;
				continue;
			}
			if (cueStart === null) {
				pending = line;
				continue;
			}
		}
		if (inNote) notes.push(line.trim());
		else if (!skipBlock && cueStart !== null) buf.push(line);
	}
	flush();
	return { text, off: Uint32Array.from(off), t: Uint32Array.from(t), notes };
};

/** The longest stretch of time one unit holds: its label, the time of its first cue, is at most this far from a line. */
const UNIT_SPAN_MS = 10_000;

const p2 = (n: number): string => (n < 10 ? "0" : "") + String(n);

/** Milliseconds as "hh:mm:ss". */
export const clock = (ms: number): string => {
	const s = Math.floor(ms / 1000);
	return `${p2(Math.floor(s / 3600))}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}`;
};

/** Subtitles. */
export const subsReader: FileReader = {
	id: "subtitles",
	version: 2,
	exts: ["srt", "vtt"],
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			budgetFor(ctx).check();
			const d = decodeOrThrow(bytes);
			const r = extractSubs(d.text.replace(/^\uFEFF/, ""));
			const sink = new UnitSink(ctx);
			const n = r.off.length;
			let k0 = 0;
			for (let k = 1; k <= n; k++) {
				const end = k < n ? r.off[k]! - 1 : r.text.length;
				const nextEnd = k < n ? (k + 1 < n ? r.off[k + 1]! - 1 : r.text.length) : 0;
				// close the unit at cue k when adding the next cue would pass a page, or when the next cue starts well after
				// the unit's first: a line found is then shown with a time near its own
				if (k === n || nextEnd - r.off[k0]! > SLICE_CHARS || r.t[k]! - r.t[k0]! >= UNIT_SPAN_MS) {
					const label = `from ${clock(r.t[k0]!)}`;
					const text = r.text.slice(r.off[k0], end);
					if (!sink.addSliced(label, text, (j) => (j === 1 ? label : `${label}, part ${j}`))) break;
					k0 = k;
				}
			}
			if (r.notes.length && !sink.full)
				sink.addSliced("notes and cue names", r.notes.join("\n"), (j) =>
					j === 1 ? "notes and cue names" : `notes and cue names, part ${j}`,
				);
			return finish("subtitles", sink, encodingFlags(d));
		}),
};
