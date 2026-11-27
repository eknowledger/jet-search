/**
 * CMap streams: ToUnicode (code to text) and embedded encoding CMaps (code to CID). Bounded: at most `maxEntries`
 * mapped codes, 2 M tokens, codespace ranges of 1 to 4 bytes and at most 256 of them, operand runs of 3,000,
 * and the deadline.
 */
import { aglLookup } from "./encodings";
import { Cmd, EOF, Lexer, type Tok } from "./lexer";

export type CMapLimits = { maxEntries?: number; deadline?: number };
/** [code length in bytes, low code, high code] */
export type CodeSpace = [number, number, number];
export type ToUnicodeMap = Map<number | string, string | [number, number]>;

const val = (s: Tok): number => {
	let v = 0;
	for (const c of s as Uint8Array) v = v * 256 + c;
	return v;
};
const u16 = (s: Tok): string => {
	const b = s as Uint8Array;
	let r = "";
	for (let i = 0; i + 1 < b.length; i += 2) r += String.fromCharCode((b[i]! << 8) | b[i + 1]!);
	if (b.length === 1) r = String.fromCharCode(b[0]!);
	return r;
};

const codeSpaces = (toks: Tok[], spaces: CodeSpace[]): void => {
	for (let i = 0; i + 1 < toks.length; i += 2) {
		const a = toks[i],
			b = toks[i + 1];
		if (a instanceof Uint8Array && a.length >= 1 && a.length <= 4 && b instanceof Uint8Array && spaces.length < 256)
			spaces.push([a.length, val(a), val(b)]);
	}
};

export const parseCMap = (bytes: Uint8Array, lim: CMapLimits = {}): { map: ToUnicodeMap; spaces: CodeSpace[] } => {
	const maxEntries = lim.maxEntries || 2e6,
		deadline = lim.deadline || 0;
	let budget = maxEntries;
	const lx = new Lexer(bytes);
	const map: ToUnicodeMap = new Map();
	const spaces: CodeSpace[] = [];
	const toks: Tok[] = [];
	let guard = 0;
	for (;;) {
		const t = lx.read();
		if (
			t === EOF ||
			++guard > 2e6 ||
			budget <= 0 ||
			(deadline && (guard & 4095) === 0 && performance.now() > deadline)
		)
			break;
		if (t instanceof Cmd) {
			const c = t.c;
			if (c === "endcodespacerange") {
				codeSpaces(toks, spaces);
				toks.length = 0;
			} else if (c === "endbfchar") {
				for (let i = 0; i + 1 < toks.length; i += 2) {
					budget--;
					const a = toks[i],
						b = toks[i + 1];
					if (a instanceof Uint8Array && b instanceof Uint8Array) map.set(val(a), u16(b));
					else if (a instanceof Uint8Array && typeof b === "string") map.set(val(a), aglLookup(b.slice(1)));
				}
				toks.length = 0;
			} else if (c === "endbfrange") {
				for (let i = 0; i + 2 < toks.length; i += 3) {
					const lo = val(toks[i]),
						hi = val(toks[i + 1]),
						d = toks[i + 2];
					// a range that is not two codes (NaN) maps nothing and must not spend the budget, which would turn the cap off
					if (!(hi - lo >= 0 && hi - lo <= 65535)) continue;
					budget -= hi - lo + 1;
					if (budget < 0 || (deadline && performance.now() > deadline)) {
						budget = 0;
						break;
					}
					if (d instanceof Uint8Array) {
						const base = u16(d);
						const last = base.length ? base.charCodeAt(base.length - 1) : 0;
						for (let k = 0; k <= hi - lo; k++)
							map.set(lo + k, base.slice(0, -1) + String.fromCharCode(last + k));
					} else if (Array.isArray(d))
						for (let k = 0; k < d.length && lo + k <= hi; k++) map.set(lo + k, u16(d[k]));
				}
				toks.length = 0;
			} else if (c === "endcidchar") {
				toks.length = 0;
			} else if (c === "endcidrange") {
				for (let i = 0; i + 2 < toks.length; i += 3) {
					budget--;
					const d = toks[i + 2];
					if (typeof d === "number") map.set("cid:" + val(toks[i]), [val(toks[i + 1]), d]);
				}
				toks.length = 0;
			} else if (c.startsWith("begin")) toks.length = 0;
			continue;
		}
		toks.push(t);
		// blocks hold at most 100 entries; a longer run of operands is malformed
		if (toks.length > 3000) toks.length = 0;
	}
	return { map, spaces };
};

