/**
 * PowerPoint (.pptx, .pptm, .ppsx, .ppsm, .potx, .potm). One unit per slide in presentation order, hidden
 * slides too: the slide text (slide numbers, dates, footers and headers placeholders left out), alt text,
 * SmartArt, charts and comments; the speaker notes as the unit's extra. Slide titles also go to unit 0.
 */

import { guard, newDoc } from "../common/doc";
import { coreProps, officeDocument, readRels, scanEntry } from "../common/parts";
import { attr } from "../common/xml";
import type { Zip } from "../common/zip";
import type { FileReader, FileReadResult, ReadContext } from "../types";
import { finish, readOfficeZip, startSink } from "./zipkind";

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

type SlideText = { text: string; title: string; hidden: boolean };

const slideText = async (zip: Zip, path: string): Promise<SlideText> => {
	const en = zip.get(path);
	if (!en) return { text: "", title: "", hidden: false };
	let skipAc = 0;
	const alts: string[] = [];
	let text = "";
	let inT = false;
	let skipFld = 0;
	let para = "";
	let title = "";
	/** true: a title placeholder; null: slide number, date, footer or header (left out). */
	let phTitle: boolean | null = false;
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
					if (d) alts.push(d);
					if (t) alts.push(t);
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
					break;
				case "p:ph": {
					const t = attr(a, "type");
					if (t === "title" || t === "ctrTitle") phTitle = true;
					else if (t === "sldNum" || t === "dt" || t === "ftr" || t === "hdr") phTitle = null;
					break;
				}
				case "a:t":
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
					inT = false;
					break;
				case "p:sp":
					phTitle = false;
					break;
				case "a:fld":
					skipFld = 0;
					break;
				case "a:p":
					if (phTitle === true && !title && para.trim()) title = para.trim();
					if (phTitle !== null) text += para + "\n";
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
	return { text: alts.length ? text + alts.join("\n") + "\n" : text, title, hidden };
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
	for (const rid of order) {
		const rel = rid === undefined ? undefined : rels.get(rid);
		if (!rel) continue;
		k++;
		const { text, title, hidden } = await slideText(zip, rel.target);
		// notes, SmartArt, charts, comments
		let notes = "";
		let aux = "";
		const srels = await readRels(zip, rel.target);
		for (const r of srels.values()) {
			if (r.type.endsWith("/notesSlide")) notes = (await slideText(zip, r.target)).text;
			else if (r.type.endsWith("/diagramData") || r.type.endsWith("/chart")) aux += await auxText(zip, r.target);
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
	const sink = startSink(doc, ctx, titles);
	k = 0;
	for (const u of doc.units) {
		k++;
		if (!u.text.trim() && !u.notes) continue;
		const label = u.label ? `slide ${k}: ${u.label}` : `slide ${k}`;
		if (!sink.add(label, u.text, u.notes, k)) break;
	}
	return finish(doc, sink, "pptx", doc.units.length);
};

export const pptxReader: FileReader = {
	id: "pptx",
	version: 1,
	exts: ["pptx", "pptm", "ppsx", "ppsm", "potx", "potm"],
	read: (bytes, ctx) => guard(bytes, ctx, () => readOfficeZip(bytes, ctx)),
};
