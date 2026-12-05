import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the rule written for exactly `selector`. */
const rule = (selector: string): string => {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) return m[2] ?? "";
	return "";
};

describe("the drawn page's styles", () => {
	// The words on a drawn page are blended onto it. Blended over the page's canvas, which the window draws
	// apart, each mark made the window draw the whole search window again on its own: a page with 30 marks
	// held hundreds of MB of the GPU's memory. Kept inside the page's box, they blend there, onto the same
	// page, and only the marks are drawn apart.
	it("blends the marks inside the page's box", () => {
		expect(rule(".jet-pv .fx-pv-mark")).toMatch(/mix-blend-mode:\s*multiply/);
		expect(rule(".jet-pv .fx-pv-pic")).toMatch(/isolation:\s*isolate/);
	});
});
