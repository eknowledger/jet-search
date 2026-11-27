/**
 * Outlook messages (.msg, MS-OXMSG): a compound file whose properties are streams `__substg1.0_<tag><type>`;
 * 001F is a UTF-16LE string, 001E an 8-bit string in the message code page, 0102 binary.
 * Read: subject, sender, recipients (names and addresses), the body (plain, HTML or compressed RTF, whichever
 * brings the words), attachment names, and the full text of embedded messages. The storages of the message,
 * its recipients and its attachments are kept apart. Bounded: depth, entry count, bytes, deadline.
 */

import { budgetFor, LimitError, makeBudget, type Budget } from "../../common/budget";
import { isCfb, openCfb, type CfbEntry } from "../../common/cfb";
import { guardSync, mergeBodies, newDoc, toResult } from "../../common/doc";
import { decodeBytes } from "../../enc/encoding";
import type { FileReader } from "../../types";
import { htmlToText } from "../html";
import { rtfToText } from "../rtf";
import { decompressRtf } from "./lzfu";

const u32 = (b: Uint8Array, o: number): number =>
	((b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16) | ((b[o + 3] ?? 0) << 24)) >>> 0;
const d16 = new TextDecoder("utf-16le");

/** Drops trailing NUL characters. */
const trimNul = (s: string): string => {
	let e = s.length;
	while (e > 0 && s.charCodeAt(e - 1) === 0) e--;
	return e === s.length ? s : s.slice(0, e);
};

const WANT_MSG: Record<string, string> = {
	"0037": "subject",
	"0C1A": "from",
	"0C1F": "fromEmail",
	"5D01": "fromEmail",
	"0E04": "to",
	"0E03": "cc",
	"0E02": "bcc",
	"1000": "body",
	"1013": "html",
	"1009": "rtf",
	"3A06": "extra",
	"3A11": "extra",
	"3A16": "extra",
	"3A17": "extra",
	"3A18": "extra",
	"3A08": "extra",
	"3A09": "extra",
	"3001": "extra",
};
const WANT_SUB: Record<string, string> = {
	"3001": "name",
	"39FE": "smtp",
	"3003": "addr",
	"3707": "long",
	"3704": "short",
	"3703": "ext",
};
const RANK: Record<string, number> = { "001F": 0, "001E": 1, "0102": 2 };
type Kind = "root" | "embedded" | "sub";
const PROP_HDR: Record<Kind, number> = { root: 32, embedded: 24, sub: 8 };

export type MsgMessage = {
	subject: string;
	from: string;
	to: string;
	cc: string;
	bcc: string;
	recipients: string[];
	attachments: string[];
	embedded: MsgMessage[];
	extra: string;
	body: string;
};