export type EncCMap = {
	spaces: CodeSpace[];
	wmode: number;
	cid: (code: number, n?: number) => number;
	ranges: number;
	minLen: number;
};

/** Embedded encoding CMap (code to CID): codespace ranges, cidrange and cidchar, WMode. */
export const parseEncCMap = (bytes: Uint8Array, lim: CMapLimits = {}): EncCMap => {
	const maxEntries = lim.maxEntries || 2e6,
		deadline = lim.deadline || 0;
	const lx = new Lexer(bytes);
	const spaces: CodeSpace[] = [];
	const lo: number[] = [],
		hi: number[] = [],
		cidv: number[] = [],
		len: number[] = [];
	let wmode = 0;
	let guard = 0;
	const toks: Tok[] = [];
	const room = (): boolean => lo.length < Math.min(maxEntries, 500000);
	for (;;) {
		const t = lx.read();
		if (t === EOF || ++guard > 2e6 || (deadline && (guard & 1023) === 0 && performance.now() > deadline)) break;
		if (t instanceof Cmd) {
			const c = t.c;
			if (c === "endcodespacerange") {
				codeSpaces(toks, spaces);
				toks.length = 0;
			} else if (c === "endcidrange") {
				for (let i = 0; i + 2 < toks.length; i += 3) {
					const a = toks[i],
						b = toks[i + 1],
						d = toks[i + 2];
					if (
						a instanceof Uint8Array &&
						b instanceof Uint8Array &&
						typeof d === "number" &&
						a.length >= 1 &&
						a.length <= 4 &&
						room()
					) {
						lo.push(val(a));
						hi.push(val(b));
						cidv.push(d);
						len.push(a.length);
					}
				}
				toks.length = 0;
			} else if (c === "endcidchar") {
				for (let i = 0; i + 1 < toks.length; i += 2) {
					const a = toks[i],
						d = toks[i + 1];
					if (a instanceof Uint8Array && typeof d === "number" && a.length >= 1 && a.length <= 4 && room()) {
						const v = val(a);
						lo.push(v);
						hi.push(v);
						cidv.push(d);
						len.push(a.length);
					}
				}
				toks.length = 0;
			} else if (c === "def" && toks.length >= 2 && toks[toks.length - 2] === "/WMode") {
				wmode = toks[toks.length - 1] === 1 ? 1 : 0;
				toks.length = 0;
			} else if (c.startsWith("begin") || c === "def" || c === "usecmap") toks.length = 0;
			continue;
		}
		toks.push(t);
		if (toks.length > 3000) toks.length = 0;
	}
	const order = lo.map((_, i) => i).sort((a, b) => len[a]! - len[b]! || lo[a]! - lo[b]!);
	const L = order.map((i) => lo[i]!),
		H = order.map((i) => hi[i]!),
		C = order.map((i) => cidv[i]!),
		N = order.map((i) => len[i]!);
	const cid = (code: number, n?: number): number => {
		let a = 0,
			b = L.length - 1;
		while (a <= b) {
			const m = (a + b) >> 1;
			if (n !== undefined && N[m] !== n) {
				if (N[m]! < n) a = m + 1;
				else b = m - 1;
				continue;
			}
			if (code < L[m]!) b = m - 1;
			else if (code > H[m]!) a = m + 1;
			else return C[m]! + code - L[m]!;
		}
		return 0;
	};
	let minLen = 4;
	for (const r of spaces) if (r[0] < minLen) minLen = r[0];
	return { spaces, wmode, cid, ranges: L.length, minLen: spaces.length ? minLen : 2 };
};
