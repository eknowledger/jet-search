import { describe, expect, it } from "vitest";
import { onlineOnly } from "../../src/files/discovery/online";

describe("a file stored online only", () => {
	it("is one with a size but no blocks on disk (iCloud Drive's dataless file); any other is on this machine", async () => {
		const stat = (s: { size: number; blocks?: number }) => () => Promise.resolve(s);
		expect(await onlineOnly(stat({ size: 6832, blocks: 0 }), "/v/a.pdf")).toBe(true);
		expect(await onlineOnly(stat({ size: 6832, blocks: 16 }), "/v/a.pdf")).toBe(false);
		// An empty file has no blocks either.
		expect(await onlineOnly(stat({ size: 0, blocks: 0 }), "/v/a.pdf")).toBe(false);
		// No block count (a platform that does not give one): never taken for online only.
		expect(await onlineOnly(stat({ size: 6832 }), "/v/a.pdf")).toBe(false);
		expect(await onlineOnly(() => Promise.reject(new Error("gone")), "/v/a.pdf")).toBe(false);
	});
});
