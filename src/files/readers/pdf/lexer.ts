/**
 * PDF objects and the tokenizer. Bytes in, objects out: numbers, names ("/Name" strings), byte strings, arrays,
 * dictionaries, indirect references and keywords. Every loop is bounded by the input; nesting stops at depth 40.
 */
import type { ByteSource } from "./source";

export class Ref {
	constructor(
		readonly n: number,
		readonly g: number,
	) {}
}

/** A keyword or operator, for example `obj`, `stream`, `Tj`. */
export class Cmd {
	constructor(readonly c: string) {}
}

export class Stream {
	private bytes: Uint8Array | null;
	constructor(
		public dict: PdfDict,
		raw: Uint8Array | null,
		public num: number,
		public gen: number,
		private src?: ByteSource,
		private start = 0,
		private end = 0,
	) {
		this.bytes = raw;
	}
	/** Where its bytes start in the file (0 for a stream that is not one of the file's objects). */
	get at(): number {
		return this.start;
	}
	/** The stream's bytes as stored in the file; read on demand when the file is read by ranges. */
	get raw(): Uint8Array {
		return this.bytes || this.src!.read(this.start, this.end - this.start);
	}
}

export type PdfDict = { [key: string]: PdfObj };
export type PdfObj = null | undefined | boolean | number | string | Uint8Array | Ref | Stream | PdfObj[] | PdfDict;
/** What the lexer returns: an object, a keyword, or `EOF`. */
export type Tok = PdfObj | Cmd;

/** End of input. Compared by identity. */
export const EOF: PdfDict = { eof: true };
export const EMPTY = new Uint8Array(0);

/** Character classes: 1 = white space, 2 = delimiter, 0 = regular. */
export const CC = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) CC[c] = 1;
for (const c of "()<>[]{}/%") CC[c.charCodeAt(0)] = 2;
export const HEXV = new Int8Array(256).fill(-1);
for (let i = 0; i < 10; i++) HEXV[48 + i] = i;
for (let i = 0; i < 6; i++) {
	HEXV[65 + i] = 10 + i;
	HEXV[97 + i] = 10 + i;
}

