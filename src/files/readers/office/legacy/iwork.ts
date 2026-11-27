/**
 * Apple iWork (.pages, .numbers, .key). Since 2013 the files are zips of Index/*.iwa: chunks of headerless
 * Snappy holding protobuf records (archive info, then payloads). Text storages (type 2001) give the document
 * text, table string lists (type 6005) the cell strings. A bundle saved as a file holds Index.zip inside;
 * iWork '09 files hold index.xml (or index.apxl) instead.
 */

import { budgetFor, makeBudget, type Budget } from "../../common/budget";
import { guard, newDoc } from "../../common/doc";
import { openZipFor, scanEntry } from "../../common/parts";
import { attr } from "../../common/xml";
import type { Zip } from "../../common/zip";
import type { FileReader, FileReadResult, ReadContext } from "../../types";
import { addSliced, checkDeadline, finish, startSink } from "../zipkind";

/** Most bytes one .iwa file may decompress to. */
const IWA_MAX = 256e6;

/**
 * Snappy expands at most about 21 times (a 3-byte copy tag gives 64 bytes): a block that declares more than this
 * many times its stored size is lying, and its declared size is never allocated.
 */
const SNAPPY_RATIO = 32;

/**
 * One raw Snappy block, bounded: every literal and copy must stay inside the input block and the declared
 * output, lengths are read unsigned, the output is charged to the budget before it is allocated.
 */
export const snappyRaw = (src: Uint8Array, start: number, end: number, budget: Budget = makeBudget()): Uint8Array => {
	const stop = Math.min(end, src.length);
	let p = start;
	let ulen = 0;
	let shift = 0;
	for (;;) {
		if (p >= stop || shift > 35) throw new Error("bad snappy length");
		const b = src[p++]!;
		ulen += (b & 0x7f) * 2 ** shift;
		shift += 7;
		if (!(b & 0x80)) break;
	}
	if (ulen > IWA_MAX || ulen > (stop - start) * SNAPPY_RATIO + 64) throw new Error("bad snappy length");
	budget.charge(ulen);
	const out = new Uint8Array(ulen);
	let o = 0;
	while (p < stop) {
		budget.tick();
		const tag = src[p++]!;
		const t = tag & 3;
		if (t === 0) {
			let len = tag >> 2;
			if (len >= 60) {
				const nb = len - 59;
				if (p + nb > stop) throw new Error("bad snappy literal");
				len = 0;
				for (let k = 0; k < nb; k++) len += src[p++]! * 2 ** (8 * k);
			}
			len += 1;
			if (p + len > stop || o + len > ulen) throw new Error("bad snappy literal");
			out.set(src.subarray(p, p + len), o);
			p += len;
			o += len;
		} else {
			let len: number;
			let off: number;
			if (t === 1) {
				if (p + 1 > stop) throw new Error("bad snappy copy");
				len = ((tag >> 2) & 7) + 4;
				off = ((tag >> 5) << 8) | src[p++]!;
			} else if (t === 2) {
				if (p + 2 > stop) throw new Error("bad snappy copy");
				len = (tag >> 2) + 1;
				off = src[p]! | (src[p + 1]! << 8);
				p += 2;
			} else {
				if (p + 4 > stop) throw new Error("bad snappy copy");
				len = (tag >> 2) + 1;
				off = src[p]! + src[p + 1]! * 256 + src[p + 2]! * 65536 + src[p + 3]! * 16777216;
				p += 4;
			}
			if (off === 0 || off > o) throw new Error("bad snappy offset");
			if (o + len > ulen) throw new Error("bad snappy copy");
			for (let k = 0; k < len; k++, o++) out[o] = out[o - off]!;
		}
	}
	return out;
};

/** An .iwa file: chunks of [0x00][length, 24 bits little-endian][Snappy block]. */
export const iwaDecompress = (u8: Uint8Array, budget: Budget = makeBudget()): Uint8Array => {
	const parts: Uint8Array[] = [];
	let p = 0;
	let total = 0;
	while (p + 4 <= u8.length) {
		budget.tick();
		const len = u8[p + 1]! | (u8[p + 2]! << 8) | (u8[p + 3]! << 16);
		const b = snappyRaw(u8, p + 4, p + 4 + len, budget);
		parts.push(b);
		total += b.length;
		p += 4 + len;
		if (total > IWA_MAX) throw new Error("iwa too large");
	}
	const out = new Uint8Array(total);
	let o = 0;
	for (const b of parts) {
		out.set(b, o);
		o += b.length;
	}
	return out;
};

const varint = (b: Uint8Array, start: number): [number, number] => {
	let p = start;
	let v = 0;
	let s = 0;
	for (;;) {
		const x = b[p++] ?? 0;
		v += (x & 0x7f) * 2 ** s;
		s += 7;
		if (!(x & 0x80)) break;
	}
	return [v, p];
};

type Field = [number, number, number | Uint8Array];

