import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error The script is plain JavaScript, run by the release workflow too.
import { commands, compare, filesOf, MEDIA_DIR, sizeOf } from "../scripts/whats-new-media.mjs";

const M = {
	"2.0.0": {
		"Added/Reset button": {
			media: [
				{ file: "reset.mp4", bytes: 10, poster: "reset.poster.webp", posterBytes: 2 },
				{ file: "reset-panel.webp", bytes: 5 },
			],
		},
		"Added/Share a link": {
			media: [{ file: "reset.mp4", bytes: 10, poster: "reset.poster.webp", posterBytes: 2 }],
		},
		"Fixed/Labels": { guide: "labels" },
	},
};

describe("What's new: each release's files", () => {
	it("names a release's files once each, in order, a recording's poster before it", () => {
		expect(filesOf(M, "2.0.0")).toEqual(["reset.poster.webp", "reset.mp4", "reset-panel.webp"]);
		expect(filesOf(M, "1.0.0")).toEqual([]);
	});

	it("finds what a release lacks, holds at another size, or holds of What's new's kinds besides (never another file)", () => {
		const assets = new Map([
			["main.js", 1],
			["manifest.json", 1],
			["styles.css", 1],
			["reset.mp4", 11],
			["old.webp", 3],
			["notes.zip", 9],
		]);
		expect(compare(M, "2.0.0", assets)).toEqual({
			missing: ["reset.poster.webp", "reset-panel.webp"],
			wrong: ["reset.mp4"],
			extra: ["old.webp"],
		});
		expect(
			compare(
				M,
				"2.0.0",
				new Map([
					["reset.poster.webp", 2],
					["reset.mp4", 10],
					["reset-panel.webp", 5],
				]),
			),
		).toEqual({
			missing: [],
			wrong: [],
			extra: [],
		});
	});

	it("leaves a release the manifest does not name as it is", () => {
		expect(compare(M, "9.9.9", new Map([["old.mp4", 3]]))).toEqual({ missing: [], wrong: [], extra: [] });
	});

	it("attaches what a release lacks, replaces what it holds at another size, and removes what it no longer names", () => {
		expect(
			commands("2.0.0", { missing: ["reset.poster.webp"], wrong: ["reset.mp4"], extra: ["old.webp"] }),
		).toEqual([
			["release", "upload", "2.0.0", "--repo", "eknowledger/jet-search", `${MEDIA_DIR}/reset.poster.webp`],
			["release", "upload", "2.0.0", "--repo", "eknowledger/jet-search", "--clobber", `${MEDIA_DIR}/reset.mp4`],
			["release", "delete-asset", "2.0.0", "old.webp", "--repo", "eknowledger/jet-search", "--yes"],
		]);
		expect(commands("2.0.0", { missing: [], wrong: [], extra: [] })).toEqual([]);
	});

	it("reads a file's kind and size from the file itself: a recording's 1280 × 800, a still's", () => {
		expect(
			sizeOf(
				"reset.mp4",
				() => "1280,800\n",
				() => 123,
			),
		).toEqual({ kind: "rec", w: 1280, h: 800, bytes: 123 });
		expect(
			sizeOf(
				"panel.webp",
				() => "1280,800",
				() => 45,
			),
		).toEqual({ kind: "shot", w: 1280, h: 800, bytes: 45 });
	});

	it("is attached by the release workflow, from the files in the repository", () => {
		const wf = readFileSync(".github/workflows/release.yml", "utf8");
		expect(MEDIA_DIR).toBe("docs/media/whats-new");
		expect(wf).toContain('node scripts/whats-new-media.mjs files "${GITHUB_REF_NAME}"');
		expect(wf).toMatch(/gh release create "\$\{GITHUB_REF_NAME\}" main\.js manifest\.json styles\.css \$\{?media/);
	});
});
