import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the rule written for exactly `selector`. */
const rule = (selector: string): string => {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) return m[2] ?? "";
	return "";
};

describe("the Files line's styles", () => {
	it("sticks at the top of the list over the rows scrolled under it", () => {
		expect(rule(".jet-modal .fx-strip")).toMatch(/position:\s*sticky/);
	});

	it("when it says none found, takes the window's own background, never transparent, so no row shows through it", () => {
		const quiet = rule(".jet-modal .fx-strip.is-quiet");
		expect(quiet).toMatch(/background:\s*var\(--background-primary\)/);
		expect(quiet).not.toMatch(/transparent/);
	});
});
