/**
 * Word (.docx, .docm, .dotx, .dotm). Units are pages, from the page marks Word leaves (lastRenderedPageBreak)
 * or hard page breaks; without them one "document" unit, cut into slices. Then footnotes, endnotes, comments,
 * headers and footers (each part once, not per page), SmartArt, charts and alt text. Deleted tracked text
 * (w:delText) is never read; inserted tracked text is.
 */

import { CapError, guard, isCap, newDoc } from "../common/doc";
import { FlatText } from "../common/flat";
import { coreProps, extraProps, officeDocument, scanEntry } from "../common/parts";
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

const EXTRA_PARTS: [RegExp, string][] = [
	[/^word\/(header|footer)\d*\.xml$/, "headers and footers"],
	[/^word\/diagrams\/data\d*\.xml$/, "diagrams"],
	[/^word\/charts\/chart\d*\.xml$/, "charts"],
];

export const docxFromZip = async (zip: Zip, ctx: ReadContext): Promise<FileReadResult> => {
	const doc = newDoc("docx");
	const maxChars = ctx.limits.maxOutputChars;
	const main = await officeDocument(zip, "word/document.xml");
	doc.meta = await coreProps(zip);
	const pages = [""];
	// The page so far, in flat pieces: a long document is hundreds of thousands of runs.
	const cur = new FlatText();
	let inT = false;
	let skip = 0;
	let para = "";
	let paraHeading = false;
	const altTexts: string[] = [];
	let sawLRPB = false;
	let size = 0;
	const flushPara = (): void => {
		cur.push(para);
		cur.push("\n");
		if (paraHeading && para.trim()) doc.headings.push(para.trim());
		para = "";
		paraHeading = false;
	};
	const brk = (): void => {
		pages.push(cur.take());
	};
	const mainEntry = zip.get(main);
	if (!mainEntry) throw new Error("no main document part");
	try {
		await scanEntry(zip, mainEntry, {
			open(n, a, sc) {
				if (skip) {
					skip++;
					return;
				}
				switch (n) {
					case "w:t":
					case "m:t":
						inT = !sc;
						break;
					case "wp:docPr": {
						const d = attr(a, "descr");
						const t = attr(a, "title");
						if (d && !pictureFileName(d)) altTexts.push(d);
						if (t && !pictureFileName(t)) altTexts.push(t);
						break;
					}
					case "w:tab":
						para += "\t";
						break;
					case "w:br":
					case "w:cr":
						if (n === "w:br" && attr(a, "w:type") === "page") {
							if (!sawLRPB) {
								para += "\n";
								flushPara();
								brk();
							} else para += "\n";
						} else para += "\n";
						break;
					case "w:lastRenderedPageBreak":
						if (cur.length || para) {
							sawLRPB = true; // a page boundary inside a paragraph
							cur.push(para);
							para = "";
							brk();
						}
						break;
					case "w:noBreakHyphen":
						para += "-";
						break;
					case "w:pStyle": {
						const v = attr(a, "w:val");
						if (v && /^(Heading\d|Title$|Titre\d)/i.test(v)) paraHeading = true;
						break;
					}
					case "mc:Fallback":
						skip = 1;
						break;
				}
			},
			close(n) {
				if (skip) {
					skip--;
					return;
				}
				switch (n) {
					case "w:t":
					case "m:t":
						inT = false;
						break;
					case "m:oMath":
						para += " ";
						break;
					case "w:p":
						flushPara();
						break;
					case "w:tc":
						para += "\t";
						break;
					case "w:tr":
						cur.push("\n");
						break;
				}
			},
			text(t) {
				if (inT && !skip) {
					para += t;
					size += t.length;
					if (size > maxChars) throw new CapError("chars limit");
				}
			},
		});
	} catch (e) {
		if (isCap(e)) doc.truncated = true;
		else throw e;
	}
	if (para) flushPara();
	pages.push(cur.take());
	const real = pages.filter((p) => p.trim());
	real.forEach((text, i) =>
		doc.units.push({ ref: sawLRPB || real.length > 1 ? "page " + String(i + 1) : "document", text }),
	);
	// footnotes, endnotes and comments as their own units
	for (const [name, label] of [
		["word/footnotes.xml", "footnotes"],
		["word/endnotes.xml", "endnotes"],
		["word/comments.xml", "comments"],
	] as const) {
		const en = zip.get(name);
		if (!en) continue;
		let o = "";
		let t = false;
		await scanEntry(zip, en, {
			open(n, _a, sc) {
				if (n === "w:t") t = !sc;
			},
			close(n) {
				if (n === "w:t") t = false;
				else if (n === "w:p") o += "\n";
			},
			text(s) {
				if (t) o += s;
			},
		});
		if (o.trim()) doc.units.push({ ref: label, text: o });
	}
	// headers and footers (each part once, not per page), SmartArt data, charts
	const parts = [...zip.entries.keys()];
	for (const [re, label] of EXTRA_PARTS) {
		let o = "";
		let t = false;
		let strc = 0;
		let inV = false;
		for (const k of parts) {
			if (!re.test(k)) continue;
			try {
				await scanEntry(zip, zip.get(k)!, {
					open(n, _a, sc) {
						if (n === "w:t" || n === "a:t") t = !sc;
						else if (n === "c:strCache") strc++;
						else if (n === "c:v") inV = !sc;
					},
					close(n) {
						if (n === "w:t" || n === "a:t") t = false;
						else if (n === "w:p" || n === "a:p") o += "\n";
						else if (n === "c:strCache") strc--;
						else if (n === "c:v") {
							inV = false;
							o += "\n";
						}
					},
					text(s) {
						if (t || (inV && strc > 0)) o += s;
					},
				});
			} catch {
				doc.warnings.push("skipped damaged part " + k);
			}
		}
		if (o.trim()) doc.units.push({ ref: label, text: o });
	}
	if (altTexts.length) doc.units.push({ ref: "alt text", text: altTexts.join("\n") });
	for (const [name, text] of await embeddedTexts(zip, ctx)) doc.units.push({ ref: "embedded " + name, text });
	const pictures = await pictureText(zip, ctx);
	if (pictures) doc.units.push({ ref: "text in pictures", text: pictures });
	doc.meta.hasPageMarks = sawLRPB;
	const sink = startSink(doc, ctx, await extraProps(zip));
	let pageCount = 0;
	for (const u of doc.units) {
		const isPage = u.ref.startsWith("page ");
		if (isPage) pageCount++;
		const ok = isPage ? sink.add(u.ref, u.text) : addSliced(sink, u.ref, u.text);
		if (!ok) break;
	}
	return finish(doc, sink, "docx", pageCount || undefined);
};

export const docxReader: FileReader = {
	id: "docx",
	version: 3,
	exts: ["docx", "docm", "dotx", "dotm"],
	read: (bytes, ctx) => guard(bytes, ctx, () => readOfficeZip(bytes, ctx)),
	readSource: (src, ctx) => readOfficeSource(src, ctx),
};
