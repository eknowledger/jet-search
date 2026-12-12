import { deflateRawSync, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { inflate, inflateRaw } from "../../../src/files/readers/pdf/inflate";

const enc = new TextEncoder();
const sample = (n: number): Uint8Array => {
	const words = ["walnut", "harbour", "lantern", "meadow", "copper", "atlas", "nebula", "kiosk"];
	let s = "";
	for (let i = 0; s.length < n; i++) s += words[(i * 7 + (i >> 3)) % words.length] + (i % 11 ? " " : "\n");
	return enc.encode(s.slice(0, n));
};
const noise = (n: number): Uint8Array => {
	const b = new Uint8Array(n);
	let x = 12345;
	for (let i = 0; i < n; i++) {
		x = (Math.imul(x, 1103515245) + 12345) >>> 0;
		b[i] = x >>> 24;
	}
	return b;
};

describe("inflate", () => {
	it("round-trips zlib and raw deflate data at every level", () => {
		for (const n of [0, 1, 100, 5000, 70000]) {
			const plain = sample(n);
			for (const level of [0, 1, 6, 9]) {
				expect(inflate(new Uint8Array(deflateSync(plain, { level })))).toEqual(plain);
				expect(inflateRaw(new Uint8Array(deflateRawSync(plain, { level })))).toEqual(plain);
			}
		}
	});

	it("reads stored blocks (incompressible data at level 0 and level 9)", () => {
		const plain = noise(100_000);
		expect(inflate(new Uint8Array(deflateSync(plain, { level: 0 })))).toEqual(plain);
		expect(inflate(new Uint8Array(deflateSync(plain, { level: 9 })))).toEqual(plain);
	});

	it("stops at the output cap and returns a bounded prefix", () => {
		const plain = new Uint8Array(4_000_000).fill(65);
		const z = new Uint8Array(deflateSync(plain));
		const out = inflate(z, 10_000);
		expect(out.length).toBeLessThanOrEqual(10_000);
		expect(out.every((v) => v === 65)).toBe(true);
	});

	it("returns partial output for truncated input without throwing", () => {
		const plain = sample(50_000);
		const z = new Uint8Array(deflateSync(plain));
		for (const cut of [1, 2, 3, 10, z.length >> 1, z.length - 5]) {
			const out = inflate(z.subarray(0, cut));
			expect(out.length).toBeLessThanOrEqual(plain.length);
			expect(out).toEqual(plain.subarray(0, out.length));
		}
	});

	it("does not invent bytes after the end of the input", () => {
		// A long run whose tail is cut: the decoder must not decode zero bits it does not have as a huge repeat.
		const z = new Uint8Array(deflateRawSync(new Uint8Array(1 << 20).fill(7)));
		const out = inflateRaw(z.subarray(0, 8));
		expect(out.length).toBeLessThan(1 << 20);
	});

	it("stops on an over-subscribed Huffman table", () => {
		// Dynamic block (BFINAL=1, BTYPE=2), HLIT=257, HDIST=1, HCLEN=19, then every code-length code given length 1:
		// nineteen 1-bit codes cannot exist, so the set is over-subscribed and the block is rejected.
		const bits: number[] = [1, 0, 1];
		const put = (v: number, n: number): void => {
			for (let i = 0; i < n; i++) bits.push((v >> i) & 1);
		};
		put(0, 5);
		put(0, 5);
		put(15, 4);
		for (let i = 0; i < 19; i++) put(1, 3);
		const bytes = new Uint8Array(Math.ceil(bits.length / 8) + 16);
		bits.forEach((b, i) => {
			bytes[i >> 3]! |= b << (i & 7);
		});
		expect(inflateRaw(bytes).length).toBe(0);
	});

	it("survives random garbage", () => {
		for (let s = 0; s < 50; s++) {
			const out = inflateRaw(noise(200 + s * 37), 0, 1 << 20);
			expect(out.length).toBeLessThanOrEqual(1 << 20);
		}
	});
});
