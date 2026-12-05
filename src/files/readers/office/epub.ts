/**
 * EPUB. One unit per chapter of the reading order (spine), labelled with its table-of-contents entry, else its
 * first heading or title, and cut into slices when long. Book properties, chapter headings and the entries of
 * the table of contents go to unit 0.
 */

import { guard, newDoc } from "../common/doc";
import { resolve, scanEntry } from "../common/parts";
import { attr } from "../common/xml";
import type { Zip } from "../common/zip";
import type { FileReader, FileReadResult, ReadContext } from "../types";
import { htmlSink } from "./html";
import { addSliced, finish, readOfficeSource, readOfficeZip, startSink } from "./zipkind";

/** As the format writes it: a missing attribute decodes as the word "undefined" (kept as the reader always did). */
const uri = (s: string | undefined): string => decodeURIComponent(String(s));

const META = /^dc:(title|creator|language|publisher|subject|description)$/;
/** An element name without its namespace prefix. */
const local = (n: string): string => n.slice(n.indexOf(":") + 1);

export const epubFromZip = async (zip: Zip, ctx: ReadContext): Promise<FileReadResult> => {
	const doc = newDoc("epub");
	let opf: string | undefined;
	const container = zip.get("META-INF/container.xml");
	if (!container) throw new Error("no container");
	await scanEntry(zip, container, {
		open(n, a) {
			if (local(n) === "rootfile" && !opf) opf = attr(a, "full-path"); // any prefix: "ns0:rootfile" occurs
		},
	});
	if (!opf) throw new Error("no rootfile");
	const opfEntry = zip.get(opf);
	if (!opfEntry) throw new Error("no package document");
	const dir = opf.slice(0, opf.lastIndexOf("/") + 1);
	const manifest = new Map<string | undefined, { href: string; mt: string }>();
	const spine: (string | undefined)[] = [];
	let nav: string | null = null;
	let ncx: string | null = null;
	let curMeta: string | null = null;
	const meta = doc.meta;
	await scanEntry(zip, opfEntry, {
		open(n, a) {
			if (local(n) === "item") {
				const id = attr(a, "id");
				const href = attr(a, "href");
				const props = attr(a, "properties") || "";
				const mt = attr(a, "media-type") || "";
				manifest.set(id, { href: resolve(dir, uri(href)), mt });
				if (props.split(" ").includes("nav")) nav = resolve(dir, uri(href));
				if (mt === "application/x-dtbncx+xml") ncx = resolve(dir, uri(href));
			} else if (local(n) === "itemref") spine.push(attr(a, "idref"));
			else if (META.test(n)) curMeta = n.slice(3);
		},
		close() {
			curMeta = null;
		},
		text(t) {
			if (curMeta) {
				const k = curMeta;
				const old = meta[k];
				meta[k] = old ? String(old) + (k === "subject" ? ", " : "") + t : t;
			}
		},
	});
	// table of contents: chapter path (no fragment) -> label
	const toc = new Map<string, string>();
	/** Every entry of the table of contents, in order: the book's outline, for unit 0. */
	const outline: string[] = [];
	const navEntry = nav ? zip.get(nav) : undefined;
	const ncxEntry = ncx ? zip.get(ncx) : undefined;
	if (nav && navEntry) {
		const navPath: string = nav;
		const ndir = navPath.slice(0, navPath.lastIndexOf("/") + 1);
		let href: string | null | undefined = null;
		let lbl = "";
		await scanEntry(
			zip,
			navEntry,
			{
				open(n, a) {
					if (n.toLowerCase() === "a") {
						href = attr(a, "href");
						lbl = "";
					}
				},
				close(n) {
					if (n.toLowerCase() === "a" && href) {
						const p = resolve(ndir, uri(href.split("#")[0]));
						if (lbl.trim()) outline.push(lbl.trim().replace(/\s+/g, " "));
						if (!toc.has(p) && lbl.trim()) toc.set(p, lbl.trim().replace(/\s+/g, " "));
						href = null;
					}
				},
				text(t) {
					if (href !== null) lbl += t;
				},
			},
			{ html: true },
		);
	} else if (ncx && ncxEntry) {
		const ncxPath: string = ncx;
		const ndir = ncxPath.slice(0, ncxPath.lastIndexOf("/") + 1);
		let inLabel = false;
		let lbl = "";
		await scanEntry(zip, ncxEntry, {
			open(n, a) {
				if (n === "text") {
					inLabel = true;
					lbl = "";
				} else if (n === "content") {
					const p = resolve(ndir, uri((attr(a, "src") || "").split("#")[0]));
					if (lbl.trim()) outline.push(lbl.trim().replace(/\s+/g, " "));
					if (!toc.has(p) && lbl.trim()) toc.set(p, lbl.trim());
				}
			},
			close(n) {
				if (n === "text") inLabel = false;
			},
			text(t) {
				if (inLabel) lbl += t;
			},
		});
	}
	let i = 0;
	const chapters: { n: number; text: string; label?: string }[] = [];
	for (const id of spine) {
		const it = manifest.get(id);
		if (!it || !/html|xml/.test(it.mt)) continue;
		const en = zip.get(it.href);
		if (!en) continue;
		const sink = htmlSink({ alt: false });
		for await (const s of zip.textChunks(en)) sink.write(s);
		const r = sink.end();
		i++;
		const label = toc.get(it.href) || r.headings[0] || r.title;
		for (const hd of r.headings) doc.headings.push(hd);
		if (r.text.trim()) {
			doc.units.push({ ref: "chapter " + String(i), text: r.text, ...(label ? { label } : {}) });
			chapters.push({ n: i, text: r.text, ...(label ? { label } : {}) });
		}
	}
	// the outline adds what the headings lack (landmarks such as "Title page", entries with no heading)
	const known = new Set(doc.headings.map((h) => h.replace(/\s+/g, " ")));
	const extra = [...new Set(outline)].filter((x) => !known.has(x));
	const out = startSink(doc, ctx, extra.length ? [extra.join("\n")] : []);
	for (const c of chapters) {
		const label = c.label ? `chapter ${c.n}: ${c.label.replace(/\s+/g, " ")}` : `chapter ${c.n}`;
		if (!addSliced(out, label, c.text)) break;
	}
	return finish(doc, out, "epub", i);
};

export const epubReader: FileReader = {
	id: "epub",
	version: 1,
	exts: ["epub"],
	read: (bytes, ctx) => guard(bytes, ctx, () => readOfficeZip(bytes, ctx)),
	readSource: (src, ctx) => readOfficeSource(src, ctx),
};
