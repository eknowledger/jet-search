import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the rule written for exactly `selector`. */
const rule = (selector: string): string => {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) return m[2] ?? "";
	return "";
};

describe("the line under the box's styles", () => {
	it("is a recessed bar when it says something, and the window's own background, with no line under it, when blank", () => {
		expect(rule(".jet-rl")).toMatch(/background:\s*var\(--background-secondary\)/);
		const blank = rule(".jet-rl.is-blank");
		expect(blank).toMatch(/background:\s*transparent/);
		// The border keeps its width, so the line keeps its height and the rows under it never move.
		expect(blank).toMatch(/border-bottom-color:\s*transparent/);
		expect(blank).not.toMatch(/height|border-bottom:|border-width/);
	});
});
