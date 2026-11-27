// A tiny compound-file (OLE2) writer for the legacy reader tests. 512-byte sectors; the mini-stream cutoff is 0,
// so every stream lives in regular sectors and no mini stream is needed. Siblings are chained by their right link.

export type CfbNode = { name: string; data?: Uint8Array; children?: CfbNode[] };

export type CfbWriteOptions = {
	/** Make the directory's sector chain point to itself. */
	loopDir?: boolean;
};

const SS = 512;
const FREE = 0xffffffff;
const END = 0xfffffffe;
const FATSECT = 0xfffffffd;

type Flat = { name: string; type: number; data: Uint8Array; child: number; right: number; start: number };

export const writeCfb = (root: CfbNode[], opts: CfbWriteOptions = {}): Uint8Array => {
	const flat: Flat[] = [
		{ name: "Root Entry", type: 5, data: new Uint8Array(0), child: FREE, right: FREE, start: END },
	];
	const add = (nodes: CfbNode[], parent: number): void => {
		let prev = -1;
		for (const n of nodes) {
			const idx = flat.length;
			flat.push({
				name: n.name,
				type: n.children ? 1 : 2,
				data: n.data ?? new Uint8Array(0),
				child: FREE,
				right: FREE,
				start: END,
			});
			if (prev < 0) flat[parent]!.child = idx;
			else flat[prev]!.right = idx;
			prev = idx;
			if (n.children) add(n.children, idx);
		}
	};
	add(root, 0);
	const streamSectors = flat.map((e) => (e.type === 2 ? Math.ceil(e.data.length / SS) : 0));
	const ns = streamSectors.reduce((a, b) => a + b, 0);
	const nd = Math.ceil((flat.length * 128) / SS);
	let nf = 1;
	while (Math.ceil((ns + nd + nf) / 128) > nf) nf++;
	const total = ns + nd + nf;
	const fat = new Uint32Array(nf * 128).fill(FREE);
	const out = new Uint8Array((total + 1) * SS);
	const dv = new DataView(out.buffer);
	let sec = 0;
	flat.forEach((e, i) => {
		const n = streamSectors[i]!;
		if (!n) return;
		e.start = sec;
		for (let k = 0; k < n; k++) fat[sec + k] = k === n - 1 ? END : sec + k + 1;
		out.set(e.data, (sec + 1) * SS);
		sec += n;
	});
	const dirStart = sec;
	for (let k = 0; k < nd; k++) fat[sec + k] = k === nd - 1 ? (opts.loopDir ? dirStart : END) : sec + k + 1;
	flat.forEach((e, i) => {
		const o = (dirStart + 1) * SS + i * 128;
		const nm = e.name.slice(0, 31);
		for (let c = 0; c < nm.length; c++) dv.setUint16(o + c * 2, nm.charCodeAt(c), true);
		dv.setUint16(o + 64, (nm.length + 1) * 2, true);
		out[o + 66] = e.type;
		out[o + 67] = 1;
		dv.setUint32(o + 68, FREE, true);
		dv.setUint32(o + 72, e.right, true);
		dv.setUint32(o + 76, e.child, true);
		dv.setUint32(o + 116, e.start, true);
		dv.setUint32(o + 120, e.data.length, true);
	});
	// unused directory slots
	for (let i = flat.length; i < nd * 4; i++) {
		const o = (dirStart + 1) * SS + i * 128;
		dv.setUint32(o + 68, FREE, true);
		dv.setUint32(o + 72, FREE, true);
		dv.setUint32(o + 76, FREE, true);
	}
	sec += nd;
	const fatStart = sec;
	for (let k = 0; k < nf; k++) fat[fatStart + k] = FATSECT;
	for (let k = 0; k < nf; k++)
		for (let i = 0; i < 128; i++) dv.setUint32((fatStart + k + 1) * SS + i * 4, fat[k * 128 + i]!, true);
	out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
	dv.setUint16(24, 0x3e, true);
	dv.setUint16(26, 3, true);
	dv.setUint16(28, 0xfffe, true);
	dv.setUint16(30, 9, true);
	dv.setUint16(32, 6, true);
	dv.setUint32(44, nf, true);
	dv.setUint32(48, dirStart, true);
	dv.setUint32(56, 0, true); // mini-stream cutoff 0: no mini stream
	dv.setUint32(60, END, true);
	dv.setUint32(64, 0, true);
	dv.setUint32(68, END, true);
	dv.setUint32(72, 0, true);
	for (let i = 0; i < 109; i++) dv.setUint32(76 + i * 4, i < nf ? fatStart + i : FREE, true);
	return out;
};

export const stream = (name: string, data: Uint8Array): CfbNode => ({ name, data });
export const storage = (name: string, children: CfbNode[]): CfbNode => ({ name, children });

export const utf16 = (s: string): Uint8Array => {
	const b = new Uint8Array(s.length * 2);
	for (let i = 0; i < s.length; i++) {
		b[i * 2] = s.charCodeAt(i) & 255;
		b[i * 2 + 1] = s.charCodeAt(i) >> 8;
	}
	return b;
};

/** Bytes of a string whose characters are all below 256 (cp1252 / latin-1 test text). */
export const bytes8 = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);

/** Little-endian writer for record streams. */
export class Bytes {
	private parts: number[] = [];
	get length(): number {
		return this.parts.length;
	}
	u8(...v: number[]): this {
		for (const x of v) this.parts.push(x & 255);
		return this;
	}
	u16(v: number): this {
		return this.u8(v, v >> 8);
	}
	u32(v: number): this {
		return this.u8(v, v >> 8, v >> 16, v >>> 24);
	}
	f64(v: number): this {
		const b = new Uint8Array(new Float64Array([v]).buffer);
		return this.u8(...b);
	}
	bytes(b: Uint8Array): this {
		for (const x of b) this.parts.push(x);
		return this;
	}
	set32(at: number, v: number): void {
		this.parts[at] = v & 255;
		this.parts[at + 1] = (v >> 8) & 255;
		this.parts[at + 2] = (v >> 16) & 255;
		this.parts[at + 3] = (v >>> 24) & 255;
	}
	done(): Uint8Array {
		return Uint8Array.from(this.parts);
	}
}
