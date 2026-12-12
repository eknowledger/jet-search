/**
 * Bytes as text, 5 characters for 4 bytes (base64 takes 5⅓): how main.js carries each worker's deflated code.
 * The 85 characters are printable ASCII without `"`, `\`, `'`, `` ` ``, `$`, `*`, `/`, `@` and `~`, so the
 * text needs no escape in a string and never ends the comment it is kept in. The build encodes, the worker
 * decodes (`unpack.ts`). A last group of n bytes takes n + 1 characters, as in Ascii85. Pure.
 */

export const PACK_DIGITS = (() => {
	let s = "";
	for (let c = 0x21; c <= 0x7e; c++) if (!"\"\\'`$*/@~".includes(String.fromCharCode(c))) s += String.fromCharCode(c);
	return s;
})();

export const pack85 = (bytes: Uint8Array): string => {
	let out = "";
	for (let i = 0; i < bytes.length; i += 4) {
		const n = Math.min(4, bytes.length - i);
		let v = 0;
		for (let k = 0; k < 4; k++) v = v * 256 + (k < n ? (bytes[i + k] as number) : 0);
		const d: string[] = [];
		for (let k = 0; k < 5; k++) {
			d.unshift(PACK_DIGITS[v % 85] as string);
			v = Math.floor(v / 85);
		}
		out += d.slice(0, n + 1).join("");
	}
	return out;
};

export const unpack85 = (text: string): Uint8Array => {
	const at = new Int8Array(128).fill(-1);
	for (let i = 0; i < PACK_DIGITS.length; i++) at[PACK_DIGITS.charCodeAt(i)] = i;
	const tail = text.length % 5;
	if (tail === 1) throw new Error("Jet Search: a packed worker is cut short");
	const out = new Uint8Array(Math.floor(text.length / 5) * 4 + (tail ? tail - 1 : 0));
	let o = 0;
	for (let i = 0; i < text.length; i += 5) {
		const n = Math.min(5, text.length - i);
		let v = 0;
		for (let k = 0; k < 5; k++) {
			const d = k < n ? (at[text.charCodeAt(i + k)] ?? -1) : 84;
			if (d < 0) throw new Error("Jet Search: a packed worker holds a stray character");
			v = v * 85 + d;
		}
		for (let k = 0; k < n - 1; k++) out[o++] = Math.floor(v / 256 ** (3 - k)) % 256;
	}
	return out;
};
