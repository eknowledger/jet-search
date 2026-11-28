/** Bytes to the text of every page, with a kind, a quality score and the limits that stopped the read. */
import { errText, PdfDoc, type DocOptions, usePdfFonts } from "./doc";
import { PDF_FONTS } from "./fonts";
import { Stream, type PdfDict, type PdfObj } from "./lexer";
import { pageQuality } from "./quality";
import type { ByteSource } from "./source";
import { DEFGS, interpret, joinLines, layout, PageText, setLayout, type InterpState } from "./text";

// Reading text needs the font tables; the document gets them from here (doc.ts carries none).
usePdfFonts(PDF_FONTS);

export type PageKind = "text" | "scan-text" | "scan-notext" | "vector-notext" | "unsupported-font" | "blank" | "error";

export type PageOut = {
	text: string;
	kind: PageKind;
	chars: number;
	/** Words broken at a line end, joined ("ab-" + "sorption" = "absorption"), for the index. */
	joins?: string[];
	/** Per line: [offset in text, x, y, width, font size]. Only with `positions`. */
	lines?: number[][];
	unsup?: number;
	/** Quality from 0 (glyph soup) to 1 (clean). */
	q?: number;
	/** [glyphs, empty glyphs, guessed glyphs, legacy-font glyphs] */
	gl?: number[];
	flags?: string[];
	truncated?: boolean;
	err?: string;
};

export type ExtractOptions = Partial<DocOptions> & {
	/** Word space in em for left-to-right text. */
	gap?: number;
	dehyphenate?: boolean;
	maxPages?: number;
	/** Time budget from the start of the call, in ms; 0 = none. */
	timeBudgetMs?: number;
	positions?: boolean;
	/** Called after every page; returning false stops the read. */
	onPage?: (page: PageOut, index: number) => boolean | void;
};

export type ExtractStats = {
	rebuilt: boolean;
	warn: string[];
	enc: { method: string; ok: boolean; unsup?: string } | null;
	passwordRequired: boolean;
	limited: string | null;
	pageCount: number;
	errors: number;
	blocked?: boolean;
	aborted?: boolean;
	truncatedAt?: number;
	counts?: Record<string, number>;
	fontErrors?: number;
	fontErr1?: string;
};

export type ExtractResult = { pages: PageOut[]; stats: ExtractStats; ms: number; doc: PdfDoc };