/** Protobuf fields: [field number, wire type, value or bytes]. */
const fields = function* (b: Uint8Array, start: number, end: number): Generator<Field> {
	let p = start;
	while (p < end) {
		let k: number;
		[k, p] = varint(b, p);
		const f = (k / 8) | 0;
		const w = k & 7;
		if (w === 0) {
			let v: number;
			[v, p] = varint(b, p);
			yield [f, 0, v];
		} else if (w === 2) {
			let l: number;
			[l, p] = varint(b, p);
			yield [f, 2, b.subarray(p, p + l)];
			p += l;
		} else if (w === 1) {
			yield [f, 1, b.subarray(p, p + 8)];
			p += 8;
		} else if (w === 5) {
			yield [f, 5, b.subarray(p, p + 4)];
			p += 4;
		} else return;
	}
};

export type IwaObject = { id: number; type: number; payload: Uint8Array };

/** The records of a decompressed .iwa: { id, type, payload }. */
export const iwaObjects = function* (b: Uint8Array): Generator<IwaObject> {
	let p = 0;
	while (p < b.length) {
		let al: number;
		[al, p] = varint(b, p);
		const ai = b.subarray(p, p + al);
		p += al;
		let id = 0;
		const mis: { type: number; len: number }[] = [];
		for (const [f, w, v] of fields(ai, 0, ai.length)) {
			if (f === 1 && typeof v === "number") id = v;
			else if (f === 2 && w === 2 && typeof v !== "number") {
				let type = 0;
				let len = 0;
				for (const [g, , x] of fields(v, 0, v.length)) {
					if (typeof x !== "number") continue;
					if (g === 1) type = x;
					else if (g === 3) len = x;
				}
				mis.push({ type, len });
			}
		}
		let q = p;
		for (const m of mis) {
			yield { id, type: m.type, payload: b.subarray(q, q + m.len) };
			q += m.len;
		}
		p = q;
	}
};

const utf8 = new TextDecoder("utf-8", { fatal: true });
const str = (v: number | Uint8Array): string | null => {
	if (typeof v === "number") return null;
	try {
		return utf8.decode(v);
	} catch {
		return null;
	}
};

export const iworkFromZip = async (outer: Zip, ctx: ReadContext): Promise<FileReadResult> => {
	const doc = newDoc("iwork");
	let zip = outer;
	// a bundle saved as one file: <name>.key/Index.zip (a stored zip inside the zip)
	const nested = [...zip.entries.keys()].find((n) => /(^|\/)Index\.zip$/i.test(n));
	if (nested) zip = await openZipFor(await zip.bytes(zip.get(nested)!), ctx);
	const keys = [...zip.entries.keys()];
	// iWork '09: index.xml (text in sf:p, Numbers strings in sfa:s)
	const xmlEntry = zip.get("index.xml") ?? zip.get("index.apxl");
	if (!nested && xmlEntry && !keys.some((n) => /\.iwa$/i.test(n))) {
		let text = "";
		let inP = 0;
		await scanEntry(zip, xmlEntry, {
			open(n, a) {
				if (n === "sf:p") inP++;
				else if ((n === "sf:t" || n === "sf:ct") && attr(a, "sfa:s")) text += String(attr(a, "sfa:s")) + "\n";
				else if (n === "sf:br" && inP) text += "\n";
			},
			close(n) {
				if (n === "sf:p") {
					inP--;
					text += "\n";
				}
			},
			text(t) {
				if (inP) text += t;
			},
		});
		if (text.trim()) doc.units.push({ ref: "document", text });
	} else {
		const names = keys.filter((n) => /(^|\/)Index\/.*\.iwa$/i.test(n));
		if (!names.length) throw new Error("no iwa");
		const storages: string[] = [];
		const tableStrings: string[] = [];
		const budget = budgetFor(ctx);
		for (const n of names) {
			const raw = await zip.bytes(zip.get(n)!);
			const b = iwaDecompress(raw, budget);
			for (const o of iwaObjects(b)) {
				if (o.type === 2001) {
					// TSWP.StorageArchive: repeated string text = 3
					let t = "";
					for (const [f, w, v] of fields(o.payload, 0, o.payload.length))
						if (f === 3 && w === 2) {
							const s = str(v);
							if (s) t += s;
						}
					if (t.trim()) storages.push(t);
				} else if (o.type === 6005) {
					// TST.TableDataList: entries (3) { key = 1, refcount = 2, string = 3 }
					for (const [f, w, v] of fields(o.payload, 0, o.payload.length)) {
						if (f !== 3 || w !== 2 || typeof v === "number") continue;
						for (const [g, w2, x] of fields(v, 0, v.length))
							if (g === 3 && w2 === 2) {
								const s = str(x);
								if (s?.trim()) tableStrings.push(s);
							}
					}
				}
			}
		}
		const text = storages.map((s) => s.replace(/\uFFFC/g, " ").replace(/[\u2028\u2029]/g, "\n")).join("\n");
		if (text) doc.units.push({ ref: "document", text });
		if (tableStrings.length) doc.units.push({ ref: "tables", text: tableStrings.join("\n") });
	}
	const sink = startSink(doc, ctx);
	for (const u of doc.units) if (!addSliced(sink, u.ref, u.text)) break;
	return finish(doc, sink, "iwork");
};

export const iworkReader: FileReader = {
	id: "iwork",
	version: 1,
	exts: ["pages", "key", "numbers"],
	read: (bytes, ctx) =>
		guard(bytes, ctx, async () => {
			checkDeadline(ctx);
			return iworkFromZip(await openZipFor(bytes, ctx), ctx);
		}),
};
