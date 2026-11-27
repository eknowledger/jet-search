// Encodes text in a legacy encoding for the tests (TextEncoder only writes UTF-8): the reverse of TextDecoder,
// built from the decoder's own tables, so the bytes are exactly what a decoder expects.

const cache = new Map<string, Map<string, number[]>>();

const table = (label: string): Map<string, number[]> => {
	let m = cache.get(label);
	if (m) return m;
	m = new Map();
	const single = new TextDecoder(label, { fatal: false });
	for (let b = 0x80; b <= 0xff; b++) {
		const c = single.decode(Uint8Array.of(b));
		if (c.length === 1 && c !== "�" && !m.has(c)) m.set(c, [b]);
	}
	if (/shift_jis|gbk|gb18030|big5|euc-kr|euc-jp/.test(label)) {
		const dec = new TextDecoder(label, { fatal: true });
		for (let a = 0x81; a <= 0xfe; a++)
			for (let b = 0x40; b <= 0xfe; b++) {
				let c: string;
				try {
					c = dec.decode(Uint8Array.of(a, b));
				} catch {
					continue;
				}
				if (c.length === 1 && !m.has(c)) m.set(c, [a, b]);
			}
	}
	cache.set(label, m);
	return m;
};

/** The bytes of `text` in `label`; throws on a character the encoding lacks. */
export const encodeLegacy = (text: string, label: string): Uint8Array => {
	const m = table(label);
	const out: number[] = [];
	for (const ch of text) {
		const cp = ch.codePointAt(0)!;
		if (cp < 0x80) out.push(cp);
		else {
			const b = m.get(ch);
			if (!b) throw new Error(`no ${label} byte for ${ch}`);
			out.push(...b);
		}
	}
	return Uint8Array.from(out);
};

export const utf16 = (text: string, be: boolean, bom = true): Uint8Array => {
	const out: number[] = bom ? (be ? [0xfe, 0xff] : [0xff, 0xfe]) : [];
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		if (be) out.push(c >> 8, c & 255);
		else out.push(c & 255, c >> 8);
	}
	return Uint8Array.from(out);
};

export const utf32le = (text: string): Uint8Array => {
	const out: number[] = [0xff, 0xfe, 0, 0];
	for (const ch of text) {
		const c = ch.codePointAt(0)!;
		out.push(c & 255, (c >> 8) & 255, (c >> 16) & 255, 0);
	}
	return Uint8Array.from(out);
};
