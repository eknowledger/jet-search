import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error The script is plain JavaScript, run by the release workflow too.
import { compare, filesOf, MEDIA_DIR } from "../scripts/whats-new-media.mjs";

const M = {
	"2.0.0": {
		"Added/Reset button": {
			media: [
				{ file: "reset.mp4", bytes: 10 },
				{ file: "reset-panel.webp", bytes: 5 },
			],
		},
		"Added/Share a link": { media: [{ file: "reset.mp4", bytes: 10 }] },
		"Fixed/Labels": { guide: "labels" },
	},
};

describe("What's new: each release's files", () => {
	it("names a release's files once each, in order", () => {
		expect(filesOf(M, "2.0.0")).toEqual(["reset.mp4", "reset-panel.webp"]);
		expect(filesOf(M, "1.0.0")).toEqual([]);
	});

	it("finds what a release lacks, holds at another size, or holds besides the plugin's own three files", () => {
		const assets = new Map([
			["main.js", 1],
			["manifest.json", 1],
			["styles.css", 1],
			["reset.mp4", 11],
			["old.webp", 3],
		]);
		expect(compare(M, "2.0.0", assets)).toEqual({
			missing: ["reset-panel.webp"],
			wrong: ["reset.mp4"],
			extra: ["old.webp"],
		});
		expect(
			compare(
				M,
				"2.0.0",
				new Map([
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

	it("is attached by the release workflow, from the files in the repository", () => {
		const wf = readFileSync(".github/workflows/release.yml", "utf8");
		expect(MEDIA_DIR).toBe("docs/media/whats-new");
		expect(wf).toContain('node scripts/whats-new-media.mjs files "${GITHUB_REF_NAME}"');
		expect(wf).toMatch(/gh release create "\$\{GITHUB_REF_NAME\}" main\.js manifest\.json styles\.css \$\{?media/);
	});
});
