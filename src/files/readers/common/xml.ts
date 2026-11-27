/**
 * Small streaming XML tokenizer for text extraction. No DOM, no namespace resolution (prefixes are literal,
 * except that the usual Office prefixes are restored when a file binds them to other names), no entity
 * expansion except the five predefined and numeric ones: DOCTYPE is skipped, so no entity bombs and no
 * external entities. Handlers get `open(name, attrs, selfClosing)`, `close(name)` and `text(str)`.
 */

import { LimitError } from "./budget";

const ENT = /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|amp|lt|gt|quot|apos);/g;

const fromCode = (g: string): string => {
	const cp = g.charCodeAt(1) === 120 || g.charCodeAt(1) === 88 ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
	return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp < 0xe000) ? String.fromCodePoint(cp) : "";
};

const decodeEnt = (s: string): string =>
	s.replace(ENT, (_m, g: string) => {
		switch (g) {
			case "amp":
				return "&";
			case "lt":
				return "<";
			case "gt":
				return ">";
			case "quot":
				return '"';
			case "apos":
				return "'";
		}
		// XML numeric references are lower-case x only
		const cp = g.charCodeAt(1) === 120 ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
		return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp < 0xe000) ? String.fromCodePoint(cp) : "";
	});

export const unescapeXml = (s: string): string => (s.indexOf("&") < 0 ? s : decodeEnt(s));

/** `attr(attrs, "w:val")`: the value of an attribute, or undefined. `attrs` starts right after the tag name. */
export const attr = (attrs: string, name: string): string | undefined => {
	let i = attrs.indexOf(" " + name + "=");
	if (i < 0) {
		i = attrs.indexOf("\n" + name + "=");
		if (i < 0) return undefined;
	}
	const q = attrs.charCodeAt(i + name.length + 2);
	const s = i + name.length + 3;
	const e = attrs.indexOf(q === 34 ? '"' : "'", s);
	if (e < 0) return undefined;
	const v = attrs.slice(s, e);
	return v.indexOf("&") < 0 ? v : decodeEnt(v);
};

export type XmlHandlers = {
	open?(name: string, attrs: string, selfClosing: boolean): void;
	close?(name: string): void;
	text?(text: string): void;
};

export type XmlOptions = {
	html?: boolean;
	/** `performance.now()` value after which `write` throws a "time" `LimitError`. */
	deadline?: number;
};

/** Namespaces whose prefixes are restored to the usual ones, so `<x:sheet>` or `<d3p1:id>` from unusual writers still match. */
const CANON: Record<string, string> = {
	"http://schemas.openxmlformats.org/wordprocessingml/2006/main": "w",
	"http://schemas.openxmlformats.org/spreadsheetml/2006/main": "",
	"http://schemas.openxmlformats.org/drawingml/2006/main": "a",
	"http://schemas.openxmlformats.org/presentationml/2006/main": "p",
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships": "r",
};
const XMLNS = /xmlns:([\w.-]+)="([^"]*)"/g;

export class XmlScanner {
	private readonly h: XmlHandlers;
	private buf = "";
	private raw: string | null = null;
	private readonly html: boolean;
	private readonly ns: boolean;
	private rename: Map<string, string> | null = null;
	/** Characters of a held-back CDATA section already searched for its end. */
	private hold = 0;
	/** Inside a comment, instruction or DOCTYPE cut at the end of the last write: its content is not kept. */
	private skip: "comment" | "pi" | "doctype" | null = null;
	/** The bracket depth reached in a DOCTYPE cut at the end of the last write. */
	private skipDepth = 0;
	private readonly deadline: number;

	constructor(h: XmlHandlers, opts?: XmlOptions) {
		this.h = h;
		this.html = !!opts?.html;
		this.ns = !this.html;
		this.deadline = opts?.deadline ?? Infinity;
	}

	private renamed(cn: string): string {
		if (!this.rename) return cn;
		const ci = cn.indexOf(":");
		if (ci > 0) {
			const c = this.rename.get(cn.slice(0, ci));
			if (c !== undefined) return c ? c + cn.slice(ci) : cn.slice(ci + 1);
		}
		return cn;
	}

