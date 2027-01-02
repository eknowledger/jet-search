import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// What's new draws `code` and **bold** only, so a word between single stars would show its stars.
const single = /(?<![*\w])\*(?![*\s])[^*\n]+?(?<![*\s])\*(?![*\w])/g;
const outsideCode = (s: string): string => s.replace(/`[^`\n]*`/g, "");

describe("What's new text", () => {
	it("has no words between single stars in the changelog", () => {
		const lines = readFileSync("CHANGELOG.md", "utf8").split("\n");
		expect(lines.filter((l) => outsideCode(l).match(single))).toEqual([]);
	});

	it("has no words between single stars in the pages' leads and points", () => {
		const data = JSON.parse(readFileSync("docs/media/whats-new/whats-new.json", "utf8")) as Record<
			string,
			Record<string, { lead?: string; points?: string[] }>
		>;
		const texts = Object.values(data).flatMap((changes) =>
			Object.values(changes).flatMap((c) => [c.lead ?? "", ...(c.points ?? [])]),
		);
		expect(texts.filter((t) => outsideCode(t).match(single))).toEqual([]);
	});
});