export const extractPages = (bytes: Uint8Array | ByteSource, opts: ExtractOptions = {}): ExtractResult => {
	const t0 = performance.now();
	const o = Object.assign(
		{ gap: 0.12, dehyphenate: false, skipArtifacts: false, maxPages: 100000, timeBudgetMs: 0, positions: false },
		opts,
	);
	const deadline = o.deadline || (o.timeBudgetMs ? t0 + o.timeBudgetMs : 0);
	const lim: Partial<DocOptions> = {};
	for (const k of [
		"guessUnmapped",
		"maxPageBytes",
		"maxDocBytes",
		"maxCMapEntries",
		"maxWidths",
		"maxStream",
		"maxTotalDecoded",
		"maxDocCMapEntries",
		"maxDocWidths",
		"rangeWindow",
		"rangeChunk",
	] as const)
		if (o[k] !== undefined) (lim as Record<string, unknown>)[k] = o[k];
	const doc = new PdfDoc(bytes, Object.assign({ thr: o.thr, skipArtifacts: o.skipArtifacts, deadline }, lim));
	setLayout(o.gap, doc.cnt);
	const list = doc.pageList();
	const pages: PageOut[] = [];
	const stats: ExtractStats = {
		rebuilt: doc.rebuilt,
		warn: doc.warn,
		enc: doc.enc ? { method: doc.enc.method, ok: doc.enc.ok, unsup: doc.enc.unsupported } : null,
		passwordRequired: !!(doc.enc && !doc.enc.ok && !doc.enc.unsupported),
		limited: null,
		pageCount: list.length,
		errors: 0,
	};
	if (doc.enc && !doc.enc.ok) {
		stats.blocked = true;
		return { pages, stats, ms: performance.now() - t0, doc };
	}
	for (let i = 0; i < Math.min(list.length, o.maxPages); i++) {
		const { dict, inh } = list[i]!;
		const pt = new PageText();
		try {
			const contents = doc.get(dict.Contents);
			const parts: Stream[] = [];
			if (contents instanceof Stream) parts.push(contents);
			else if (Array.isArray(contents))
				for (const c of contents) {
					const s = doc.get(c);
					if (s instanceof Stream) parts.push(s);
				}
			// page content is used once: decoded for this page only (a part named twice is decoded once), not kept
			let total = 0;
			const bufs: Uint8Array[] = [];
			const local = new Map<number, Uint8Array>();
			for (const s of parts) {
				const d = doc.decodeCounted(s, pt, false, local);
				bufs.push(d);
				total += d.length + 1;
				if (pt.truncated) break;
			}
			let data = bufs.length === 1 ? bufs[0]! : null;
			if (!data) {
				data = new Uint8Array(total);
				let q = 0;
				for (const d of bufs) {
					data.set(d, q);
					q += d.length;
					data[q++] = 10;
				}
			}
			local.clear();
			const res = (doc.get(dict.Resources || inh.Resources) || {}) as PdfDict;
			const st: InterpState = { gs: DEFGS(), stack: [], pendingBreak: false };
			interpret(doc, data, res, st.gs.ctm, pt, 0, st);
			const mb = (doc.get(inh.MediaBox) || [0, 0, 612, 792]) as PdfObj[];
			const area =
				Math.abs(
					((doc.get(mb[2]) as number) - (doc.get(mb[0]) as number)) *
						((doc.get(mb[3]) as number) - (doc.get(mb[1]) as number)),
				) || 612 * 792;
			const lines = layout(pt, doc.opts.deadline);
			const j = joinLines(lines, o);
			let kind: PageKind = "text";
			const cov = pt.imageCover / area;
			if (j.text.replace(/\s/g, "").length < 10)
				kind =
					cov > 0.3
						? "scan-notext"
						: pt.pathOps > 200
							? "vector-notext"
							: pt.unsupportedFont
								? "unsupported-font"
								: "blank";
			else if (cov > 0.5) kind = "scan-text";
			const pg: PageOut = { text: j.text, kind, chars: j.text.length };
			if (j.joins.length) pg.joins = j.joins;
			if (o.positions)
				pg.lines = lines.map((l, k) => [
					j.offs[k]! | 0,
					Math.round(l.x),
					Math.round(l.y),
					Math.round(l.x1 - l.x),
					Math.round(l.fs),
				]);
			if (pt.guessed) doc.cnt.guessedGlyphs = (doc.cnt.guessedGlyphs || 0) + pt.guessed;
			pg.unsup = pt.unsupportedChars;
			const ql = pageQuality(j.text, {
				glyphs: pt.glyphs,
				emptyGlyphs: pt.emptyGlyphs,
				guessed: pt.guessed,
				legacyFonts: pt.glyphs >= 20 && pt.legacyGlyphs / pt.glyphs > 0.3,
			});
			pg.q = ql.q;
			pg.gl = [pt.glyphs, pt.emptyGlyphs, pt.guessed, pt.legacyGlyphs];
			if (ql.flags.length) pg.flags = ql.flags;
			if (pt.truncated) pg.truncated = true;
			pages.push(pg);
			// the caller may stop after any page (first text, a page budget)
			if (o.onPage && o.onPage(pg, i) === false) {
				stats.aborted = true;
				break;
			}
		} catch (e) {
			stats.errors++;
			pages.push({ text: "", kind: "error", chars: 0, err: errText(e) });
		}
		if (deadline && performance.now() > deadline) {
			stats.truncatedAt = i + 1;
			break;
		}
	}
	stats.counts = doc.cnt;
	stats.limited = doc.limited;
	if (doc.fontErrors) {
		stats.fontErrors = doc.fontErrors;
		stats.fontErr1 = doc.fontErr1;
	}
	return { pages, stats, ms: performance.now() - t0, doc };
};
