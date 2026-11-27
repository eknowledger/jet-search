/**
 * Text decoding until the encoding detector lands: a byte-order mark (UTF-8, UTF-16), else strict
 * UTF-8, else Windows-1252 (flagged as detected). Same shape as the detector's `decodeText`, so readers
 * switch by changing one import. Pure.
 */

const strict = new TextDecoder("utf-8", { fatal: true });

export type DecodedText = { text: string; encoding: string; detected: boolean };

export const decodeText = (bytes: Uint8Array, declared?: string | null): DecodedText => {
	if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
		return { text: new TextDecoder("utf-8").decode(bytes.subarray(3)), encoding: "utf-8", detected: false };
	if (bytes[0] === 0xff && bytes[1] === 0xfe)
		return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-16le", detected: false };
	if (bytes[0] === 0xfe && bytes[1] === 0xff)
		return { text: new TextDecoder("utf-16be").decode(bytes.subarray(2)), encoding: "utf-16be", detected: false };
	try {
		return { text: strict.decode(bytes), encoding: "utf-8", detected: false };
	} catch {
		// Not UTF-8: the declared charset when the platform knows it, else the commonest single-byte one.
		if (declared)
			try {
				return {
					text: new TextDecoder(declared).decode(bytes),
					encoding: declared.toLowerCase(),
					detected: false,
				};
			} catch {
				// An unknown label: fall through.
			}
		return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252", detected: true };
	}
};

/**
 * Whether the bytes look like a binary file rather than text: a NUL in the first 8 KB with no UTF-16
 * byte-order mark, or many control characters.
 */
export const looksBinary = (bytes: Uint8Array): boolean => {
	if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return false;
	const n = Math.min(bytes.length, 8192);
	let control = 0;
	for (let i = 0; i < n; i++) {
		const b = bytes[i] as number;
		if (b === 0) return true;
		if (b < 0x20 && b !== 9 && b !== 10 && b !== 13 && b !== 12 && b !== 27) control++;
	}
	return n > 0 && control / n > 0.1;
};
