/**
 * RFC 5322 and MIME mail (.eml) and mailboxes (.mbox).
 *  - headers: unfolding, RFC 2047 encoded words (adjacent words of one charset are joined before decoding, so a
 *    multi-byte character may span words), raw 8-bit header bytes, RFC 2231 parameters, a leading mbox "From " line;
 *  - bodies: base64, quoted-printable, 7bit and 8bit; the charset by the shared encoding order (the declared
 *    charset is checked against the bytes, UTF-8 first, the detector last);
 *  - multipart/alternative: the plain text, plus the HTML text only when it brings words the plain text lacks;
 *    attached messages (message/rfc822) are read in full;
 *  - attachments: their names are indexed, their content is not;
 *  - bounded: nesting depth, number of parts, decoded bytes, deadline.
 */

import { budgetFor, makeBudget, type Budget } from "../common/budget";
import { bytesOfLatin1, guardSync, latin1, mergeBodies, newDoc, toResult, UnitSink, fileMeta } from "../common/doc";
import { decodeBytes, normalizeCharset } from "../enc/encoding";
import type { FileReader, FileReadResult, ReadContext } from "../types";
import { htmlToText } from "./html";

const MAX_INPUT = 128 << 20;

const b64 = (s: string, budget: Budget): Uint8Array => {
	const t = s.replace(/[^A-Za-z0-9+/]/g, "");
	const t2 = t.length % 4 === 1 ? t.slice(0, -1) : t;
	let bin: string;
	try {
		bin = atob(t2.length % 4 ? t2 + "=".repeat(4 - (t2.length % 4)) : t2);
	} catch {
		return new Uint8Array(0);
	}
	const u = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
	budget.charge(u.length);
	return u;
};

const HEX = (c: number): number =>
	c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;

const qp = (s: string, budget: Budget, header = false): Uint8Array => {
	const out = new Uint8Array(s.length);
	let o = 0;
	const n = s.length;
	for (let i = 0; i < n; i++) {
		const c = s.charCodeAt(i);
		if (c === 61) {
			if (!header) {
				// a soft line break: "=" at the end of a line
				let j = i + 1;
				while (j < n && (s.charCodeAt(j) === 32 || s.charCodeAt(j) === 9)) j++;
				if (s.charCodeAt(j) === 13 && s.charCodeAt(j + 1) === 10) {
					i = j + 1;
					continue;
				}
				if (s.charCodeAt(j) === 10 || s.charCodeAt(j) === 13) {
					i = j;
					continue;
				}
				if (j >= n) {
					i = n;
					continue;
				}
			}
			const h = HEX(s.charCodeAt(i + 1));
			const l = HEX(s.charCodeAt(i + 2));
			if (h >= 0 && l >= 0) {
				out[o++] = (h << 4) | l;
				i += 2;
			} else out[o++] = 61;
		} else out[o++] = header && c === 95 ? 32 : c & 255;
	}
	budget.charge(o);
	return out.subarray(0, o);
};

/** Header text (a byte-preserving view of the raw bytes) to real text. */
const rawText = (s: string): string => {
	let hi = false;
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		if (c > 255) return s; // already text (an RFC 2231 value decoded by params), not a byte view
		if (c > 127) hi = true;
	}
	return hi ? decodeBytes(bytesOfLatin1(s), { allowUtf16: false }).text : s;
};

type Word = { i: number; e: number; cs: string; enc: string; txt: string };

/** Decodes the RFC 2047 encoded words of a header value. */
export const decodeWords = (v: string, budget: Budget = makeBudget()): string => {
	const re = /=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g;
	let out = "";
	let last = 0;
	let m: RegExpExecArray | null;
	const words: Word[] = [];
	while ((m = re.exec(v))) {
		words.push({
			i: m.index,
			e: m.index + m[0].length,
			cs: m[1]!.split("*")[0]!,
			enc: m[2]!.toLowerCase(),
			txt: m[3]!,
		});
		if (words.length > 4000) break;
	}
	if (!words.length) return rawText(v);
	let k = 0;
	while (k < words.length) {
		const w = words[k]!;
		out += rawText(v.slice(last, w.i));
		const bytes: number[] = [];
		let j = k;
		const cs = w.cs.toLowerCase();
		while (
			j < words.length &&
			words[j]!.cs.toLowerCase() === cs &&
			(j === k || /^\s*$/.test(v.slice(words[j - 1]!.e, words[j]!.i)))
		) {
			const x = words[j]!;
			const b = x.enc === "b" ? b64(x.txt, budget) : qp(x.txt, budget, true);
			for (const c of b) bytes.push(c);
			j++;
		}
		const u = Uint8Array.from(bytes);
		const label = normalizeCharset(cs);
		let t: string | null = null;
		if (label) {
			try {
				t = new TextDecoder(label).decode(u);
			} catch {
				t = null;
			}
		}
		t ??= decodeBytes(u, { allowUtf16: false }).text;
		out += t;
		last = words[j - 1]!.e;
		k = j;
	}
	return out + rawText(v.slice(last));
};

