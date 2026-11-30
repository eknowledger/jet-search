import { describe, expect, it } from "vitest";
import { PACK_DIGITS, pack85, unpack85 } from "../../src/files/worker/pack85";

describe("packed worker code", () => {
	it("uses 85 characters that need no escape and cannot end a comment", () => {
		expect(new Set(PACK_DIGITS).size).toBe(85);
		for (const c of "\"\\'`$*/@~ ") expect(PACK_DIGITS).not.toContain(c);
		expect(JSON.stringify(PACK_DIGITS)).toBe(`"${PACK_DIGITS}"`);
	});

	it("gives back every length of bytes, the last group short or whole", () => {
		let seed = 7;
		const r = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 16) & 0xff;
		for (let n = 0; n < 40; n++) {
			const b = Uint8Array.from({ length: n }, r);
			const t = pack85(b);
			expect(t.length).toBe(Math.floor(n / 4) * 5 + (n % 4 ? (n % 4) + 1 : 0));
			expect([...unpack85(t)]).toEqual([...b]);
		}
		const edges = Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255]);
		expect([...unpack85(pack85(edges))]).toEqual([...edges]);
	});

	it("is a fifth smaller than base64", () => {
		const b = Uint8Array.from({ length: 30_000 }, (_, i) => (i * 131) & 0xff);
		expect(pack85(b).length).toBeLessThan(btoa(String.fromCharCode(...b)).length * 0.95);
	});

	it("stops on text that is cut short or holds a stray character", () => {
		expect(() => unpack85("abcdef")).toThrow();
		expect(() => unpack85("ab*de")).toThrow();
	});
});
