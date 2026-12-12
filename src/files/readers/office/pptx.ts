/**
 * PowerPoint (.pptx, .pptm, .ppsx, .ppsm, .potx, .potm). One unit per slide in presentation order, hidden
 * slides too: the slide text, alt text, SmartArt, charts and comments; the speaker notes as the unit's extra.
 * Slide titles also go to unit 0. Slide numbers are left out; the header, footer and date texts of slides and
 * notes pages come once each, in a last unit "headers and footers", instead of once per slide.
 */

import { guard, newDoc } from "../common/doc";
import { coreProps, extraProps, officeDocument, readRels, scanEntry } from "../common/parts";
import { attr } from "../common/xml";
import type { Zip } from "../common/zip";
import type { FileReader, FileReadResult, ReadContext } from "../types";
import {
	addSliced,
	embeddedTexts,
	finish,
	pictureText,
	readOfficeSource,
	readOfficeZip,
	startSink,
	pictureFileName,
} from "./zipkind";

/** Text of a SmartArt data part, a chart (titles and category labels in string caches) or a comments part. */
const auxText = async (zip: Zip, path: string): Promise<string> => {
	const en = zip.get(path);
	if (!en) return "";
	let o = "";
	let inT = false;
	let strc = 0;
	let inV = false;
	let inCT = false;
	await scanEntry(zip, en, {
		open(n, _a, sc) {
			if (n === "p:text") inCT = !sc;
			if (n === "a:t") inT = !sc;
			else if (n === "c:strCache") strc++;
			else if (n === "c:v") inV = !sc;
		},
		close(n) {
			if (n === "a:t") {
				inT = false;
				o += "\n";
			} else if (n === "c:strCache") strc--;
			else if (n === "c:v") inV = false;
			else if (n === "p:text") {
				inCT = false;
				o += "\n";
			}
		},
		text(t) {
			if (inT || inCT || (inV && strc > 0)) o += t;
		},
	});
	return o;
};

/** `hf`: the text of the header, footer and date placeholders (indexed once per file, not once per slide). */
type SlideText = { text: string; title: string; hidden: boolean; hf: string[] };

const slideText = async (zip: Zip, path: string): Promise<SlideText> => {
	const en = zip.get(path);
	if (!en) return { text: "", title: "", hidden: false, hf: [] };
	let skipAc = 0;
	const alts: string[] = [];
	let text = "";
	let inT = false;
	let skipFld = 0;
	let para = "";
	let title = "";
	/** true: a title placeholder; null: slide number, date, footer or header (not slide text). */
	let phTitle: boolean | null = false;
	/** In a date, footer or header placeholder: its text goes to `hf`. */
	let phHf = false;
	const hf: string[] = [];
	let hidden = false;
	await scanEntry(zip, en, {
		open(n, a, sc) {
			if (skipAc) {
				skipAc++;
				return;
			}
			if (n === "mc:Fallback") {
				skipAc = 1;
				return;
			}
			switch (n) {
				case "p:cNvPr": {
					const d = attr(a, "descr");
					const t = attr(a, "title");
					if (d && !pictureFileName(d)) alts.push(d);
					if (t && !pictureFileName(t)) alts.push(t);
					break;
				}
				case "p:sld":
					if (attr(a, "show") === "0") hidden = true;
					break;
				case "p:sp":
				case "p:graphicFrame":
				case "p:grpSp":
				case "p:pic":
				case "p:cxnSp":
					phTitle = false;
					phHf = false;
					break;
				case "p:ph": {
					const t = attr(a, "type");
					if (t === "title" || t === "ctrTitle") phTitle = true;
					else if (t === "sldNum" || t === "dt" || t === "ftr" || t === "hdr") {
						phTitle = null;
						phHf = t !== "sldNum";
					}
					break;
				}
				case "a:t":
				case "m:t": // the text of an equation
					inT = !sc;
					break;
				case "a:br":
					para += "\n";
					break;
				case "a:fld":
					if (/slidenum/i.test(attr(a, "type") ?? "")) skipFld = 1;
					break;
			}
		},
		close(n) {
			if (skipAc) {
				skipAc--;
				return;
			}
			switch (n) {
				case "a:t":
				case "m:t":
					inT = false;
					break;
				case "p:sp":
					phTitle = false;
					phHf = false;
					break;
				case "a:fld":
					skipFld = 0;
					break;
				case "a:p":
					if (phTitle === true && !title && para.trim()) title = para.trim();
					if (phTitle !== null) text += para + "\n";
					else if (phHf && para.trim()) hf.push(para.trim());
					para = "";
					break;
				case "a:tc":
					para += "\t";
					break;
			}
		},
		text(t) {
			if (inT && !skipFld) para += t;
		},
	});
	return { text: alts.length ? text + alts.join("\n") + "\n" : text, title, hidden, hf };
};

