import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildDocSegment, DocSegment, LAYOUT_VERSION, mergeDocSegments } from "../../src/files/engine/segment";
import { DOC_INDEX_VERSION } from "../../src/files/worker/router";
import { fixtureFiles } from "./layout2-fixture";

/**
 * The bytes a build of the same files writes, per index version and segment layout. An entry is never
 * changed: bytes that change are a new layout, stored under a new `DOC_INDEX_VERSION` (and a new
 * `LAYOUT_VERSION` when the segment format changes), so an index written before is rewritten or rebuilt
 * rather than misread. That covers what the dictionary stores, such as which terms are endings.
 */
const PINNED: Record<string, string> = {
	"7/3": "29700a2c2538a6eec9e3e86c846c594470be3e0c20db5463d4228475742dc00d",
};

const digest = (buf: ArrayBuffer): string => createHash("sha256").update(new Uint8Array(buf)).digest("hex");

describe("the files index layout", () => {
	it("writes the bytes pinned for its version", () => {
		// Invented files frozen in the tests (a corpus made in the tests may change with them).
		const files = fixtureFiles;
		const buf = buildDocSegment(files);
		const seg = new DocSegment(buf);
		expect(seg.table.endingCount).toBeGreaterThan(5);
		expect(seg.table.endingCount).toBeLessThan(seg.termCount);
		// A merge writes the same bytes, so this covers it too.
		const half = files.length >> 1;
		const parts = [buildDocSegment(files.slice(0, half)), buildDocSegment(files.slice(half))];
		expect(digest(mergeDocSegments(parts.map((b) => ({ seg: new DocSegment(b), dead: null }))))).toBe(digest(buf));
		expect(digest(buf)).toBe(PINNED[`${DOC_INDEX_VERSION}/${LAYOUT_VERSION}`]);
	});
});
