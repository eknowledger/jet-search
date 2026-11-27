/**
 * Compressed RTF (MS-OXRTFCP, "LZFu"), as Outlook stores the body of a message: back to RTF bytes. Bounded by
 * the declared raw size, a cap from the caller and an expansion ratio.
 */

const INIT =
	"{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx";

export const LZFU_INIT_LEN = INIT.length;

const u32 = (b: Uint8Array, o: number): number =>
	((b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16) | ((b[o + 3] ?? 0) << 24)) >>> 0;

/** The RTF bytes of a compressed (LZFu) or uncompressed (MELA) body; null when it is neither. */
export const decompressRtf = (u8: Uint8Array, maxOut = 64 << 20): Uint8Array | null => {
	if (u8.length < 16) return null;
	const comp = u32(u8, 0);
	const raw = u32(u8, 4);
	const magic = String.fromCharCode(u8[8]!, u8[9]!, u8[10]!, u8[11]!);
	if (raw > maxOut) throw new Error("rtf too large");
	if (magic === "MELA") return u8.subarray(16, 16 + raw);
	if (magic !== "LZFu") return null;
	if (raw / Math.max(1, u8.length) > 1000 && raw > 1 << 20) throw new Error("rtf expansion ratio");
	const dict = new Uint8Array(4096);
	for (let i = 0; i < INIT.length; i++) dict[i] = INIT.charCodeAt(i);
	let w = INIT.length;
	// one control byte and eight 2-byte references give at most 8 * 17 bytes: a larger declared size is never allocated
	const out = new Uint8Array(Math.min(raw, (u8.length - 16) * 9 + 4096));
	let o = 0;
	let p = 16;
	const end = Math.min(u8.length, comp + 4);
	while (p < end && o < out.length) {
		const ctl = u8[p++]!;
		for (let bit = 0; bit < 8 && o < out.length && p < end + 1; bit++) {
			if (ctl & (1 << bit)) {
				if (p + 1 >= u8.length) return out.subarray(0, o);
				const hi = u8[p++]!;
				const lo = u8[p++]!;
				const off = (hi << 4) | (lo >> 4);
				const len = (lo & 15) + 2;
				if (off === (w & 4095)) return out.subarray(0, o);
				let r = off;
				for (let k = 0; k < len && o < out.length; k++) {
					const b = dict[r]!;
					r = (r + 1) & 4095;
					out[o++] = b;
					dict[w] = b;
					w = (w + 1) & 4095;
				}
			} else {
				if (p >= u8.length) return out.subarray(0, o);
				const b = u8[p++]!;
				out[o++] = b;
				dict[w] = b;
				w = (w + 1) & 4095;
			}
		}
	}
	return out.subarray(0, o);
};
