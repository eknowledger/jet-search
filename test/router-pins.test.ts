import { describe, expect, it } from "vitest";
import type { RawNote } from "../src/engine/fields";
import type { WordsExplanation } from "../src/engine/explain";
import type { QueryReply } from "../src/worker/protocol";
import { Router } from "../src/worker/router";
import { memoryStore } from "../src/worker/store";

const timers = {
	set: (fn: () => void, ms: number) => setTimeout(fn, ms),
	clear: (h: unknown) => clearTimeout(h as number),
};
const raw = (path: string, text: string, mtime = 1000): RawNote => ({
	path,
	mtime,
	text,
	bodyStart: 0,
	aliases: [],
	headings: [],
	tags: [],
	links: [],
	inLinks: 0,
});
const ask = async (r: Router, text: string, extra: object = {}): Promise<string[]> =>
	((await r.handle({ op: "query", seq: 1, text, limit: 50, now: 0, ...extra })) as QueryReply).hits.map(
		(h) => h.path,
	);

const router = async (): Promise<Router> => {
	const r = new Router(() => memoryStore(), timers);
	await r.handle({ op: "open", vaultId: "v", stemming: [] });
	await r.handle({
		op: "batch",
		notes: [
			raw("Archive/Moving to Lisbon.md", "lisbon lisbon lisbon lisbon move"),
			raw("Archive/First week in Lisbon.md", "lisbon lisbon lisbon week"),
			raw("Projects/Race Lisbon.md", "lisbon race"),
			raw("Resources/Earthquake.md", "lisbon earthquake history"),
		],
		last: true,
	});
	return r;
};

describe("pins and lower ranks in the search worker", () => {
	it("ranks by the lists it was sent, and by none until then", async () => {
		const r = await router();
		const plain = await ask(r, "lisbon");
		expect(plain.at(-1)).toBe("Resources/Earthquake.md");
		await r.handle({
			op: "ranks",
			lists: { pinned: ["Resources/Earthquake.md"], notes: [], folders: ["Archive"] },
		});
		expect(await ask(r, "lisbon")).toEqual([
			"Resources/Earthquake.md",
			"Projects/Race Lisbon.md",
			...plain.filter((p) => p.startsWith("Archive/")),
		]);
		await r.handle({ op: "ranks", lists: { pinned: [], notes: [], folders: [] } });
		expect(await ask(r, "lisbon")).toEqual(plain);
	});

	it("ranks a folder normally for a search wholly inside it", async () => {
		const r = await router();
		await r.handle({
			op: "ranks",
			lists: { pinned: [], notes: ["Archive/Moving to Lisbon.md"], folders: ["Archive"] },
		});
		// Inside the folder: its notes in their usual order, the note lowered by itself still after them.
		expect(
			await ask(r, "lisbon", {
				allow: ["Archive/Moving to Lisbon.md", "Archive/First week in Lisbon.md"],
				normal: ["Archive"],
			}),
		).toEqual(["Archive/First week in Lisbon.md", "Archive/Moving to Lisbon.md"]);
	});

	it("ranks plainly when asked to (In Best match only, sorted otherwise)", async () => {
		const r = await router();
		const plain = await ask(r, "lisbon");
		await r.handle({
			op: "ranks",
			lists: { pinned: ["Resources/Earthquake.md"], notes: [], folders: ["Archive"] },
		});
		expect(await ask(r, "lisbon", { plain: true })).toEqual(plain);
	});

	it("follows a renamed note in the lists it holds only through the next lists sent", async () => {
		const r = await router();
		await r.handle({ op: "ranks", lists: { pinned: ["Projects/Race Lisbon.md"], notes: [], folders: [] } });
		expect((await ask(r, "lisbon"))[0]).toBe("Projects/Race Lisbon.md");
		await r.handle({ op: "rename", from: "Projects/Race Lisbon.md", to: "Projects/Race.md" });
		await r.handle({ op: "ranks", lists: { pinned: ["Projects/Race.md"], notes: [], folders: [] } });
		expect((await ask(r, "lisbon"))[0]).toBe("Projects/Race.md");
	});

	it("explains a note's place as the search lists it", async () => {
		const r = await router();
		await r.handle({ op: "ranks", lists: { pinned: ["Resources/Earthquake.md"], notes: [], folders: [] } });
		const x = (await r.handle({
			op: "explain",
			mode: "words",
			text: "lisbon",
			path: "Resources/Earthquake.md",
			limit: 50,
			now: 0,
		})) as WordsExplanation;
		expect(x.note?.rank).toBe(1);
	});
});
