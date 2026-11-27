// For the legacy reader tests: the outcome of a read as a ReadError code ("ok" when it returned).
import { ReadError } from "../../../src/files/readers/types";

export const failure = async (fn: () => unknown): Promise<string> => {
	try {
		await fn();
		return "ok";
	} catch (e) {
		return e instanceof ReadError ? e.code : `not a ReadError: ${String(e)}`;
	}
};

/** windows-1251 bytes of Russian text (А..я map to 0xC0..0xFF). */
export const cp1251 = (s: string): Uint8Array =>
	Uint8Array.from(s, (c) => {
		const k = c.charCodeAt(0);
		return k >= 0x410 && k <= 0x44f ? k - 0x410 + 0xc0 : k & 255;
	});

/** Seeded pseudo-random bytes. */
export const noise = (n: number, seed = 1): Uint8Array => {
	let x = seed >>> 0 || 1;
	return Uint8Array.from({ length: n }, () => {
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		return x & 255;
	});
};
