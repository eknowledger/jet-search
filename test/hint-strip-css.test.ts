import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the rule written for exactly `selector`. */
const rule = (selector: string): string => {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) return m[2] ?? "";
	return "";
};

/** A length the rule sets, in px. */
const px = (body: string, prop: string): number => {
	const m = new RegExp(`(?:^|[;\\s])${prop}:\\s*(-?\\d+(?:\\.\\d+)?)px`).exec(body);
	if (!m) throw new Error(`${prop} not set in px`);
	return Number(m[1]);
};

describe("the footer's key caps", () => {
	const cap = rule(".jet-ht kbd");

	it("draw their edge as a ring outside the cap, not a border (a rounded border is slow to paint)", () => {
		expect(cap).toMatch(/(?:^|[;\s])border:\s*(?:0|none)\s*;/);
		// The edge over the cap's own fill, as a border is drawn over the background under it.
		expect(cap).toMatch(
			/box-shadow:\s*0 0 0 1px var\(--background-modifier-border\),\s*0 0 0 1px var\(--background-modifier-hover\)/,
		);
		expect(cap).toMatch(/background:\s*var\(--background-modifier-hover\)/);
	});

	it("keep the size and corners they had with a 1px border: 18 px high, at least 18 px wide, 4 px round", () => {
		const ring = 1;
		expect(px(cap, "height") + 2 * ring).toBe(18);
		expect(px(cap, "min-width") + 2 * ring).toBe(18);
		expect(px(cap, "border-radius") + ring).toBe(4);
		// The ring takes no room: the margin keeps the room the border took, so nothing beside a cap moves.
		expect(px(cap, "margin")).toBe(ring);
		expect(cap).toMatch(/padding:\s*0 5px/);
	});
});