export const extractMsg = (u8: Uint8Array, opts: { budget?: Budget; noRtf?: boolean } = {}): MsgMessage => {
	const budget = opts.budget ?? makeBudget();
	const cfb = openCfb(u8, undefined, budget);
	const byDir = new Map<string, Map<string, CfbEntry>>(); // storage path ("" = root) -> name -> entry
	for (const e of cfb.entries) {
		if (e.type !== 2 || !e.path) continue;
		const i = e.path.lastIndexOf("/");
		const dir = i < 0 ? "" : e.path.slice(0, i);
		let m = byDir.get(dir);
		if (!m) byDir.set(dir, (m = new Map<string, CfbEntry>()));
		m.set(e.name.toUpperCase(), e);
	}
	const dirs = new Set<string>();
	for (const e of cfb.entries) if (e.type === 1 && e.path) dirs.add(e.path);
	const props = (dir: string, kind: Kind): { o: Record<string, string>; rtfBytes: Uint8Array | null } => {
		const m = byDir.get(dir) ?? new Map<string, CfbEntry>();
		const o: Record<string, string> = {};
		let rtfBytes: Uint8Array | null = null;
		let cpI = 0;
		let cpM = 0;
		const ph = m.get("__PROPERTIES_VERSION1.0");
		if (ph) {
			const s = cfb.stream(ph) ?? new Uint8Array(0);
			for (let p = PROP_HDR[kind]; p + 16 <= s.length && p < PROP_HDR[kind] + 16 * 4000; p += 16) {
				const tag = u32(s, p);
				if (tag === 0x3fde0003) cpI = u32(s, p + 8);
				else if (tag === 0x3ffd0003) cpM = u32(s, p + 8);
			}
		}
		// the same tag can exist with several types (a 16-byte binary 0x1000 next to the real text): prefer
		// UTF-16, then 8-bit, then binary
		const raws: Record<string, { ty: string; e: CfbEntry }> = {};
		for (const [name, e] of m) {
			const mm = /^__SUBSTG1\.0_([0-9A-F]{4})(001F|001E|0102)$/.exec(name);
			if (!mm) continue;
			budget.count();
			const id = mm[1]!;
			const ty = mm[2]!;
			const key = (kind === "sub" ? WANT_SUB : WANT_MSG)[id];
			if (key === undefined) continue;
			if (e.size > 64e6) continue;
			const prev = raws[key];
			if (!prev || RANK[ty]! < RANK[prev.ty]!) raws[key] = { ty, e };
		}
		for (const [key, { ty, e }] of Object.entries(raws)) {
			const b = cfb.stream(e) ?? new Uint8Array(0);
			budget.charge(b.length);
			if (key === "rtf") {
				rtfBytes = b;
				continue;
			}
			if (ty === "001F") o[key] = trimNul(d16.decode(b.subarray(0, b.length & ~1)));
			else
				o[key] = trimNul(
					decodeBytes(b, {
						cp: key === "body" || key === "html" ? cpI || cpM : cpM || cpI,
						allowUtf16: false,
					}).text,
				);
		}
		return { o, rtfBytes };
	};
	const message = (dir: string, kind: Kind, depth: number): MsgMessage => {
		budget.depth(depth);
		const { o: p, rtfBytes } = props(dir, kind);
		const out: MsgMessage = {
			subject: p.subject ?? "",
			from: [p.from, p.fromEmail].filter(Boolean).join(" "),
			to: p.to ?? "",
			cc: p.cc ?? "",
			bcc: p.bcc ?? "",
			recipients: [],
			attachments: [],
			embedded: [],
			extra: p.extra ?? "",
			body: "",
		};
		const cand: string[] = [];
		if (p.body) cand.push(p.body);
		if (p.html) cand.push(htmlToText(p.html).text);
		if (rtfBytes && !opts.noRtf) {
			try {
				const raw = decompressRtf(rtfBytes, budget.L.entryBytes);
				if (raw) {
					budget.charge(raw.length); // decompressed bytes count against the file's budget
					const t = rtfToText(raw, 20e6, budget);
					if (t) cand.push(t);
				}
			} catch (e) {
				if (e instanceof LimitError) throw e; // the deadline or a budget cap: not a damaged body
				// a damaged RTF body: ignored
			}
		}
		out.body = mergeBodies(cand);
		const prefix = dir ? dir + "/" : "";
		for (const d of dirs) {
			if (!d.startsWith(prefix)) continue;
			const rest = d.slice(prefix.length);
			if (rest.includes("/")) continue;
			if (/^__recip_version1\.0_#/i.test(rest)) {
				const r = props(d, "sub").o;
				out.recipients.push([r.name, r.smtp || r.addr].filter(Boolean).join(" "));
			} else if (/^__attach_version1\.0_#/i.test(rest)) {
				const a = props(d, "sub").o;
				const name = a.long || a.name || a.short || "";
				out.attachments.push(name);
				const emb = [...dirs].find((x) => x.startsWith(d + "/") && /__substg1\.0_3701000D$/i.test(x));
				if (emb && depth < budget.L.maxDepth) {
					try {
						out.embedded.push(message(emb, "embedded", depth + 1));
					} catch (e) {
						if (e instanceof LimitError) throw e; // a cap stops the read; a damaged embedded message is skipped
					}
				}
			}
		}
		return out;
	};
	return message("", "root", 0);
};

/** The text of the message itself: subject, people, the body, attachment names (not the embedded messages). */
const ownText = (m: MsgMessage): string =>
	[m.subject, m.from, m.to, m.cc, m.bcc, m.recipients.join("\n"), m.extra, m.body, m.attachments.join("\n")]
		.filter(Boolean)
		.join("\n");

/** The whole text of a message with its embedded messages, in reading order. */
export const msgText = (m: MsgMessage): string => [ownText(m), ...m.embedded.map(msgText)].filter(Boolean).join("\n");

/** Outlook messages: unit "message" (sliced), then one unit per embedded message; the subject goes to unit 0. */
export const msgReader: FileReader = {
	id: "msg",
	version: 1,
	exts: ["msg"],
	sniff: isCfb,
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			const m = extractMsg(bytes, { budget: budgetFor(ctx) });
			const doc = newDoc("msg");
			if (m.subject) doc.meta.subject = m.subject;
			if (m.from) doc.meta.from = m.from;
			const own = ownText(m);
			if (own) doc.units.push({ ref: "message", text: own });
			m.embedded.forEach((e, i) => {
				const t = msgText(e);
				if (t) doc.units.push({ ref: `attached message ${i + 1}`, text: t });
			});
			const r = toResult(doc, ctx, "msg", { slice: true });
			if (m.subject) r.meta.title = m.subject.trim();
			return r;
		}),
};