type Headers = Record<string, string[]>;

const parseHeaders = (block: string, budget: Budget): Headers => {
	const h: Headers = {};
	let last: string | null = null;
	const lines = block.split(/\r?\n|\r(?!\n)/);
	for (const l of lines) {
		budget.tick();
		if (/^[ \t]/.test(l) && last) {
			const arr = h[last]!;
			arr[arr.length - 1] += " " + l.trim();
			continue;
		}
		const i = l.indexOf(":");
		if (i > 0) {
			last = l.slice(0, i).trim().toLowerCase();
			(h[last] ??= []).push(l.slice(i + 1).trim());
		}
	}
	return h;
};

const first = (h: Headers, k: string): string => h[k]?.[0] ?? "";

type Param = { idx: number; enc: boolean; val: string };

/** Content-Type and Content-Disposition parameters, with RFC 2231 continuations and charsets. */
const params = (v: string): Record<string, string> => {
	const out: Record<string, string> = {};
	if (!v) return out;
	const re = /;\s*([^=;\s]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g;
	let m: RegExpExecArray | null;
	const parts: Record<string, Param[]> = {};
	while ((m = re.exec(v))) {
		const name = m[1]!.toLowerCase();
		const val = (m[2] ?? m[3] ?? "").trim().replace(/\\(.)/g, "$1");
		const mm = /^(.*?)(?:\*(\d+))?(\*)?$/.exec(name)!;
		const base = mm[1]!;
		const idx = mm[2] == null ? 0 : +mm[2];
		const enc = !!mm[3];
		if (name.includes("*")) (parts[base] ??= []).push({ idx, enc, val });
		else out[name] = val;
	}
	for (const [base, arr] of Object.entries(parts)) {
		arr.sort((a, b) => a.idx - b.idx);
		let cs: string | null = null;
		const bytes: number[] = [];
		let anyEnc = false;
		arr.forEach((p, i) => {
			let v2 = p.val;
			if (p.enc) {
				anyEnc = true;
				if (i === 0) {
					const mt = /^([^']*)'[^']*'(.*)$/.exec(v2);
					if (mt) {
						cs = mt[1]!;
						v2 = mt[2]!;
					}
				}
				for (let k = 0; k < v2.length; k++) {
					if (v2[k] === "%" && HEX(v2.charCodeAt(k + 1)) >= 0 && HEX(v2.charCodeAt(k + 2)) >= 0) {
						bytes.push((HEX(v2.charCodeAt(k + 1)) << 4) | HEX(v2.charCodeAt(k + 2)));
						k += 2;
					} else bytes.push(v2.charCodeAt(k) & 255);
				}
			} else {
				for (let k = 0; k < v2.length; k++) bytes.push(v2.charCodeAt(k) & 255);
			}
		});
		out[base] = anyEnc
			? decodeBytes(Uint8Array.from(bytes), { declared: cs ?? "utf-8", allowUtf16: false }).text
			: latin1(Uint8Array.from(bytes));
	}
	return out;
};

const splitMultipart = (body: string, boundary: string, budget: Budget): string[] => {
	const parts: string[] = [];
	const delim = "--" + boundary;
	let pos = 0;
	let start = -1;
	while (pos <= body.length) {
		budget.tick();
		const i = body.indexOf(delim, pos);
		if (i < 0) break;
		if (i > 0 && body.charCodeAt(i - 1) !== 10) {
			pos = i + delim.length; // a delimiter must start a line
			continue;
		}
		const after = i + delim.length;
		const closing = body.startsWith("--", after);
		if (start >= 0)
			parts.push(
				body.slice(
					start,
					i > 0 && body.charCodeAt(i - 1) === 10 ? (body.charCodeAt(i - 2) === 13 ? i - 2 : i - 1) : i,
				),
			);
		if (closing) {
			start = -1;
			break;
		}
		const nl = body.indexOf("\n", after);
		if (nl < 0) {
			start = -1;
			break;
		}
		start = nl + 1;
		pos = start;
		if (parts.length > budget.L.maxEntries) break;
	}
	if (start >= 0 && start <= body.length) parts.push(body.slice(start)); // a missing closing delimiter
	return parts;
};

export type Attachment = { name: string; type: string; size: number };

type Part = { headers: Headers; text: string; attachments: Attachment[]; kind?: "plain" | "html" | "alt" };

const HAS_HEADER = /^[\x21-\x39\x3b-\x7e]+[ \t]*:/;

const parsePart = (s: string, depth: number, budget: Budget): Part => {
	budget.depth(depth);
	budget.count();
	budget.check();
	const hasHdr = HAS_HEADER.test(s);
	const m = hasHdr ? /\r?\n\r?\n|\r\r/.exec(s) : null;
	const hdrEnd = hasHdr ? (m ? m.index : s.length) : 0;
	const lead = /^\r?\n/.exec(s);
	const bodyStart = hasHdr ? (m ? m.index + m[0].length : s.length) : lead ? lead[0].length : 0;
	const headers = hasHdr ? parseHeaders(s.slice(0, hdrEnd), budget) : {};
	const ctRaw = first(headers, "content-type") || "text/plain";
	const semi = ctRaw.indexOf(";");
	const ct = params(";" + ctRaw.slice(semi >= 0 ? semi : ctRaw.length));
	const type = ctRaw.split(";")[0]!.trim().toLowerCase() || "text/plain";
	const cte = first(headers, "content-transfer-encoding").toLowerCase().trim();
	const dispRaw = first(headers, "content-disposition");
	const disp = params(dispRaw);
	const dtype = dispRaw.split(";")[0]!.trim().toLowerCase();
	const body = s.slice(bodyStart);
	const res: Part = { headers, text: "", attachments: [] };
	const fname = disp.filename || ct.name;
	const fnameDec = fname ? decodeWords(fname, budget).trim() : "";
	if (type.startsWith("multipart/")) {
		const b = ct.boundary;
		if (!b) {
			res.text = "";
			return res;
		}
		const kids = splitMultipart(body, b, budget).map((p) => parsePart(p.replace(/^\r?\n/, ""), depth + 1, budget));
		for (const k of kids) res.attachments.push(...k.attachments);
		if (type === "multipart/alternative") {
			res.text = mergeBodies(
				kids
					.slice()
					.reverse()
					.sort((a, b2) => (a.kind === "plain" ? 0 : 1) - (b2.kind === "plain" ? 0 : 1))
					.map((k) => k.text),
			);
			res.kind = "alt";
		} else
			res.text = kids
				.map((k) => k.text)
				.filter(Boolean)
				.join("\n");
		return res;
	}
	if (type === "message/rfc822") {
		if (fnameDec && dtype === "attachment") res.attachments.push({ name: fnameDec, type, size: body.length });
		const sub = parsePart(body.replace(/^\r?\n/, ""), depth + 1, budget);
		const sh = sub.headers;
		const bits = [first(sh, "subject"), first(sh, "from"), first(sh, "to"), first(sh, "cc")]
			.filter(Boolean)
			.map((x) => decodeWords(x, budget));
		res.text = [...bits, sub.text].filter(Boolean).join("\n");
		res.attachments.push(...sub.attachments);
		return res;
	}
	const isText = (type.startsWith("text/") && type !== "text/x-vcard") || type === "text/calendar";
	if (
		dtype === "attachment" ||
		(fnameDec &&
			!(isText && dtype === "inline" && !fnameDec) &&
			!(type === "text/plain" && !dtype && !disp.filename && ct.name === undefined))
	) {
		if (dtype === "attachment" || fnameDec) {
			res.attachments.push({ name: fnameDec, type, size: body.length });
			return res;
		}
	}
	if (!isText) {
		if (fnameDec) res.attachments.push({ name: fnameDec, type, size: body.length });
		return res;
	}
	let bytes: Uint8Array;
	if (cte === "base64") bytes = b64(body, budget);
	else if (cte === "quoted-printable") bytes = qp(body, budget);
	else {
		budget.charge(body.length);
		bytes = bytesOfLatin1(body);
	}
	let declared: string | undefined = ct.charset;
	if (!declared && type === "text/html") {
		const mt = /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(latin1(bytes.subarray(0, 4096)));
		if (mt) declared = mt[1];
	}
	const t = decodeBytes(bytes, { declared, allowUtf16: false }).text;
	if (type === "text/html") {
		res.text = htmlToText(t).text;
		res.kind = "html";
	} else {
		res.text = t;
		res.kind = "plain";
	}
	return res;
};

/** Parses one message (a leading mbox "From " line is skipped). */
export const parseMessage = (input: Uint8Array, budget: Budget = makeBudget()): Part => {
	const u8 = input.length > MAX_INPUT ? input.subarray(0, MAX_INPUT) : input;
	let s = latin1(u8);
	// eslint-disable-next-line no-control-regex -- leading NUL bytes before the headers are dropped
	s = s.replace(/^[\s\u0000]+/, "");
	s = s.replace(/^From [^\r\n]*\r?\n/, "");
	return parsePart(s, 0, budget);
};

export type MailText = { subject: string; from: string; to: string; date: string; text: string };

/** One message: the subject, sender, recipients, body and attachment names, in this order. */
export const extractEml = (u8: Uint8Array, budget: Budget = makeBudget()): MailText => {
	const m = parseMessage(u8, budget);
	const h = m.headers;
	const get = (k: string): string => (h[k] ?? []).map((v) => decodeWords(v, budget)).join(", ");
	const subject = get("subject");
	const from = get("from");
	const to = get("to");
	const names = m.attachments.map((a) => a.name).filter(Boolean);
	const text = [subject, from, to, get("cc"), m.text, names.join("\n")].filter(Boolean).join("\n");
	return { subject, from, to, date: first(h, "date"), text };
};

const isoDate = (d: string): string | undefined => {
	if (!d) return undefined;
	const t = Date.parse(d);
	return Number.isNaN(t) ? undefined : new Date(t).toISOString();
};

/** Mail messages. */
export const emlReader: FileReader = {
	id: "eml",
	version: 1,
	exts: ["eml"],
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			const budget = budgetFor(ctx);
			const r = extractEml(bytes, budget);
			const doc = newDoc("eml");
			doc.meta = { subject: r.subject, from: r.from, to: r.to, date: isoDate(r.date) };
			doc.units.push({ ref: "message", text: r.text });
			const res = toResult(doc, ctx, "eml", { slice: true, label: () => "message" });
			if (r.subject) res.meta.title = r.subject.trim();
			delete res.meta.subject;
			return res;
		}),
};

const readMbox = (input: Uint8Array, ctx: ReadContext): FileReadResult => {
	const budget = budgetFor(ctx);
	const u8 = input.length > MAX_INPUT ? input.subarray(0, MAX_INPUT) : input;
	const s = latin1(u8);
	const re = /^From .*\r?\n/gm;
	const idx: number[] = [];
	let mm: RegExpExecArray | null;
	while ((mm = re.exec(s))) {
		idx.push(mm.index + mm[0].length);
		budget.count();
	}
	const ends = idx.map((_, i) => (i + 1 < idx.length ? s.lastIndexOf("\nFrom ", idx[i + 1]) : s.length));
	const sink = new UnitSink(ctx);
	for (let i = 0; i < idx.length; i++) {
		const raw = s.slice(idx[i], ends[i]).replace(/^>From /gm, "From ");
		const e = extractEml(bytesOfLatin1(raw), budget);
		const label = e.subject.trim() ? `message ${i + 1}: ${e.subject.trim()}` : `message ${i + 1}`;
		if (!sink.addSliced(label, e.text, (k) => (k === 1 ? label : `${label}, part ${k}`))) break;
	}
	const res: FileReadResult = { kind: "mbox", meta: fileMeta({}, idx.length), units: sink.units, flags: [] };
	if (sink.truncated) res.flags.push("truncated");
	return res;
};

/** Mailboxes: one unit per message. */
export const mboxReader: FileReader = {
	id: "mbox",
	version: 1,
	exts: ["mbox", "mbx"],
	read: (bytes, ctx) => guardSync(bytes, ctx, () => readMbox(bytes, ctx)),
};
