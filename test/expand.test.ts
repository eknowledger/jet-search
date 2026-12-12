import { describe, expect, it } from "vitest";
import { commonest } from "../src/engine/expand";

describe("commonest terms of a range", () => {
	it("is the stable sort by count, cut to the cap, or the range in order when it fits", () => {
		let seed = 7;
		const r = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
		for (let k = 0; k < 300; k++) {
			const df = Uint32Array.from({ length: 200 }, () => Math.floor(r() * (k % 3 === 0 ? 4 : 50)));
			const from = Math.floor(r() * 100);
			const to = from + Math.floor(r() * 100);
			const skip = r() < 0.5 ? from + Math.floor(r() * (to - from + 1)) : -1;
			const cap = Math.floor(r() * 70);
			let want = Array.from({ length: to - from }, (_, i) => from + i).filter((t) => t !== skip);
			if (want.length > cap) want = want.sort((a, b) => (df[b] as number) - (df[a] as number)).slice(0, cap);
			expect(commonest({ df: (t) => df[t] as number }, from, to, skip, cap)).toEqual(want);
		}
	});
});