const MASTER_PART =
	/^ppt\/(slideMasters\/slideMaster|slideLayouts\/slideLayout|notesMasters\/notesMaster|handoutMasters\/handoutMaster)\d+\.xml$/;

/**
 * Free text on slide masters, layouts and the notes and handout masters (a text box that is no placeholder: an
 * organisation's name, a copyright line), and the text of their header, footer and date placeholders, each
 * distinct paragraph once. Placeholder prompts ("Click to edit") are left out.
 */
const masterText = async (zip: Zip, skip: ReadonlySet<string>): Promise<string> => {
	const seen = new Set<string>();
	for (const [name, en] of zip.entries) {
		if (!MASTER_PART.test(name)) continue;
		let inSp = false;
		let hasPh = false;
		let inT = false;
		let para = "";
		let paras: string[] = [];
		await scanEntry(zip, en, {
			open(n, a, sc) {
				if (n === "p:sp") {
					inSp = !sc;
					hasPh = false;
					paras = [];
				} else if (n === "p:ph" && inSp) {
					const t = attr(a, "type");
					hasPh = t !== "dt" && t !== "ftr" && t !== "hdr"; // header, footer and date texts are kept
				} else if (n === "a:t") inT = !sc;
			},
			close(n) {
				if (n === "a:t") inT = false;
				else if (n === "a:p" && inSp) {
					if (para.trim()) paras.push(para.trim());
					para = "";
				} else if (n === "p:sp") {
					if (inSp && !hasPh) for (const x of paras) if (!skip.has(x)) seen.add(x);
					inSp = false;
				}
			},
			text(t) {
				if (inT && inSp) para += t;
			},
		});
	}
	return [...seen].join("\n");
};

export const pptxFromZip = async (zip: Zip, ctx: ReadContext): Promise<FileReadResult> => {
	const doc = newDoc("pptx");
	doc.meta = await coreProps(zip);
	const pres = await officeDocument(zip, "ppt/presentation.xml");
	const rels = await readRels(zip, pres);
	const presEntry = zip.get(pres);
	if (!presEntry) throw new Error("no presentation part");
	const order: (string | undefined)[] = [];
	await scanEntry(zip, presEntry, {
		open(n, a) {
			if (n === "p:sldId") order.push(attr(a, "r:id"));
		},
	});
	let k = 0;
	const headFoot = new Set<string>();
	for (const rid of order) {
		const rel = rid === undefined ? undefined : rels.get(rid);
		if (!rel) continue;
		k++;
		const { text, title, hidden, hf } = await slideText(zip, rel.target);
		for (const x of hf) headFoot.add(x);
		// notes, SmartArt, charts, comments
		let notes = "";
		let aux = "";
		const srels = await readRels(zip, rel.target);
		for (const r of srels.values()) {
			if (r.type.endsWith("/notesSlide")) {
				const ns = await slideText(zip, r.target);
				notes = ns.text;
				for (const x of ns.hf) headFoot.add(x);
			} else if (r.type.endsWith("/diagramData") || r.type.endsWith("/chart"))
				aux += await auxText(zip, r.target);
			else if (r.type.endsWith("/comments")) aux += await auxText(zip, r.target);
		}
		doc.units.push({
			ref: "slide " + String(k),
			text: aux ? text + aux : text,
			hidden,
			...(title ? { label: title } : {}),
			...(notes.trim() ? { notes } : {}),
		});
	}
	const titles = doc.units.map((u) => u.label).filter((x): x is string => !!x);
	const sink = startSink(doc, ctx, [...titles, ...(await extraProps(zip))]);
	k = 0;
	for (const u of doc.units) {
		k++;
		if (!u.text.trim() && !u.notes) continue;
		const label = u.label ? `slide ${k}: ${u.label}` : `slide ${k}`;
		if (!sink.add(label, u.text, u.notes, k)) break;
	}
	// the header, footer and date texts of slides and notes pages, each distinct text once
	if (headFoot.size && !sink.full) sink.add("headers and footers", [...headFoot].join("\n"), undefined, k + 1);
	const master = await masterText(zip, headFoot);
	if (master && !sink.full) addSliced(sink, "master slides", master);
	for (const [name, text] of await embeddedTexts(zip, ctx)) if (!addSliced(sink, "embedded " + name, text)) break;
	const pictures = await pictureText(zip, ctx);
	if (pictures && !sink.full) addSliced(sink, "text in pictures", pictures);
	return finish(doc, sink, "pptx", doc.units.length);
};

export const pptxReader: FileReader = {
	id: "pptx",
	version: 3,
	exts: ["pptx", "pptm", "ppsx", "ppsm", "potx", "potm"],
	read: (bytes, ctx) => guard(bytes, ctx, () => readOfficeZip(bytes, ctx)),
	readSource: (src, ctx) => readOfficeSource(src, ctx),
};
