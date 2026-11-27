/**
 * HTML and XHTML to text, streamed: block elements end a line, cells are tab-separated, scripts, styles and
 * other non-text elements are skipped, image alt text is kept. Shared by the html reader, EPUB chapters,
 * mail bodies and MOBI books.
 */

import { budgetFor } from "../common/budget";
import { guardSync, newDoc, toResult } from "../common/doc";
import { attr, XmlScanner } from "../common/xml";
import { decodeFile, wasDetected } from "../enc/encoding";
import type { FileReader, ReadFlag } from "../types";

const BLOCK = new Set([
	"p",
	"div",
	"br",
	"li",
	"tr",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"table",
	"ul",
	"ol",
	"blockquote",
	"pre",
	"section",
	"article",
	"header",
	"footer",
	"nav",
	"aside",
	"dt",
	"dd",
	"dl",
	"hr",
	"figure",
	"figcaption",
	"body",
	"title",
	"form",
	"fieldset",
	"address",
	"main",
]);
const SKIP = new Set(["script", "style", "head", "svg", "template", "noscript", "iframe", "math", "object", "select"]);

export type HtmlText = { text: string; title: string; headings: string[] };

export type HtmlSink = { write(s: string): void; end(): HtmlText };

/** A streaming HTML-to-text sink: `write` chunks, then `end` for { text, title, headings (h1 to h3) }. */
export const htmlSink = ({ alt = true, deadline }: { alt?: boolean; deadline?: number } = {}): HtmlSink => {
	// `out` is a rope; never read it back (charCodeAt on a rope flattens it): `last` tracks its last character
	let out = "";
	let last = 10;
	let title = "";
	let inTitle = false;
	let skip = 0;
	let pre = 0;
	let hd: string | null = null;
	const headings: string[] = [];
	const nl = (): void => {
		if (last !== 10) {
			out += "\n";
			last = 10;
		}
	};
	const local = (name: string): string => {
		const n = name.toLowerCase();
		const ci = n.indexOf(":");
		return ci > 0 ? n.slice(ci + 1) : n;
	};
	const sc = new XmlScanner(
		{
			open(name, a, selfClosing) {
				const ln = local(name);
				if (skip) {
					if (!selfClosing && SKIP.has(ln)) skip++;
					return;
				}
				if (ln === "title") {
					inTitle = !selfClosing;
					return;
				}
				if (ln === "head") return;
				if (SKIP.has(ln)) {
					if (!selfClosing) skip = 1;
					return;
				}
				if (BLOCK.has(ln)) {
					nl();
					if (ln === "pre" && !selfClosing) pre++;
					if (
						!selfClosing &&
						ln.length === 2 &&
						ln.charCodeAt(0) === 104 &&
						ln.charCodeAt(1) >= 49 &&
						ln.charCodeAt(1) <= 51
					)
						hd = "";
				} else if (ln === "td" || ln === "th") {
					out += "\t";
					last = 9;
				} else if (alt && ln === "img") {
					const al = attr(a, "alt");
					if (al?.trim()) {
						out += " " + al + " ";
						last = 32;
					}
				}
			},
			close(name) {
				const ln = local(name);
				if (skip) {
					if (SKIP.has(ln)) skip--;
					return;
				}
				if (ln === "title") inTitle = false;
				if (BLOCK.has(ln)) {
					if (ln === "pre" && pre) pre--;
					nl();
					if (hd !== null && ln.length === 2 && ln.charCodeAt(0) === 104) {
						if (hd.trim()) headings.push(hd.replace(/\s+/g, " ").trim());
						hd = null;
					}
				}
			},
			text(chunk) {
				if (skip) return;
				if (inTitle) {
					title += chunk;
					return;
				}
				let t = chunk;
				if (!pre) {
					if (t.indexOf("\n") >= 0 || t.indexOf("\t") >= 0 || t.indexOf("  ") >= 0 || t.indexOf("\r") >= 0)
						t = t.replace(/[ \t\r\n\f]+/g, " ");
					if (t.charCodeAt(0) === 32 && (last === 10 || last === 32 || last === 9)) t = t.slice(1);
					if (t === "") return;
				}
				out += t;
				last = t.charCodeAt(t.length - 1);
				if (hd !== null) hd += t;
			},
		},
		{ html: true, deadline },
	);
	return {
		write: (s) => sc.write(s),
		end: () => {
			sc.end();
			return { text: out, title: title.trim().replace(/\s+/g, " "), headings };
		},
	};
};

export const htmlToText = (str: string, deadline?: number): HtmlText => {
	const s = htmlSink({ deadline });
	s.write(str);
	return s.end();
};

/** Web pages: one unit (cut into slices when long); the title and the headings go to unit 0. */
export const htmlReader: FileReader = {
	id: "html",
	version: 1,
	exts: ["html", "htm", "xhtml"],
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			budgetFor(ctx).check();
			const d = decodeFile(bytes);
			if (!d) throw new Error("binary");
			const r = htmlToText(d.text, ctx.deadline);
			const doc = newDoc("html");
			if (r.title) doc.meta.title = r.title;
			doc.headings = r.headings;
			doc.units.push({ ref: "page", text: r.text });
			const flags: ReadFlag[] = wasDetected(d.how) ? ["encoding-detected"] : [];
			return toResult(doc, ctx, "html", { slice: true, label: () => "page", flags });
		}),
};
