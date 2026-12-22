import { describe, expect, it } from "vitest";
import { NameIndex, type NameItem } from "../src/tier0/names";
import { Ranks } from "../src/pins/ranks";

const item = (id: number, path: string): NameItem => ({
	id,
	name: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/u, ""),
	aliases: [],
	path,
});
const index = (): NameIndex =>
	new NameIndex([
		item(1, "Archive/Moving to Lisbon/Moving to Lisbon.md"),
		item(2, "Archive/Moving to Lisbon/First week in Lisbon.md"),
		item(3, "Projects/Half Marathon/Race — Lisbon Half Marathon 2027.md"),
		item(4, "Resources/Articles/A short history of the Lisbon earthquake of 1755.md"),
		item(5, "Areas/Home/Boiler service.md"),
		...Array.from({ length: 60 }, (_, i) => item(10 + i, `Archive/Lisbon trip ${i}.md`)),
	]);
const rankOf = (lists: { pinned?: string[]; folders?: string[]; notes?: string[] }) => {
	const r = Ranks.of({ pinned: [], notes: [], folders: [], ...lists }) as Ranks;
	return (p: string) => r.group(p);
};
const ids = (hits: ReadonlyArray<{ id: number }>) => hits.map((h) => h.id);

describe("pins and lower ranks in the names", () => {
	it("ranks the names as the engine does, before the best are kept, so rows do not jump", () => {
		const n = index();
		const plain = ids(n.match("lisbon", { limit: 8 }));
		expect(plain).not.toContain(4);
		const rank = rankOf({
			pinned: ["Resources/Articles/A short history of the Lisbon earthquake of 1755.md"],
			folders: ["Archive"],
		});
		const got = ids(n.match("lisbon", { limit: 8, rank }));
		expect(got[0]).toBe(4);
		expect(got[1]).toBe(3);
		expect(got.slice(2).every((id) => id === 1 || id === 2 || id >= 10)).toBe(true);
	});

	it("never adds a pinned name that does not match", () => {
		const n = index();
		const rank = rankOf({ pinned: ["Areas/Home/Boiler service.md"] });
		expect(ids(n.match("lisbon", { limit: 70, rank }))).not.toContain(5);
	});

	it("gives today's names, hit for hit, with nothing pinned or lowered", () => {
		const n = index();
		expect(n.match("lisbon half", { limit: 8, rank: () => 1 })).toEqual(n.match("lisbon half", { limit: 8 }));
	});
});