	write(chunk: string): void {
		const s = this.buf ? this.buf + chunk : chunk;
		const h = this.h;
		const n = s.length;
		let i = 0;
		// a CDATA section held back from the last write starts at 0: resume its search where it stopped
		const resume = this.hold;
		this.hold = 0;
		const from = (lt: number, start: number, back: number): number =>
			lt === 0 && resume > 0 ? Math.max(start, resume - back) : start;
		/** The end of a comment, instruction or DOCTYPE, searched from `j0`; at the end of the input only a tail is kept. */
		const skipFrom = (kind: "comment" | "pi" | "doctype", j0: number, depth0: number): number => {
			if (kind === "doctype") {
				let depth = depth0;
				for (let j = j0; j < n; j++) {
					const c = s.charCodeAt(j);
					if (c === 91) depth++;
					else if (c === 93) depth--;
					else if (c === 62 && depth <= 0) return j + 1;
				}
				this.skip = kind;
				this.skipDepth = depth;
				this.buf = "";
				return -1;
			}
			const term = kind === "comment" ? "-->" : "?>";
			const e = s.indexOf(term, j0);
			if (e >= 0) return e + term.length;
			this.skip = kind;
			this.buf = s.slice(Math.max(j0, n - term.length + 1)); // a terminator cut in two
			return -1;
		};
		if (this.skip) {
			const kind = this.skip;
			this.skip = null;
			const next = skipFrom(kind, 0, this.skipDepth);
			if (next < 0) return;
			i = next;
		}
		// Bound on the characters spent looking for the end of tags that never end (hostile input): once it is
		// spent, a tag ends at the next '>' even inside quotes. The next '>' itself is found once and remembered.
		let scanLeft = 16 * n + (1 << 20);
		let gtFrom = -1;
		let gtAt = -1;
		const nextGt = (from: number): number => {
			if (gtFrom < 0 || from < gtFrom || (gtAt >= 0 && from > gtAt)) {
				gtFrom = from;
				gtAt = s.indexOf(">", from);
			}
			return gtAt;
		};
		let steps = 0;
		for (;;) {
			if ((++steps & 1023) === 0 && performance.now() > this.deadline)
				throw new LimitError("time", "time budget exceeded");
			if (this.raw) {
				// script or style: raw text until the closing tag (any case)
				const re = new RegExp("</" + this.raw + "[\\s>]", "ig");
				re.lastIndex = i;
				const m = re.exec(s);
				if (!m) {
					this.buf = s.slice(Math.max(i, n - this.raw.length - 3));
					return;
				}
				i = m.index;
				this.raw = null;
			}
			const lt = s.indexOf("<", i);
			if (lt < 0) {
				// trailing text: hold back an entity that may be cut
				let end = n;
				const amp = s.lastIndexOf("&");
				if (amp >= i && s.indexOf(";", amp) < 0 && n - amp < 12) end = amp;
				if (end > i && h.text) h.text(this.dec(s.slice(i, end)));
				this.buf = s.slice(end);
				return;
			}
			if (lt > i && h.text) h.text(this.dec(s.slice(i, lt)));
			const c1 = s.charCodeAt(lt + 1);
			if (Number.isNaN(c1)) {
				this.buf = s.slice(lt); // end of input
				return;
			}
			if (
				this.html &&
				!((c1 >= 65 && c1 <= 90) || (c1 >= 97 && c1 <= 122) || c1 === 47 || c1 === 33 || c1 === 63)
			) {
				if (h.text) h.text("<");
				i = lt + 1;
				continue;
			}
			if (c1 === 33 /* ! */) {
				if (s.startsWith("<!--", lt)) {
					const next = skipFrom("comment", lt + 4, 0);
					if (next < 0) return;
					i = next;
					continue;
				}
				if (s.startsWith("<![CDATA[", lt)) {
					const e = s.indexOf("]]>", from(lt, lt + 9, 2));
					if (e < 0) {
						this.buf = s.slice(lt);
						this.hold = n - lt;
						return;
					}
					if (h.text) h.text(s.slice(lt + 9, e));
					i = e + 3;
					continue;
				}
				if (n - lt < 9 && "<![CDATA[".startsWith(s.slice(lt))) {
					this.buf = s.slice(lt);
					return;
				}
				// DOCTYPE: skip to the matching '>', honouring an internal subset [...]
				const next = skipFrom("doctype", lt + 2, 0);
				if (next < 0) return;
				i = next;
				continue;
			}
			if (c1 === 63 /* ? */) {
				const next = skipFrom("pi", lt + 2, 0);
				if (next < 0) return;
				i = next;
				continue;
			}
			// a normal tag: the first '>' outside quotes, in one pass
			let gt = -1;
			let runaway = false;
			const first = nextGt(lt + 1);
			if (first >= 0) {
				if (scanLeft <= 0) gt = first;
				else {
					let inq = 0;
					const stop = Math.min(n, lt + 1 + scanLeft);
					let j = lt + 1;
					for (; j < stop; j++) {
						const c = s.charCodeAt(j);
						if (inq) {
							if (c === inq) inq = 0;
						} else if (c === 62) {
							gt = j;
							break;
						} else if (c === 34 || c === 39) inq = c;
					}
					scanLeft -= j - lt;
					if (gt < 0 && j < n) runaway = true; // the bound was reached before the end
				}
			}
			if (gt < 0) {
				if (n - lt > 65536 || runaway) {
					i = lt + 1; // a runaway or unterminated tag: drop the '<'
					continue;
				}
				this.buf = s.slice(lt);
				return;
			}
			if (c1 === 47 /* / */) {
				const cn = this.renamed(s.slice(lt + 2, gt).trim());
				if (h.close) h.close(cn);
				i = gt + 1;
				continue;
			}
			let ne = lt + 1;
			for (; ne < gt; ne++) {
				const c = s.charCodeAt(ne);
				if (c === 32 || c === 47 || c === 10 || c === 9 || c === 13) break;
			}
			const name = s.slice(lt + 1, ne);
			const selfClose = s.charCodeAt(gt - 1) === 47;
			let attrs = s.slice(ne, selfClose ? gt - 1 : gt);
			let nm = name;
			if (this.ns) {
				if (attrs.indexOf("xmlns:") >= 0) {
					XMLNS.lastIndex = 0;
					let m: RegExpExecArray | null;
					while ((m = XMLNS.exec(attrs))) {
						const c = CANON[m[2]!];
						if (c !== undefined && m[1] !== c) (this.rename ??= new Map()).set(m[1]!, c);
					}
				}
				if (this.rename) {
					nm = this.renamed(nm);
					if (attrs.indexOf(":") > 0)
						for (const [from, to] of this.rename)
							if (to === "r" && attrs.indexOf(" " + from + ":") >= 0)
								attrs = attrs.split(" " + from + ":").join(" r:");
				}
			}
			if (h.open) h.open(nm, attrs, selfClose);
			if (this.html && !selfClose) {
				const ln = name.toLowerCase();
				if (ln === "script" || ln === "style") this.raw = ln;
			}
			if (selfClose && h.close) h.close(nm);
			i = gt + 1;
		}
	}

