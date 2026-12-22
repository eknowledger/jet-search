import { describe, expect, it } from "vitest";
import { Vectors } from "../src/meaning/vectors";
import { Ranks } from "../src/pins/ranks";

/** Notes at falling closeness to the question (1, 0): `n0` nearest. */
const vectors = (n: number, prefix = "n"): Vectors => {
	const v = new Vectors("tiny", 2);
	for (let i = 0; i < n; i++) {
		const a = (i / n) * (Math.PI / 2);
		v.set(`${prefix}${i}.md`, 0, new Float32Array([Math.cos(a), Math.sin(a)]));
	}
	return v;
};
const q = new Float32Array([1, 0]);
const rank = (lists: { pinned?: string[]; folders?: string[]; notes?: string[] }) => {
	const r = Ranks.of({ pinned: [], notes: [], folders: [], ...lists }) as Ranks;
	return (p: string) => r.group(p);
};

describe("pins and lower ranks by meaning", () => {
	it("puts a pinned note first among the nearest, and never adds one that is not near", () => {
		const v = vectors(10);
		expect(v.nearest(q, 3, undefined, rank({ pinned: ["n2.md"] })).map((x) => x.path)).toEqual([
			"n2.md",
			"n0.md",
			"n1.md",
		]);
		expect(v.nearest(q, 3, undefined, rank({ pinned: ["n9.md"] })).map((x) => x.path)).toEqual([
			"n0.md",
			"n1.md",
			"n2.md",
		]);
	});

	it("leaves the room to the other notes before keeping the nearest, the lowered ones after them", () => {
		const v = vectors(6);
		const low = rank({ notes: ["n0.md", "n1.md"] });
		expect(v.nearest(q, 3, undefined, low).map((x) => x.path)).toEqual(["n2.md", "n3.md", "n4.md"]);
		expect(v.nearest(q, 6, undefined, low).map((x) => x.path)).toEqual([
			"n2.md",
			"n3.md",
			"n4.md",
			"n5.md",
			"n0.md",
			"n1.md",
		]);
	});

	it("gives today's list with nothing pinned or lowered", () => {
		const v = vectors(8);
		expect(v.nearest(q, 5, undefined, () => 1)).toEqual(v.nearest(q, 5));
	});
});
