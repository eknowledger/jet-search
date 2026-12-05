/**
 * Streaming ZIP reader, no dependency: central directory, zip64, stored and deflate entries. Bounded: entry
 * count, directory size, output per entry and per archive, expansion ratio (declared, and real output against
 * real input, for headers that lie), and a deadline.
 */

import type { ByteSource } from "../types";
import { InflateLimitError, inflateRaw } from "./inflate";

export type ZipErrorCode = "notzip" | "corrupt" | "limit" | "time" | "encrypted" | "method" | "kind";

export class ZipError extends Error {
	readonly code: ZipErrorCode;
	constructor(message: string, code: ZipErrorCode) {
		super(message);
		this.code = code;
		this.name = "ZipError";
	}
}

export type ZipLimits = {
	/** Central directory entries. */
	maxEntries: number;
	/** Central directory size. */
	maxCdBytes: number;
	/** Uncompressed bytes of one entry that is inflated. */
	maxEntryOut: number;
	/** Inflated bytes per archive. */
	maxTotalOut: number;
	/** Entries that expand more than this are refused (declared sizes, and the real output against the real input). */
	maxRatio: number;
	/** Wall-clock budget for everything read from the archive, in milliseconds (0: none). */
	ms: number;
	chunk: number;
	/** Entries up to this size are inflated in one synchronous call. */
	syncBelow: number;
	/** A counter shared with every other part of the same file read (embedded documents, pictures). */
	shared?: { used: number; readonly max: number };
};

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
	maxEntries: 100000,
	maxCdBytes: 64 << 20,
	maxEntryOut: 256 << 20,
	maxTotalOut: 1024 << 20,
	maxRatio: 1000,
	ms: 60000,
	chunk: 256 << 10,
	syncBelow: 8192,
};

/** Where the archive bytes come from: whole bytes in memory, or ranged reads of a blob. */
export type ZipSource = { size: number; read(off: number, len: number): Promise<Uint8Array> };

export const fromBytes = (u8: Uint8Array): ZipSource => ({
	size: u8.length,
	read: (off, len) => Promise.resolve(u8.subarray(off, Math.min(off + len, u8.length))),
});

/** A source over a reader's byte source (ranged reads in the extraction worker). */
export const fromByteSource = (src: ByteSource): ZipSource => ({
	size: src.size,
	read: (off, len) => Promise.resolve(src.read(off, len)),
});

export const fromBlob = (blob: Blob): ZipSource => ({
	size: blob.size,
	read: async (off, len) => new Uint8Array(await blob.slice(off, off + len).arrayBuffer()),
});

export type ZipEntry = {
	name: string;
	method: number;
	flags: number;
	csize: number;
	usize: number;
	/** Offset of the local header. */
	lh: number;
	encrypted: boolean;
};

export type StreamOptions = { maxOut?: number };

export type Zip = {
	entries: Map<string, ZipEntry>;
	stream(en: ZipEntry, opts?: StreamOptions): AsyncGenerator<Uint8Array>;
	bytes(en: ZipEntry, opts?: StreamOptions): Promise<Uint8Array>;
	textChunks(en: ZipEntry, opts?: StreamOptions): AsyncGenerator<string>;
	/** The entry of that name, else the first whose name matches without case. */
	get(name: string): ZipEntry | undefined;
	find(re: RegExp): ZipEntry | undefined;
	totalOut(): number;
	limits: ZipLimits;
};

