import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildDocSegment, DocSegment, LAYOUT_VERSION, mergeDocSegments } from "../../src/files/engine/segment";
import { DOC_INDEX_VERSION } from "../../src/files/worker/router";
import { asLayout3 } from "./layout3";
import { fixtureFiles } from "./layout2-fixture";
import { bytes } from "./segment-bytes";

/**
 * The bytes a build of the same files writes, per index version and segment layout. An entry is never
 * changed: bytes that change are a new layout, stored under a new `DOC_INDEX_VERSION` (and a new
 * `LAYOUT_VERSION` when the segment format changes), so an index written before is rewritten or rebuilt
 * rather than misread. That covers what the dictionary stores, such as which terms are endings. From
 * layout 4 on, the digest is of the buffer then the postings.
 */
const PINNED: Record<string, string> = {
	"7/3": "29700a2c2538a6eec9e3e86c846c594470be3e0c20db5463d4228475742dc00d",
	"8/4": "5ad99388a92ebaeb8e8c55f95d8d3f2d898f7ca7fec2bd1933d75b924dcc075b",
};

const digest = (parts: readonly Uint8Array[]): string => {
	const h = createHash("sha256");
	for (const p of parts) h.update(p);
	return h.digest("hex");
};

describe("the files index layout", () => {
	it("writes the bytes pinned for its version", () => {
		// Invented files frozen in the tests (a corpus made in the tests may change with them).
		const files = fixtureFiles;
		const built = buildDocSegment(files);
		const seg = DocSegment.of(built);
		expect(seg.table.endingCount).toBeGreaterThan(5);
		expect(seg.table.endingCount).toBeLessThan(seg.termCount);
		// A merge writes the same bytes, so this covers it too.
		const half = files.length >> 1;
		const parts = [buildDocSegment(files.slice(0, half)), buildDocSegment(files.slice(half))];
		expect(bytes(mergeDocSegments(parts.map((b) => ({ seg: DocSegment.of(b), dead: null }))))).toEqual(
			bytes(built),
		);
		expect(digest(bytes(built))).toBe(PINNED[`${DOC_INDEX_VERSION}/${LAYOUT_VERSION}`]);
	});

	it("keeps the postings and every other section as version 7 wrote them, only the postings apart", () => {
		const seg = DocSegment.of(buildDocSegment(fixtureFiles));
		expect(digest([new Uint8Array(asLayout3(seg))])).toBe(PINNED["7/3"]);
	});
});
