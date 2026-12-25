import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the rule written for exactly `selector`, in `sheet` (the whole file, or one media block of it). */
const rule = (selector: string, sheet = css): string => {
	for (const m of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) return m[2] ?? "";
	return "";
};

describe("the Report issue window's styles", () => {
	it("keeps What happened and the buttons in view: only the report and its side panel give up room (#138)", () => {
		// Obsidian's window is a column with a height limit: its content is one too, and may be shorter than its parts.
		const content = rule(".jet-support-modal .modal-content");
		expect(content).toMatch(/display:\s*flex/);
		expect(content).toMatch(/flex-direction:\s*column/);
		expect(content).toMatch(/min-height:\s*0/);
		// Every part keeps its height but the report's grid, which shrinks, its one row with it.
		expect(rule(".jet-support-modal .modal-content > *")).toMatch(/flex-shrink:\s*0/);
		const body = rule(".jet-support-modal .modal-content > .jet-support-body");
		expect(body).toMatch(/flex:\s*0 1 auto/);
		expect(body).toMatch(/grid-template-rows:\s*minmax\(0,\s*1fr\)/);
		// Never below about six lines of the report: in a window too short for that, Obsidian's window scrolls.
		expect(body).toMatch(/min-height:\s*6em/);
		// Each side of it scrolls on its own.
		expect(rule(".jet-support-report")).toMatch(/overflow:\s*auto/);
		expect(rule(".jet-support-side")).toMatch(/overflow:\s*auto/);
	});

	it("keeps room for the report in a narrow window, where its side panel goes under it (#138)", () => {
		const narrow = /@media \(max-width: 600px\)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/.exec(css)?.[1] ?? "";
		expect(narrow).toMatch(/\.jet-support-body/);
		// Two rows, the report's first: the side panel's row is no longer one the grid fills before the report's.
		const body = rule(".jet-support-modal .modal-content > .jet-support-body", narrow);
		expect(body).toMatch(/grid-template-rows:\s*minmax\(0,\s*1fr\)\s+auto/);
		// The side panel's height is capped, and it scrolls in it; the floor keeps six lines of the report above it.
		expect(rule(".jet-support-modal", narrow)).toMatch(/--jet-support-side-max:\s*\d+vh/);
		expect(rule(".jet-support-side", narrow)).toMatch(/max-height:\s*var\(--jet-support-side-max\)/);
		expect(body).toMatch(/min-height:\s*calc\(6em \+ var\(--jet-support-side-max\)\)/);
	});
});
