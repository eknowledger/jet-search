/** Growable buffers the files index is written with: bytes with varints, and Uint32 lists. Pure. */

/** A growable byte buffer: varints and raw copies. */
export class Bytes {
	buf: Uint8Array;
	length = 0;

	constructor(capacity = 1024) {
		this.buf = new Uint8Array(Math.max(16, capacity));
	}

	byte(n: number): void {
		if (this.length + 1 > this.buf.length) this.grow(this.length + 1);
		this.buf[this.length++] = n;
	}

	varint(n: number): void {
		if (this.length + 5 > this.buf.length) this.grow(this.length + 5);
		let v = n >>> 0;
		while (v >= 0x80) {
			this.buf[this.length++] = (v & 0x7f) | 0x80;
			v >>>= 7;
		}
		this.buf[this.length++] = v;
	}

	/**
	 * UTF-16 code units `src[from, to)`, each in one to three bytes as UTF-8 writes a character of that
	 * value: a surrogate is written alone, so a term may be cut inside a character.
	 */
	units(src: Uint16Array, from: number, to: number): void {
		if (this.length + 3 * (to - from) > this.buf.length) this.grow(this.length + 3 * (to - from));
		const b = this.buf;
		let n = this.length;
		for (let i = from; i < to; i++) {
			const u = src[i] as number;
			if (u < 0x80) b[n++] = u;
			else if (u < 0x800) {
				b[n++] = 0xc0 | (u >> 6);
				b[n++] = 0x80 | (u & 0x3f);
			} else {
				b[n++] = 0xe0 | (u >> 12);
				b[n++] = 0x80 | ((u >> 6) & 0x3f);
				b[n++] = 0x80 | (u & 0x3f);
			}
		}
		this.length = n;
	}

	/** Bytes `src[from, to)`: a short run byte by byte (a view to copy from costs more than it). */
	copy(src: Uint8Array, from: number, to: number): void {
		if (to <= from) return;
		if (this.length + (to - from) > this.buf.length) this.grow(this.length + (to - from));
		if (to - from < 64) {
			const b = this.buf;
			let n = this.length;
			for (let i = from; i < to; i++) b[n++] = src[i] as number;
			this.length = n;
			return;
		}
		this.buf.set(src.subarray(from, to), this.length);
		this.length += to - from;
	}

	view(): Uint8Array {
		return this.buf.subarray(0, this.length);
	}

	private grow(min: number): void {
		const next = new Uint8Array(Math.max(min, this.buf.length * 2));
		next.set(this.buf.subarray(0, this.length));
		this.buf = next;
	}
}

/** Bytes the code unit written by `Bytes.units` starting with byte `b` takes. */
export const unitBytes = (b: number): number => (b < 0x80 ? 1 : b < 0xe0 ? 2 : 3);

/** The code unit written by `Bytes.units` at `p` in `x`. */
export const readUnit = (x: Uint8Array, p: number): number => {
	const v = x[p] as number;
	if (v < 0x80) return v;
	if (v < 0xe0) return ((v & 0x1f) << 6) | ((x[p + 1] as number) & 0x3f);
	return ((v & 0x0f) << 12) | (((x[p + 1] as number) & 0x3f) << 6) | ((x[p + 2] as number) & 0x3f);
};

/** A growable list of UTF-16 code units. */
export class U16 {
	a = new Uint16Array(1024);
	n = 0;
	/** Room for `more` units after the last. */
	reserve(more: number): void {
		if (this.n + more <= this.a.length) return;
		const next = new Uint16Array(Math.max(this.n + more, this.a.length * 2));
		next.set(this.a.subarray(0, this.n));
		this.a = next;
	}
}

/** A growable Uint32 list. */
export class U32 {
	a: Uint32Array;
	n = 0;
	constructor(capacity = 1024) {
		this.a = new Uint32Array(Math.max(16, capacity));
	}
	push(v: number): void {
		if (this.n === this.a.length) {
			const next = new Uint32Array(this.a.length * 2);
			next.set(this.a);
			this.a = next;
		}
		this.a[this.n++] = v;
	}
	/** The values pushed, exactly sized. */
	view(): Uint32Array {
		return this.a.subarray(0, this.n);
	}
}