export class Lexer {
	b: Uint8Array;
	p: number;
	end: number;
	constructor(b: Uint8Array, p = 0, end = b.length) {
		this.b = b;
		this.p = p;
		this.end = end;
	}
	ws(): void {
		const b = this.b;
		let p = this.p;
		const e = this.end;
		for (;;) {
			while (p < e && CC[b[p]!] === 1) p++;
			if (p < e && b[p] === 37) {
				while (p < e && b[p] !== 10 && b[p] !== 13) p++;
			} else break;
		}
		this.p = p;
	}
	/** Returns an object, a `Cmd`, or `EOF`. `depth` guards nesting. */
	read(depth = 0): Tok {
		this.ws();
		const b = this.b,
			e = this.end;
		const p = this.p;
		if (p >= e) return EOF;
		const c = b[p]!;
		if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) return this.num();
		if (c === 47) {
			this.p = p + 1;
			return "/" + this.name();
		}
		if (c === 40) return this.str();
		if (c === 60) {
			if (b[p + 1] === 60) {
				this.p = p + 2;
				if (depth > 40) return null;
				const d = Object.create(null) as PdfDict;
				for (;;) {
					const k = this.read(depth + 1);
					if (k === EOF) break;
					if (k instanceof Cmd) {
						if (k.c === ">>") break;
						if (k.c === "endobj" || k.c === "stream") {
							this.p -= k.c.length;
							break;
						}
						continue;
					}
					if (typeof k !== "string" || k[0] !== "/") continue;
					const v = this.read(depth + 1);
					if (v === EOF) break;
					if (v instanceof Cmd) {
						if (v.c === ">>") break;
						continue;
					}
					d[k.slice(1)] = v;
				}
				return d;
			}
			return this.hex();
		}
		if (c === 62) {
			if (b[p + 1] === 62) {
				this.p = p + 2;
				return new Cmd(">>");
			}
			this.p = p + 1;
			return this.read(depth);
		}
		if (c === 91) {
			this.p = p + 1;
			const a: PdfObj[] = [];
			if (depth > 40) return a;
			for (;;) {
				const v = this.read(depth + 1);
				if (v === EOF) break;
				if (v instanceof Cmd) {
					if (v.c === "]") break;
					if (v.c === "endobj") {
						this.p -= 6;
						break;
					}
					continue;
				}
				a.push(v);
			}
			return a;
		}
		if (c === 93) {
			this.p = p + 1;
			return new Cmd("]");
		}
		if (c === 123 || c === 125 || c === 41) {
			this.p = p + 1;
			return this.read(depth);
		}
		// keyword
		const s = p;
		let q = p;
		while (q < e && CC[b[q]!] === 0) q++;
		this.p = q;
		// long runs of junk bytes are not keywords: keep the first 40
		let w = "";
		for (let i = s, m = Math.min(q, s + 40); i < m; i++) w += String.fromCharCode(b[i]!);
		if (w === "true") return true;
		if (w === "false") return false;
		if (w === "null") return null;
		return new Cmd(w);
	}
	num(): number | Ref | Cmd {
		const b = this.b,
			e = this.end;
		let p = this.p,
			neg = false,
			v = 0,
			frac = 0,
			scale = 1,
			seenDot = false;
		for (; p < e; p++) {
			const c = b[p]!;
			if (c === 45) {
				neg = true;
				continue;
			}
			if (c === 43) continue;
			if (c === 46) {
				if (seenDot) break;
				seenDot = true;
				continue;
			}
			if (c >= 48 && c <= 57) {
				if (seenDot) {
					frac = frac * 10 + (c - 48);
					scale *= 10;
				} else v = v * 10 + (c - 48);
				continue;
			}
			break;
		}
		// junk glued to the number (for example "12abc"): the whole run is a keyword
		if (p < e && CC[b[p]!] === 0) {
			const s = this.p;
			while (p < e && CC[b[p]!] === 0) p++;
			let w = "";
			for (let i = s, m = Math.min(p, s + 40); i < m; i++) w += String.fromCharCode(b[i]!);
			this.p = p;
			return new Cmd(w);
		}
		this.p = p;
		let r = v + (scale > 1 ? frac / scale : 0);
		if (neg) r = -r;
		if (!seenDot && !neg) {
			// maybe an indirect reference "n g R"
			const save = p;
			this.ws();
			const q = this.p;
			let g = 0,
				k = q,
				d = 0;
			while (k < e && b[k]! >= 48 && b[k]! <= 57 && d < 6) {
				g = g * 10 + b[k]! - 48;
				k++;
				d++;
			}
			if (d > 0 && k < e && CC[b[k]!] === 1) {
				let m = k;
				while (m < e && CC[b[m]!] === 1) m++;
				if (b[m] === 82 && (m + 1 >= e || CC[b[m + 1]!] !== 0)) {
					this.p = m + 1;
					return new Ref(v, g);
				}
			}
			this.p = save;
		}
		return r;
	}
	name(): string {
		const b = this.b,
			e = this.end;
		let p = this.p;
		let s = "";
		while (p < e && CC[b[p]!] === 0) {
			let c = b[p++]!;
			if (c === 35 && p + 1 < e && HEXV[b[p]!]! >= 0 && HEXV[b[p + 1]!]! >= 0) {
				c = HEXV[b[p]!]! * 16 + HEXV[b[p + 1]!]!;
				p += 2;
			}
			s += String.fromCharCode(c);
		}
		this.p = p;
		return s;
	}
	str(): Uint8Array {
		const b = this.b,
			e = this.end;
		let p = this.p + 1,
			depth = 1;
		const out: number[] = [];
		while (p < e) {
			let c = b[p++];
			if (c === 92) {
				c = b[p++];
				if (c === 110) out.push(10);
				else if (c === 114) out.push(13);
				else if (c === 116) out.push(9);
				else if (c === 98) out.push(8);
				else if (c === 102) out.push(12);
				else if (c !== undefined && c >= 48 && c <= 55) {
					let v = c - 48;
					for (let i = 0; i < 2 && b[p]! >= 48 && b[p]! <= 55; i++) v = v * 8 + b[p++]! - 48;
					out.push(v & 255);
				} else if (c === 13) {
					if (b[p] === 10) p++;
				} else if (c === 10) {
					/* line continuation */
				} else out.push(c!);
			} else if (c === 40) {
				depth++;
				out.push(c);
			} else if (c === 41) {
				if (--depth === 0) break;
				out.push(c);
			} else out.push(c!);
		}
		this.p = p;
		return Uint8Array.from(out);
	}
	hex(): Uint8Array {
		const b = this.b,
			e = this.end;
		let p = this.p + 1;
		const out: number[] = [];
		let hi = -1;
		for (; p < e; p++) {
			const c = b[p]!;
			if (c === 62) {
				p++;
				break;
			}
			const v = HEXV[c]!;
			if (v < 0) continue;
			if (hi < 0) hi = v;
			else {
				out.push(hi * 16 + v);
				hi = -1;
			}
		}
		if (hi >= 0) out.push(hi * 16);
		this.p = p;
		return Uint8Array.from(out);
	}
}
