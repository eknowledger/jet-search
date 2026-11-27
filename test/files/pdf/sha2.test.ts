import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256, sha384, sha512 } from "../../../src/files/readers/pdf/sha2";

const bytes = (n: number): Uint8Array => {
	const b = new Uint8Array(n);
	for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 255;
	return b;
};
const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const LENGTHS = [0, 1, 3, 55, 56, 63, 64, 65, 111, 112, 119, 120, 127, 128, 129, 1000, 4097];

describe("sha2", () => {
	for (const [name, fn] of [
		["sha256", sha256],
		["sha384", sha384],
		["sha512", sha512],
	] as const) {
		it(`${name} matches the platform hash on every padding boundary`, () => {
			for (const n of LENGTHS) {
				const m = bytes(n);
				expect(hex(fn(m)), `length ${n}`).toBe(createHash(name).update(m).digest("hex"));
			}
		});
	}

	it("hashes a view into a larger buffer by its own bytes only", () => {
		const big = bytes(300);
		const view = big.subarray(17, 17 + 100);
		expect(hex(sha256(view))).toBe(createHash("sha256").update(view).digest("hex"));
		expect(hex(sha512(view))).toBe(createHash("sha512").update(view).digest("hex"));
	});
});
