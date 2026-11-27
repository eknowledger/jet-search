/**
 * Legacy Word (.doc). Word 97 and later: the piece table of the CLX in the table stream says where each run of
 * text sits in the WordDocument stream, as 8-bit (cp1252) or UTF-16 pieces. Word 6/95: the text is one run of
 * cp1252 bytes. Only the streams under the root storage are read: embedded OLE objects hold their own
 * WordDocument and table streams.
 */

import { budgetFor, type Budget } from "../../common/budget";
import { isCfb, openCfb, type Cfb } from "../../common/cfb";
import { guardSync, newDoc, toResult } from "../../common/doc";
import type { FileReader } from "../../types";

const u16 = (b: Uint8Array, o: number): number => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, o: number): number =>
	((b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16) | ((b[o + 3] ?? 0) << 24)) >>> 0;

/** A stream among the children of the root storage only. */
const rootStream = (cfb: Cfb, name: string): Uint8Array | null => {
	const seen = new Set<number>();
	const st = [cfb.entries[0]!.child];
	const want = name.toLowerCase();
	while (st.length && seen.size < 4096) {
		const i = st.pop()!;
		if (i >= cfb.entries.length || seen.has(i)) continue;
		seen.add(i);
		const e = cfb.entries[i]!;
		if (e.type === 2 && e.name.toLowerCase() === want) return cfb.stream(e);
		st.push(e.left, e.right);
	}
	return null;
};

/** Paragraph and cell marks to line ends and tabs; field and object marks (other control characters) to spaces. */
const fix = (t: string): string => {
	let o = "";
	let from = 0;
	for (let i = 0; i < t.length; i++) {
		const c = t.charCodeAt(i);
		if (c >= 0x20 || c === 0x00 || c === 0x06 || c === 0x09 || c === 0x0a) continue;
		const r = c === 0x0d ? "\n" : c === 0x07 ? "\t" : " ";
		o += t.slice(from, i) + r;
		from = i + 1;
	}
	return from === 0 ? t : o + t.slice(from);
};

export type DocText = { version: "word6" | "word97"; text: string };

export const extractDoc = (u8: Uint8Array, budget?: Budget): DocText => {
	const cfb = openCfb(u8, undefined, budget);
	const wd = rootStream(cfb, "WordDocument");
	if (!wd) throw new Error("no WordDocument");
	const ident = u16(wd, 0);
	if (ident === 0xa5dc) {
		// Word 6/95: the text is one run of cp1252 bytes between fcMin and fcMac
		const a = u32(wd, 0x18);
		const b = Math.min(u32(wd, 0x1c), wd.length);
		return { version: "word6", text: fix(new TextDecoder("windows-1252").decode(wd.subarray(a, b))) };
	}
	if (ident !== 0xa5ec) throw new Error("bad FIB");
	const flags = u16(wd, 0x0a);
	if (flags & 0x100) throw new Error("encrypted");
	const tbl = rootStream(cfb, flags & 0x200 ? "1Table" : "0Table");
	if (!tbl) throw new Error("no table stream");
	const csw = u16(wd, 32);
	let p = 34 + csw * 2;
	const cslw = u16(wd, p);
	const lw = p + 2;
	p += 2 + cslw * 4;
	p += 2; // skip cbRgFcLcb
	const fcClx = u32(wd, p + 33 * 8);
	const lcbClx = u32(wd, p + 33 * 8 + 4);
	let ccpAll = 0;
	for (const k of [3, 4, 5, 7, 8, 9, 10]) ccpAll += u32(wd, lw + k * 4);
	const clx = tbl.subarray(fcClx, fcClx + lcbClx);
	let q = 0;
	while (clx[q] === 1) q += 3 + u16(clx, q + 1);
	if (clx[q] !== 2) throw new Error("no Pcdt");
	const lcb = u32(clx, q + 1);
	const plc = clx.subarray(q + 5, q + 5 + lcb);
	// a count past the bytes that hold it is damage: never loop beyond the piece table that is there
	const n = Math.min(((lcb - 4) / 12) | 0, ((plc.length - 4) / 12) | 0);
	const parts: string[] = [];
	let got = 0;
	const d16 = new TextDecoder("utf-16le");
	const d8 = new TextDecoder("windows-1252");
	for (let i = 0; i < n && got < ccpAll; i++) {
		const len = u32(plc, (i + 1) * 4) - u32(plc, i * 4);
		let fc = u32(plc, (n + 1) * 4 + i * 8 + 2);
		const comp = (fc & 0x40000000) !== 0;
		fc &= 0x3fffffff;
		parts.push(comp ? d8.decode(wd.subarray(fc >> 1, (fc >> 1) + len)) : d16.decode(wd.subarray(fc, fc + len * 2)));
		got += len;
	}
	return { version: "word97", text: fix(parts.join("").slice(0, ccpAll || undefined)) };
};

/** Legacy Word: one unit "document", cut into slices. */
export const docReader: FileReader = {
	id: "doc",
	version: 1,
	exts: ["doc", "dot"],
	sniff: isCfb,
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			const r = extractDoc(bytes, budgetFor(ctx));
			const doc = newDoc("doc");
			doc.units.push({ ref: "document", text: r.text });
			return toResult(doc, ctx, "doc", { slice: true });
		}),
};
