import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the rule written for exactly `selector`. */
const rule = (selector: string): string => {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) return m[2] ?? "";
	return "";
};

describe("the tip's styles", () => {
	// A change of the tip's words is laid out inside the tip alone. Chromium lays a box out on its own only
	// when its size cannot depend on what it holds (contained in size and layout) and it is not a flex item, nor
	// placed where it would sit in the flow: otherwise the window's whole column is laid out again, in the frame
	// that draws the results.
	it("lays its words out in a box of its own: contained, sized, and a block in a block", () => {
		expect(rule(".jet-tip")).toMatch(/display:\s*block/);
		expect(rule(".jet-tip")).toMatch(/height:\s*30px/);
		const inner = rule(".jet-tip-in");
		expect(inner).toMatch(/contain:\s*strict/);
		expect(inner).toMatch(/height:\s*100%/);
		expect(inner).toMatch(/box-sizing:\s*border-box/);
	});

	it("its status line, read out as the tip changes, is placed and contained too", () => {
		const say = rule(".jet-tip-say");
		expect(say).toMatch(/contain:\s*strict/);
		expect(say).toMatch(/(^|;)\s*top:\s*0\s*(;|$)/);
		expect(say).toMatch(/(^|;)\s*left:\s*0\s*(;|$)/);
	});
});
