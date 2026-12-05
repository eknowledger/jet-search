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
	 * One UTF-16 code unit in one to three bytes, as UTF-8 writes a character of that value: a surrogate is
	 * written alone, so bytes compare as the code units do and a term may be cut inside a character.
	 */
	unit(u: number): void {
		if (this.length + 3 > this.buf.length) this.grow(this.length + 3);
		const b = this.buf;
		if (u < 0x80) b[this.length++] = u;
		else if (u < 0x800) {
			b[this.length++] = 0xc0 | (u >> 6);
			b[this.length++] = 0x80 | (u & 0x3f);
		} else {
			b[this.length++] = 0xe0 | (u >> 12);
			b[this.length++] = 0x80 | ((u >> 6) & 0x3f);
			b[this.length++] = 0x80 | (u & 0x3f);
		}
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