const u16 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number): number =>
	(b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const u64 = (b: Uint8Array, o: number): number => u32(b, o) + u32(b, o + 4) * 4294967296;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const latin1 = new TextDecoder("windows-1252");

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const openZip = async (src: ZipSource, limits: Partial<ZipLimits> = {}): Promise<Zip> => {
	const L: ZipLimits = { ...DEFAULT_ZIP_LIMITS, ...limits };
	const t0 = performance.now();
	const size = src.size;
	if (size < 22) throw new ZipError("too small", "notzip");
	// 1. End of central directory: the last 22 + 65535 bytes.
	const tailLen = Math.min(size, 22 + 65535);
	const tailOff = size - tailLen;
	const tail = await src.read(tailOff, tailLen);
	let e = -1;
	for (let i = tail.length - 22; i >= 0; i--) {
		if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) {
			const clen = u16(tail, i + 20);
			if (i + 22 + clen <= tail.length) {
				e = i; // the comment length must fit
				break;
			}
		}
	}
	if (e < 0) {
		// Password-protected Office files are compound files holding "EncryptedPackage" and "EncryptionInfo" (UTF-16LE names).
		const head = await src.read(0, Math.min(size, 1 << 16));
		if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) {
			let h = "";
			for (let i = 0; i < head.length; i += 2) h += String.fromCharCode(head[i]!); // every other byte: an ASCII view of UTF-16LE names
			if (h.includes("EncryptedPackage") || h.includes("EncryptionInfo"))
				throw new ZipError("password-protected Office file", "encrypted");
		}
		throw new ZipError("no end-of-central-directory", "notzip");
	}
	let nEntries = u16(tail, e + 10);
	let cdSize = u32(tail, e + 12);
	let cdOff = u32(tail, e + 16);
	// 2. zip64. cdEnd: where the central directory must end (start of the end record, or of the zip64 record).
	let cdEnd = tailOff + e;
	if (nEntries === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
		const li = e - 20;
		if (li >= 0 && u32(tail, li) === 0x07064b50) {
			const z64off = u64(tail, li + 8);
			const z = await src.read(z64off, 56);
			if (z.length < 56 || u32(z, 0) !== 0x06064b50) throw new ZipError("bad zip64 record", "corrupt");
			nEntries = u64(z, 32);
			cdSize = u64(z, 40);
			cdOff = u64(z, 48);
			cdEnd = tailOff + li - 56;
		}
	}
	// Writers that prepend data (self-extractors) shift the offsets: correct them by the real position of the end record.
	let shift = 0;
	if (cdOff + cdSize < cdEnd) shift = cdEnd - (cdOff + cdSize);
	if (nEntries > L.maxEntries) throw new ZipError("too many entries", "limit");
	if (cdSize > L.maxCdBytes || cdOff + shift + cdSize > size) throw new ZipError("bad central directory", "corrupt");
	const cd = await src.read(cdOff + shift, cdSize);
	const entries = new Map<string, ZipEntry>();
	let p = 0;
	for (let i = 0; i < nEntries; i++) {
		if (p + 46 > cd.length || u32(cd, p) !== 0x02014b50) break; // tolerate a truncated directory
		const flags = u16(cd, p + 8);
		const method = u16(cd, p + 10);
		let csize = u32(cd, p + 20);
		let usize = u32(cd, p + 24);
		let lh = u32(cd, p + 42);
		const nl = u16(cd, p + 28);
		const el = u16(cd, p + 30);
		const cl = u16(cd, p + 32);
		if (p + 46 + nl + el + cl > cd.length) break;
		const nb = cd.subarray(p + 46, p + 46 + nl);
		let name: string;
		try {
			name = utf8.decode(nb);
		} catch {
			name = latin1.decode(nb);
		}
		// zip64 extra field
		let q = p + 46 + nl;
		const qe = q + el;
		while (q + 4 <= qe) {
			const id = u16(cd, q);
			const sz = u16(cd, q + 2);
			if (id === 1) {
				let r = q + 4;
				if (usize === 0xffffffff) {
					usize = u64(cd, r);
					r += 8;
				}
				if (csize === 0xffffffff) {
					csize = u64(cd, r);
					r += 8;
				}
				if (lh === 0xffffffff) lh = u64(cd, r);
			}
			q += 4 + sz;
		}
		p += 46 + nl + el + cl;
		if (name.indexOf("\\") >= 0) name = name.replace(/\\/g, "/"); // some writers use backslashes
		if (name.endsWith("/")) continue; // a directory
		entries.set(name, { name, method, flags, csize, usize, lh: lh + shift, encrypted: (flags & 1) !== 0 });
	}
	let totalOut = 0;
	let lower: Map<string, ZipEntry> | null = null;
	const get = (name: string): ZipEntry | undefined => {
		const en = entries.get(name);
		if (en) return en;
		if (!lower) {
			lower = new Map();
			for (const [k, v] of entries) lower.set(k.toLowerCase(), v);
		}
		return lower.get(name.toLowerCase());
	};

	const dataStart = async (en: ZipEntry): Promise<number> => {
		const h = await src.read(en.lh, 30);
		if (h.length < 30 || u32(h, 0) !== 0x04034b50) throw new ZipError("bad local header " + en.name, "corrupt");
		return en.lh + 30 + u16(h, 26) + u16(h, 28);
	};

	/** Inflated chunks of one entry, bounded. */
	const stream = async function* (en: ZipEntry, opts: StreamOptions = {}): AsyncGenerator<Uint8Array> {
		if (en.encrypted) throw new ZipError("encrypted entry", "encrypted");
		if (en.method !== 0 && en.method !== 8) throw new ZipError("unsupported method " + String(en.method), "method");
		// A small entry may not expand past twice its listed size (64 KB at least), however many bytes it stores.
		const listedSmall = en.usize <= L.syncBelow;
		const maxOut = Math.min(
			opts.maxOut ?? L.maxEntryOut,
			L.maxEntryOut,
			listedSmall ? Math.max(1 << 16, en.usize * 2) : Infinity,
		);
		if (en.method === 8 && en.csize > 0 && en.usize / en.csize > L.maxRatio && en.usize > 1 << 20)
			throw new ZipError("ratio too high " + en.name, "limit");
		const start = await dataStart(en);
		if (start + en.csize > size) throw new ZipError("entry beyond file", "corrupt");
		let pos = 0;
		let out = 0;
		const raw = async function* (): AsyncGenerator<Uint8Array, void, unknown> {
			while (pos < en.csize) {
				const b = await src.read(start + pos, Math.min(L.chunk, en.csize - pos));
				if (!b.length) throw new ZipError("short read", "corrupt");
				pos += b.length;
				yield b;
			}
		};
		const account = (n: number): void => {
			out += n;
			totalOut += n;
			if (out > maxOut) throw new ZipError("entry output limit " + en.name, "limit");
			if (totalOut > L.maxTotalOut) throw new ZipError("archive output limit", "limit");
			if (L.shared && (L.shared.used += n) > L.shared.max) throw new ZipError("file inflate limit", "limit");
			if (L.ms && performance.now() - t0 > L.ms) throw new ZipError("time budget exceeded", "time");
			if (en.method === 8 && out > 1 << 20 && pos > 0 && out / pos > L.maxRatio * 4)
				throw new ZipError("real expansion ratio too high " + en.name, "limit"); // the header lied about the size
		};
		if (en.method === 0) {
			for await (const b of raw()) {
				account(b.length);
				yield b;
			}
			return;
		}
		// A small entry is inflated at once, unless its stored bytes are many (a listed size that lies): those are
		// inflated as they are read, as a large entry is.
		const small = listedSmall && en.csize <= L.chunk;
		if (small || typeof DecompressionStream === "undefined") {
			// a small entry (or an old WebView): one synchronous inflate, of its stored bytes read in chunks
			const parts: Uint8Array[] = [];
			for await (const b of raw()) parts.push(b);
			const comp = parts.length === 1 ? (parts[0] as Uint8Array) : concatBytes(parts);
			let o: Uint8Array;
			try {
				o = inflateRaw(comp, maxOut, en.usize);
			} catch (err) {
				if (err instanceof InflateLimitError) throw new ZipError("entry output limit " + en.name, "limit");
				throw new ZipError("inflate failed " + en.name + ": " + errMessage(err), "corrupt");
			}
			account(o.length);
			yield o;
			return;
		}
		const it = raw();
		const rs = new ReadableStream<Uint8Array>({
			async pull(c) {
				const { value, done } = await it.next();
				if (done) c.close();
				else c.enqueue(value);
			},
		});
		const reader = rs
			.pipeThrough(
				new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>,
			)
			.getReader();
		try {
			for (;;) {
				const { value, done } = await reader.read();
				if (done) break;
				account(value.length);
				yield value;
			}
		} catch (err) {
			if (err instanceof ZipError) throw err;
			throw new ZipError("inflate failed " + en.name + ": " + errMessage(err), "corrupt");
		} finally {
			reader.cancel().catch(() => undefined);
		}
	};

	const bytes = async (en: ZipEntry, opts?: StreamOptions): Promise<Uint8Array> => {
		const parts: Uint8Array[] = [];
		let n = 0;
		for await (const c of stream(en, opts)) {
			parts.push(c);
			n += c.length;
		}
		if (parts.length === 1) return parts[0]!;
		const o = new Uint8Array(n);
		let k = 0;
		for (const c of parts) {
			o.set(c, k);
			k += c.length;
		}
		return o;
	};

	/** Decoded text of an entry, in chunks (UTF-8, or UTF-16 by byte-order mark or XML declaration). */
	const textChunks = async function* (en: ZipEntry, opts?: StreamOptions): AsyncGenerator<string> {
		let dec: TextDecoder | null = null;
		for await (const c of stream(en, opts)) {
			dec ??= new TextDecoder(sniffXmlEncoding(c), { fatal: false });
			const s = dec.decode(c, { stream: true });
			if (s) yield s;
		}
		if (dec) {
			const s = dec.decode();
			if (s) yield s;
		}
	};

	return {
		entries,
		stream,
		bytes,
		textChunks,
		get,
		find(re: RegExp) {
			for (const [k, v] of entries) if (re.test(k)) return v;
			return undefined;
		},
		totalOut: () => totalOut,
		limits: L,
	};
};

/** One buffer of all the parts, in order. */
const concatBytes = (parts: readonly Uint8Array[]): Uint8Array => {
	let n = 0;
	for (const p of parts) n += p.length;
	const out = new Uint8Array(n);
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
};

/** The text encoding of an XML part, from its byte-order mark or its declaration; UTF-8 otherwise. */
export const sniffXmlEncoding = (b: Uint8Array): string => {
	if (b[0] === 0xff && b[1] === 0xfe) return "utf-16le";
	if (b[0] === 0xfe && b[1] === 0xff) return "utf-16be";
	if (b[0] === 0x3c && b[1] === 0) return "utf-16le";
	if (b[0] === 0 && b[1] === 0x3c) return "utf-16be";
	if (b[0] === 0x3c && b[1] === 0x3f) {
		let h = "";
		for (let i = 0; i < Math.min(b.length, 120); i++) h += String.fromCharCode(b[i]!);
		const m = /^<\?xml[^>]*?encoding\s*=\s*["']([A-Za-z0-9_.:-]+)/.exec(h);
		if (m) {
			try {
				new TextDecoder(m[1]);
				return m[1]!;
			} catch {
				// an unknown label: fall back to UTF-8
			}
		}
	}
	return "utf-8";
};
