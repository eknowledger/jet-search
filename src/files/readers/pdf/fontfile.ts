// Font program readers, only for recovering text: CFF built-in encoding + charset names, Type 1 cleartext encoding, TrueType cmap (gid -> unicode).
// Malformed fonts may throw (out-of-range reads of a DataView, missing index entries); callers catch.
import { CFF_STD_STRINGS } from "./cffstd";

type CffIndex = { items: [number, number][]; end: number };

const cffIndex = (b: Uint8Array, p: number): CffIndex => {
	const count = (b[p]! << 8) | b[p + 1]!;
	if (!count) return { items: [], end: p + 2 };
	const os = b[p + 2]!;
	const offs: number[] = [];
	let q = p + 3;
	for (let i = 0; i <= count; i++) {
		let v = 0;
		for (let k = 0; k < os; k++) v = v * 256 + b[q++]!;
		offs.push(v);
	}
	const base = q - 1;
	const items: [number, number][] = [];
	for (let i = 0; i < count; i++) items.push([base + offs[i]!, base + offs[i + 1]!]);
	return { items, end: base + offs[count]! };
};

/** A CFF dict: operator (two-byte operators as 1200 + second byte) to its operands. Real numbers read as 0. */
const cffDict = (b: Uint8Array, s: number, e: number): Map<number, number[]> => {
	const d = new Map<number, number[]>();
	let st: number[] = [];
	for (let p = s; p < e;) {
		const c = b[p++]!;
		if (c <= 21) {
			let op = c;
			if (c === 12) op = 1200 + b[p++]!;
			d.set(op, st);
			st = [];
		} else if (c === 28) {
			st.push((((b[p]! << 8) | b[p + 1]!) << 16) >> 16);
			p += 2;
		} else if (c === 29) {
			st.push((b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!);
			p += 4;
		} else if (c === 30) {
			let done = false;
			while (!done && p < e) {
				const v = b[p++]!;
				if ((v & 15) === 15 || v >> 4 === 15) done = true;
			}
			st.push(0);
		} else if (c >= 32 && c <= 246) st.push(c - 139);
		else if (c >= 247 && c <= 250) st.push((c - 247) * 256 + b[p++]! + 108);
		else if (c >= 251 && c <= 254) st.push(-(c - 251) * 256 - b[p++]! - 108);
	}
	return d;
};

export type CffInfo = {
	/** Glyph name per code of the built-in encoding ("" when none). */
	codeToName: string[];
	/** Glyph name per glyph id; null for CID-keyed fonts. */
	gidToName: string[] | null;
	isCID: boolean;
	nGlyphs: number;
	/** CID per glyph id (the charset) for CID-keyed fonts. */
	gidToCid: number[] | null;
};

/** Parse the parts of a bare CFF font that name glyphs: charset, built-in encoding and string index. */
export const parseCFF = (b: Uint8Array): CffInfo => {
	const hdr = b[2]!;
	const nameIdx = cffIndex(b, hdr);
	const topIdx = cffIndex(b, nameIdx.end);
	const strIdx = cffIndex(b, topIdx.end);
	const top = cffDict(b, topIdx.items[0]![0], topIdx.items[0]![1]);
	const sidName = (sid: number): string => {
		if (sid < 391) return CFF_STD_STRINGS[sid]!;
		const it = strIdx.items[sid - 391];
		return it ? String.fromCharCode(...b.subarray(it[0], it[1])) : "";
	};
	const csOff = (top.get(17) || [0])[0]!;
	const cs = cffIndex(b, csOff);
	const nG = cs.items.length;
	const isCID = top.has(1230);
	const chOff = (top.get(15) || [0])[0]!;
	const gidToSid = Array.from<number>({ length: nG }).fill(0);
	if (chOff > 2) {
		let p = chOff;
		const fmt = b[p++]!;
		let g = 1;
		if (fmt === 0) {
			while (g < nG) {
				gidToSid[g++] = (b[p]! << 8) | b[p + 1]!;
				p += 2;
			}
		} else {
			while (g < nG && p < b.length) {
				let sid = (b[p]! << 8) | b[p + 1]!;
				p += 2;
				let nl: number;
				if (fmt === 1) nl = b[p++]!;
				else {
					nl = (b[p]! << 8) | b[p + 1]!;
					p += 2;
				}
				for (let k = 0; k <= nl && g < nG; k++) gidToSid[g++] = sid++;
			}
		}
	} else {
		for (let g = 0; g < nG; g++) gidToSid[g] = g;
	}
	const gidToName = isCID ? null : gidToSid.map(sidName);
	const codeToName = Array.from<string>({ length: 256 }).fill("");
	if (gidToName) {
		const eOff = (top.get(16) || [0])[0]!;
		if (eOff <= 1) {
			for (let c = 32; c <= 126; c++) codeToName[c] = sidName(c - 31);
		} else {
			let p = eOff;
			const fmt = b[p++]!;
			const f = fmt & 0x7f;
			let g = 1;
			if (f === 0) {
				const n = b[p++]!;
				for (let i = 0; i < n; i++) {
					const c = b[p++]!;
					if (g < nG) codeToName[c] = gidToName[g++]!;
				}
			} else {
				const n = b[p++]!;
				for (let i = 0; i < n; i++) {
					const first = b[p++]!,
						nl = b[p++]!;
					for (let k = 0; k <= nl && g < nG; k++) {
						if (first + k < 256) codeToName[first + k] = gidToName[g]!;
						g++;
					}
				}
			}
			if (fmt & 0x80) {
				const n = b[p++]!;
				for (let i = 0; i < n; i++) {
					const c = b[p++]!;
					const sid = (b[p]! << 8) | b[p + 1]!;
					p += 2;
					codeToName[c] = sidName(sid);
				}
			}
		}
	}
	return { codeToName, gidToName, isCID, nGlyphs: nG, gidToCid: isCID ? gidToSid : null };
};

export type Type1Encoding = { standard: boolean; codeToName: string[]; n?: number };

/** Type 1 (PFA/PFB): read the built-in encoding from the clear-text part. */
export const parseType1Encoding = (b: Uint8Array): Type1Encoding => {
	const end = Math.min(b.length, 30000);
	const head = new TextDecoder("latin1").decode(b.subarray(0, end));
	const ee = head.indexOf("eexec");
	const clear = ee > 0 ? head.slice(0, ee) : head;
	const codeToName = Array.from<string>({ length: 256 }).fill("");
	if (/\/Encoding\s+StandardEncoding\s+def/.test(clear)) return { standard: true, codeToName };
	const re = /dup\s+(\d+)\s*\/(\S+)\s+put/g;
	let n = 0;
	for (let m = re.exec(clear); m; m = re.exec(clear)) {
		if (+m[1]! < 256) {
			codeToName[+m[1]!] = m[2]!;
			n++;
		}
	}
	return { standard: false, codeToName, n };
};

/**
 * TrueType: build gid -> unicode string by inverting the best unicode cmap.
 * lim.deadline: `performance.now()` value (0 = none); lim.codes: total code-point iterations across all segments and groups (default 0x110000).
 */
export const parseTrueTypeGidToUni = (
	b: Uint8Array,
	lim: { deadline?: number; codes?: number } = {},
): Map<number, string> | null => {
	let left = lim.codes || 0x110000,
		tick = 0;
	const deadline = lim.deadline || 0;
	const spend = (): boolean => {
		if (--left < 0) return false;
		if (deadline && (++tick & 4095) === 0 && performance.now() > deadline) {
			left = -1;
			return false;
		}
		return true;
	};
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	let base = 0;
	if (dv.getUint32(0) === 0x74746366) base = dv.getUint32(12);
	const nt = dv.getUint16(base + 4);
	let cmapOff = -1;
	for (let i = 0; i < nt; i++) {
		const o = base + 12 + i * 16;
		if (dv.getUint32(o) === 0x636d6170) {
			cmapOff = dv.getUint32(o + 8);
			break;
		}
	}
	if (cmapOff < 0) return null;
	const n = dv.getUint16(cmapOff + 2);
	let best = -1,
		bestScore = -1;
	for (let i = 0; i < n; i++) {
		const pid = dv.getUint16(cmapOff + 4 + i * 8),
			eid = dv.getUint16(cmapOff + 6 + i * 8),
			off = dv.getUint32(cmapOff + 8 + i * 8);
		const sc =
			pid === 3 && eid === 10 ? 4 : pid === 3 && eid === 1 ? 3 : pid === 0 ? 2 : pid === 3 && eid === 0 ? 1 : 0;
		if (sc > bestScore) {
			bestScore = sc;
			best = cmapOff + off;
		}
	}
	if (best < 0 || bestScore < 1) return null;
	const g2u = new Map<number, string>();
	const fmt = dv.getUint16(best);
	const add = (u: number, g: number): void => {
		if (g && !g2u.has(g)) g2u.set(g, String.fromCodePoint(u));
	};
	if (fmt === 4) {
		const sc = dv.getUint16(best + 6) / 2;
		const endO = best + 14,
			startO = endO + sc * 2 + 2,
			deltaO = startO + sc * 2,
			rangeO = deltaO + sc * 2;
		for (let s = 0; s < sc && left >= 0; s++) {
			const e = dv.getUint16(endO + s * 2),
				st = dv.getUint16(startO + s * 2),
				d = dv.getInt16(deltaO + s * 2),
				ro = dv.getUint16(rangeO + s * 2);
			if (st === 0xffff) continue;
			for (let c = st; c <= e && c - st < 70000; c++) {
				if (!spend()) break;
				let g: number;
				if (ro === 0) g = (c + d) & 0xffff;
				else {
					const gp = rangeO + s * 2 + ro + (c - st) * 2;
					if (gp + 2 > b.length) continue;
					g = dv.getUint16(gp);
					if (g) g = (g + d) & 0xffff;
				}
				add(c, g);
			}
		}
	} else if (fmt === 12) {
		const ng = dv.getUint32(best + 12);
		for (let i = 0; i < ng && i < 20000; i++) {
			const o = best + 16 + i * 12,
				sc = dv.getUint32(o),
				ec = dv.getUint32(o + 4),
				sg = dv.getUint32(o + 8);
			for (let c = sc; c <= ec && c - sc < 70000; c++) {
				if (!spend()) break;
				add(c, sg + c - sc);
			}
			if (left < 0) break;
		}
	} else if (fmt === 6) {
		const first = dv.getUint16(best + 6),
			cnt = dv.getUint16(best + 8);
		for (let i = 0; i < cnt; i++) {
			if (!spend()) break;
			add(first + i, dv.getUint16(best + 10 + i * 2));
		}
	}
	return g2u;
};

/** OpenType wrapper (sfnt with a CFF table): returns the bare CFF bytes, or the input when it is not an sfnt. */
export const unwrapCFF = (b: Uint8Array): Uint8Array => {
	if (b.length < 12 || !(b[0] === 0x4f && b[1] === 0x54 && b[2] === 0x54 && b[3] === 0x4f)) return b; // 'OTTO'
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	const nt = dv.getUint16(4);
	for (let i = 0; i < nt && 12 + i * 16 + 16 <= b.length; i++) {
		const o = 12 + i * 16;
		if (dv.getUint32(o) === 0x43464620) {
			const off = dv.getUint32(o + 8),
				len = dv.getUint32(o + 12);
			return b.subarray(off, Math.min(b.length, off + len));
		}
	}
	return b;
};

/** An sfnt font file: OpenType with CFF outlines, TrueType, or Apple 'true'. */
export const isSfnt = (b: Uint8Array): boolean =>
	b.length > 12 &&
	((b[0] === 0x4f && b[1] === 0x54 && b[2] === 0x54 && b[3] === 0x4f) ||
		(b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) ||
		(b[0] === 0x74 && b[1] === 0x72 && b[2] === 0x75 && b[3] === 0x65));
