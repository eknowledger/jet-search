import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error The script is plain JavaScript, run by the maintainers.
import { MEDIA_DIR, sizeOf } from "../scripts/whats-new-media.mjs";

describe("What's new: its media files", () => {
	it("reads a file's kind, size and SHA-256 from the file itself: a recording's 1280 × 800, a still's", () => {
		expect(
			sizeOf(
				"reset.mp4",
				() => "1280,800\n",
				() => 123,
				() => "ab12",
			),
		).toEqual({ kind: "rec", w: 1280, h: 800, bytes: 123, sha256: "ab12" });
		expect(
			sizeOf(
				"panel.webp",
				() => "1280,800",
				() => 45,
				(f: string) => `of ${f}`,
			),
		).toEqual({ kind: "shot", w: 1280, h: 800, bytes: 45, sha256: "of panel.webp" });
	});

	it("are files in the repository, never on a release: the workflow publishes only the three files Obsidian installs", () => {
		const wf = readFileSync(".github/workflows/release.yml", "utf8");
		expect(MEDIA_DIR).toBe("docs/media/whats-new");
		expect(wf).not.toContain("whats-new-media");
		expect(wf).toMatch(/gh release create "\$\{GITHUB_REF_NAME\}" main\.js manifest\.json styles\.css \\\n/);
		expect(readFileSync("scripts/whats-new-media.mjs", "utf8")).not.toMatch(/\bgh\b|release (upload|delete-asset)/);
	});
});
