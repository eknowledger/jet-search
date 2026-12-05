// Shared by the file reader tests: tiny zips built in the test, a read context, and the text of a result.
import { crc32 as zcrc32, deflateRawSync } from "node:zlib";
import { makeContext } from "../../../src/files/readers/common/budget";
import type { FileReader, FileReadResult, FileUnit, ReadContext, ReadLimits } from "../../../src/files/readers/types";

const enc = new TextEncoder();

export const crc32 = (buf: Uint8Array): number => zcrc32(buf);

export type ZipOptions = {
	/** Declared uncompressed size of every entry (a lying header). */
	lieSize?: number;
	/** Store entries instead of deflating them. */
	stored?: boolean;
};

/** A zip of the given entries (text is written as UTF-8). */
export const makeZip = (files: Record<string, string | Uint8Array>, opts: ZipOptions = {}): Uint8Array => {
	const parts: Uint8Array[] = [];
	const cd: Uint8Array[] = [];
	let off = 0;
	const names = Object.keys(files);
	for (const name of names) {
		const data = files[name]!;
		const raw = typeof data === "string" ? enc.encode(data) : data;
		const comp = opts.stored ? raw : new Uint8Array(deflateRawSync(raw));
		const nm = enc.encode(name);
		const usize = opts.lieSize ?? raw.length;
		const method = opts.stored ? 0 : 8;
		const lh = new DataView(new ArrayBuffer(30));
		lh.setUint32(0, 0x04034b50, true);
		lh.setUint16(4, 20, true);
		lh.setUint16(8, method, true);
		lh.setUint32(14, crc32(raw), true);
		lh.setUint32(18, comp.length, true);
		lh.setUint32(22, usize, true);
		lh.setUint16(26, nm.length, true);
		parts.push(new Uint8Array(lh.buffer), nm, comp);
		const ce = new DataView(new ArrayBuffer(46));
		ce.setUint32(0, 0x02014b50, true);
		ce.setUint16(4, 20, true);
		ce.setUint16(6, 20, true);
		ce.setUint16(10, method, true);
		ce.setUint32(16, crc32(raw), true);
		ce.setUint32(20, comp.length, true);
		ce.setUint32(24, usize, true);
		ce.setUint16(28, nm.length, true);
		ce.setUint32(42, off, true);
		cd.push(new Uint8Array(ce.buffer), nm);
		off += 30 + nm.length + comp.length;
	}
	const cdLen = cd.reduce((s, b) => s + b.length, 0);
	const eocd = new DataView(new ArrayBuffer(22));
	eocd.setUint32(0, 0x06054b50, true);
	eocd.setUint16(8, names.length, true);
	eocd.setUint16(10, names.length, true);
	eocd.setUint32(12, cdLen, true);
	eocd.setUint32(16, off, true);
	return concat([...parts, ...cd, new Uint8Array(eocd.buffer)]);
};

export const concat = (parts: readonly Uint8Array[]): Uint8Array => {
	const out = new Uint8Array(parts.reduce((s, b) => s + b.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
};

export const utf8 = (s: string): Uint8Array => enc.encode(s);

/** A read context with default limits, some of them overridden. */
export const ctx = (ext: string, limits: Partial<ReadLimits> = {}, over: Partial<ReadContext> = {}): ReadContext =>
	makeContext(ext, { ...over, limits: { ...makeContext(ext).limits, ...limits } });

/** Every unit's text and extra, joined: what the index sees. */
export const allText = (r: FileReadResult): string =>
	r.units.map((u) => (u.extra ? u.text + "\n" + u.extra : u.text)).join("\n");

/** Words of a text, lower case. */
export const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export const read = async (reader: FileReader, bytes: Uint8Array, ext: string, limits: Partial<ReadLimits> = {}) =>
	await reader.read(bytes, ctx(ext, limits));

/** The units a sink with these caps keeps of `units`, as the reader's sink cuts them. */
export const capped = (units: FileUnit[], maxChars: number, maxUnits: number): FileUnit[] => {
	const out: FileUnit[] = [];
	let chars = 0;
	for (const u of units) {
		if (out.length >= maxUnits) break;
		const room = maxChars - chars;
		if (u.text.length > room) {
			out.push({ n: u.n, label: u.label, text: u.text.slice(0, Math.max(0, room)) });
			break;
		}
		if (u.extra !== undefined && u.text.length + u.extra.length > room) {
			const extra = u.extra.slice(0, Math.max(0, room - u.text.length));
			out.push({ n: u.n, label: u.label, text: u.text, ...(extra ? { extra } : {}) });
			break;
		}
		chars += u.text.length + (u.extra?.length ?? 0);
		out.push(u);
	}
	return out;
};

/** A byte source over bytes, copying every read as a file would. */
export const byteSource = (b: Uint8Array): { size: number; read(o: number, n: number): Uint8Array } => ({
	size: b.length,
	read: (o, n) => b.slice(o, Math.min(b.length, o + n)),
});

/** A reader's result from its bytes and from a byte source over them: they must be the same. */
export const readBothWays = async (reader: FileReader, bytes: Uint8Array, ext: string) => {
	const whole = await reader.read(bytes, ctx(ext));
	const ranged = await reader.readSource?.(byteSource(bytes), ctx(ext));
	return { whole, ranged };
};
