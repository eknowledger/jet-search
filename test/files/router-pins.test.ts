import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { defaultRegistry } from "../../src/files/readers/registry";
import { DocRouter } from "../../src/files/worker/router";
import { memoryDocStore } from "../../src/files/worker/store";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** Six files about a boiler, the two in Archive the best match and Docs/f5 the worst. */
const FILES = new Map<string, Uint8Array>(
	["Archive/f0.txt", "Archive/f1.txt", "Docs/f2.txt", "Docs/f3.txt", "Docs/f4.txt", "Docs/f5.txt"].map((p, i) => [
		p,
		enc(`${"boiler ".repeat(12 - 2 * i)}${"pump ".repeat(4 * i)}`),
	]),
);

const router = async (): Promise<DocRouter> => {
	const r = new DocRouter({
		store: memoryDocStore(),
		registry: defaultRegistry(),
		fetch: (url) => Promise.resolve((FILES.get(url.slice("vault://".length)) as Uint8Array).slice()),
		yieldNow: () => Promise.resolve(),
	});
	let mtime = 1000;
	await r.diff(
		[...FILES].map(([path, bytes]) => ({ path, size: bytes.length, mtime: mtime++, url: `vault://${path}` })),
		true,
	);
	await r.idle();
	return r;
};

const paths = (r: DocRouter): string[] => r.query("boiler", { limit: 3 }).hits.map((h) => h.path);

describe("doc router: pins and lower ranks", () => {
	it("ranks by them before its cut, and not at all for a search asked plainly", async () => {
		const r = await router();
		const plain = r.query("boiler", { limit: 3 }).hits;
		expect(plain.map((h) => h.path)).toEqual(["Archive/f0.txt", "Archive/f1.txt", "Docs/f2.txt"]);
		r.setRanks({ pinned: ["Docs/f5.txt"], notes: [], folders: ["Archive"] });
		expect(paths(r)).toEqual(["Docs/f5.txt", "Docs/f2.txt", "Docs/f3.txt"]);
		expect(r.query("boiler", { limit: 3, plain: true }).hits).toEqual(plain);
	});
});
