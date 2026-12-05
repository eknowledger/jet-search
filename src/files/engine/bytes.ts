/** Growable buffers the files index is written with: bytes with varints, and Uint32 lists. Pure. */

/** A growable byte buffer: varints and raw copies. */
export class Bytes {
	buf: Uint8Array;
	length = 0;

	constructor(capacity = 1024) {
		this.buf = new Uint8Array(Math.max(16, capacity));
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
	 * The UTF-16 code units of `s` from `from` on, each in one to three bytes as UTF-8 writes a character
	 * of that value: a surrogate is written alone, so a string may be cut inside a character.
	 */
	units(s: string, from: number): void {
		if (this.length + 3 * (s.length - from) > this.buf.length) this.grow(this.length + 3 * (s.length - from));
		const b = this.buf;
		let n = this.length;
		for (let i = from; i < s.length; i++) {
			const u = s.charCodeAt(i);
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

	copy(src: Uint8Array, from: number, to: number): void {
		if (to <= from) return;
		if (this.length + (to - from) > this.buf.length) this.grow(this.length + (to - from));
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
