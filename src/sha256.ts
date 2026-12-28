/** SHA-256 for the checks on downloaded files: the model's, the OCR packs' and What's new's. */

/** Bytes as lower-case hex. */
export const hex = (buf: ArrayBuffer): string =>
	[...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** SHA-256 of some bytes, as lower-case hex. */
export const sha256 = async (bytes: ArrayBuffer | Uint8Array): Promise<string> =>
	hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
