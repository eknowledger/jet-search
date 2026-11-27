/**
 * Compound File Binary reader (the OLE2 container of .doc, .xls, .ppt, .msg): enough to read named streams.
 * Bounded: a sector chain longer than the file is a cycle and is refused, streams are capped, every byte read
 * is charged to the budget, and the directory tree walk is cycle-safe.
 */

import { LimitError, makeBudget, type Budget } from "./budget";

const u16 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number): number =>
	(b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

export const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

export const isCfb = (u8: Uint8Array): boolean => u8.length >= 8 && OLE_MAGIC.every((v, i) => u8[i] === v);

export type CfbEntry = {
	name: string;
	/** 1 storage, 2 stream, 5 root. */
	type: number;
	start: number;
	size: number;
	left: number;
	right: number;
	child: number;
	/** "storage/stream" for every entry reachable from the root. */
	path: string;
};

export type Cfb = {
	entries: CfbEntry[];
	stream(e: CfbEntry | undefined): Uint8Array | null;
	byName(n: string): CfbEntry | undefined;
	list(): string[];
};

export const openCfb = (u8: Uint8Array, maxStream = 256 << 20, budget: Budget = makeBudget()): Cfb => {
	if (u8.length < 512 || !isCfb(u8)) throw new Error("not OLE2");
	const ss = 1 << u16(u8, 30);
	const mss = 1 << u16(u8, 32);
	if (ss < 128 || ss > 65536 || mss < 16 || mss > ss) throw new Error("bad sector size");
	// no table can name more sectors than the file holds: larger counts are damage and are clamped
	const maxSect = Math.ceil(u8.length / ss) + 1;
	const nFat = Math.min(u32(u8, 44), maxSect);
	const dirStart = u32(u8, 48);
	const cutoff = u32(u8, 56);
	const miniStart = u32(u8, 60);
	const nMini = u32(u8, 64);
	const difStart = u32(u8, 68);
	const nDif = u32(u8, 72);
	const sect = (i: number): number => {
		const o = (i + 1) * ss;
		if (o + ss > u8.length) throw new Error("sector beyond file");
		return o;
	};
	const fatSects: number[] = [];
	for (let i = 0; i < 109 && fatSects.length < nFat; i++) fatSects.push(u32(u8, 76 + i * 4));
	let d = difStart;
	const difSeen = new Set<number>();
	for (let k = 0; k < nDif && k < maxSect && d < 0xfffffffa && fatSects.length < nFat; k++) {
		if (difSeen.has(d)) throw new Error("cyclic sector chain");
		difSeen.add(d);
		budget.tick();
		const o = sect(d);
		for (let i = 0; i < ss / 4 - 1 && fatSects.length < nFat; i++) fatSects.push(u32(u8, o + i * 4));
		d = u32(u8, o + ss - 4);
	}
	const fat = new Uint32Array((fatSects.length * ss) / 4);
	fatSects.forEach((s, k) => {
		const o = sect(s);
		for (let i = 0; i < ss / 4; i++) fat[(k * ss) / 4 + i] = u32(u8, o + i * 4);
	});
	const maxChain = Math.ceil(u8.length / Math.min(ss, mss)) + 2; // a chain cannot be longer than the file: a longer one is a cycle
	const chain = (start: number, table: Uint32Array): number[] => {
		const out: number[] = [];
		let s = start;
		let n = 0;
		while (s < 0xfffffffa && s < table.length) {
			if (n++ > maxChain) throw new Error("cyclic sector chain");
			out.push(s);
			s = table[s]!;
			budget.tick();
		}
		return out;
	};
	const readChain = (start: number, size?: number): Uint8Array => {
		const ch = chain(start, fat);
		const len = Math.min(ch.length * ss, size ?? Infinity);
		budget.charge(len);
		const out = new Uint8Array(len);
		let p = 0;
		for (const s of ch) {
			const o = sect(s);
			const l = Math.min(ss, out.length - p);
			if (l <= 0) break;
			out.set(u8.subarray(o, o + l), p);
			p += l;
		}
		return out;
	};
	const dir = readChain(dirStart, Math.min(1 << 24, budget.L.maxEntries * 128));
	const entries: CfbEntry[] = [];
	const d16 = new TextDecoder("utf-16le");
	for (let o = 0; o + 128 <= dir.length; o += 128) {
		const nl = u16(dir, o + 64);
		const name = d16.decode(dir.subarray(o, o + Math.min(62, Math.max(0, nl - 2))));
		entries.push({
			name,
			type: dir[o + 66]!,
			start: u32(dir, o + 116),
			// version 3 files (512-byte sectors) may hold garbage in the high half of the size: it is ignored
			size: u32(dir, o + 120) + (ss === 512 ? 0 : u32(dir, o + 124) * 4294967296),
			left: u32(dir, o + 68),
			right: u32(dir, o + 72),
			child: u32(dir, o + 76),
			path: "",
		});
	}
	if (!entries.length) throw new Error("empty directory");
	let mini: Uint8Array | null = null;
	let miniFat: Uint32Array | null = null;
	const loadMini = (): [Uint8Array, Uint32Array] => {
		if (!mini || !miniFat) {
			const root = entries[0]!;
			mini = readChain(root.start, root.size);
			const mf = readChain(miniStart, nMini * ss);
			miniFat = new Uint32Array(mf.buffer, mf.byteOffset, mf.length >> 2);
		}
		return [mini, miniFat];
	};
	const stream = (e: CfbEntry | undefined): Uint8Array | null => {
		if (!e || e.type !== 2) return null;
		if (e.size > maxStream) throw new LimitError("entry", "stream too large");
		budget.entry(e.size);
		if (e.size < cutoff) {
			const [m, mf] = loadMini();
			const ch = chain(e.start, mf);
			const out = new Uint8Array(Math.min(e.size, ch.length * mss)); // never more than the chain can hold
			let p = 0;
			for (const s of ch) {
				const o = s * mss;
				const len = Math.min(mss, e.size - p);
				if (len <= 0) break;
				out.set(m.subarray(o, o + len), p);
				p += len;
			}
			return out;
		}
		return readChain(e.start, e.size);
	};
	// The directory tree: e.path = "storage/stream" for every reachable entry (an iterative walk of the sibling
	// trees, cycle-safe, bounded by the entry count).
	{
		const seen = new Set<number>([0]);
		const reached = new Set<number>([0]);
		const st: [number, string][] = [[entries[0]!.child, ""]];
		while (st.length) {
			const [first, prefix] = st.pop()!;
			const sib = [first];
			while (sib.length) {
				const k = sib.pop()!;
				if (k >= entries.length || seen.has(k)) continue;
				seen.add(k);
				budget.tick();
				const e = entries[k]!;
				e.path = prefix + e.name;
				reached.add(k);
				if (e.type === 1) st.push([e.child, e.path + "/"]);
				sib.push(e.left, e.right);
			}
		}
		entries.forEach((e, k) => {
			if (!reached.has(k)) e.path = e.name;
		});
	}
	return {
		entries,
		stream,
		byName: (n: string) =>
			entries.find((e) => e.type === 2 && e.name === n) ??
			entries.find((e) => e.type === 2 && e.name.toLowerCase() === n.toLowerCase()),
		list: () => entries.filter((e) => e.type === 2).map((e) => e.name),
	};
};