	private dec(t: string): string {
		if (t.indexOf("&") < 0) return t;
		return this.html ? decodeHtml(t) : decodeEnt(t);
	}

	end(): void {
		this.buf = "";
		this.hold = 0;
		this.skip = null;
	}
}

// HTML 4 named entities (compact), for html, xhtml and epub.
const LAT1 =
	"nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(
		" ",
	);
const GREEKU = "Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho".split(" ");
const GREEKS = "Sigma Tau Upsilon Phi Chi Psi Omega".split(" ");
const GREEKL =
	"alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega".split(
		" ",
	);
const HENT = new Map<string, string>([
	["amp", "&"],
	["lt", "<"],
	["gt", ">"],
	["quot", '"'],
	["apos", "'"],
]);
LAT1.forEach((n, i) => HENT.set(n, String.fromCharCode(160 + i)));
GREEKU.forEach((n, i) => HENT.set(n, String.fromCharCode(913 + i)));
GREEKS.forEach((n, i) => HENT.set(n, String.fromCharCode(931 + i)));
GREEKL.forEach((n, i) => HENT.set(n, String.fromCharCode(945 + i)));
for (const [n, c] of Object.entries({
	OElig: 338,
	oelig: 339,
	Scaron: 352,
	scaron: 353,
	Yuml: 376,
	fnof: 402,
	circ: 710,
	tilde: 732,
	ensp: 8194,
	emsp: 8195,
	thinsp: 8201,
	zwnj: 8204,
	zwj: 8205,
	lrm: 8206,
	rlm: 8207,
	ndash: 8211,
	mdash: 8212,
	lsquo: 8216,
	rsquo: 8217,
	sbquo: 8218,
	ldquo: 8220,
	rdquo: 8221,
	bdquo: 8222,
	dagger: 8224,
	Dagger: 8225,
	bull: 8226,
	hellip: 8230,
	permil: 8240,
	prime: 8242,
	Prime: 8243,
	lsaquo: 8249,
	rsaquo: 8250,
	euro: 8364,
	trade: 8482,
	larr: 8592,
	uarr: 8593,
	rarr: 8594,
	darr: 8595,
	harr: 8596,
	minus: 8722,
	infin: 8734,
	ne: 8800,
	le: 8804,
	ge: 8805,
	hearts: 9829,
}))
	HENT.set(n, String.fromCodePoint(c));
const HENT_RE = /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,8});/g;

export const decodeHtml = (s: string): string =>
	s.replace(HENT_RE, (m, g: string) => {
		if (g.charCodeAt(0) === 35) return fromCode(g);
		const v = HENT.get(g);
		return v === undefined ? m : v;
	});
