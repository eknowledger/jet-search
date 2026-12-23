import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the rule written for exactly `selector`. */
const rule = (selector: string): string => {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) return m[2] ?? "";
	return "";
};

describe("the list's column, with the row offering What's new", () => {
	it("goes whole when the explanation takes a narrow window, the row with the list", () => {
		expect(rule(".jet-modal.is-explaining.is-narrow .jet-lcol")).toMatch(/display:\s*none/);
		// Without the row there is no column: the list itself goes.
		expect(rule(".jet-modal.is-explaining.is-narrow .jet-list")).toMatch(/display:\s*none/);
	});

	it("goes whole when help takes the list's place, the row with the list", () => {
		for (const at of [".jet-modal.is-helping.is-narrow", ".jet-modal.is-helping.is-preview-off"]) {
			expect(rule(`${at} .jet-list`), at).toMatch(/display:\s*none/);
			expect(rule(`${at} .jet-lcol`), at).toMatch(/display:\s*none/);
		}
	});

	it("lets only the list scroll, under the row", () => {
		expect(rule(".jet-lcol")).toMatch(/flex-direction:\s*column/);
		expect(rule(".jet-list")).toMatch(/overflow-y:\s*auto/);
		expect(rule(".jet-wnrs")).toMatch(/flex:\s*none/);
	});
});
