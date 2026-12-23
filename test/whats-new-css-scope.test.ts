import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Every selector of every rule (rules inside @media too). */
const selectors = (): string[] =>
	[...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => (m[1] ?? "").split(",").map((s) => s.trim()));

describe("What's new's styles", () => {
	it("close every rule they open", () => {
		let depth = 0;
		for (const ch of css) {
			depth += ch === "{" ? 1 : ch === "}" ? -1 : 0;
			expect(depth).toBeGreaterThanOrEqual(0);
		}
		expect(depth).toBe(0);
	});

	// The browser matches a rule from its last compound (its key selector). A rule ending in a tag or in one of
	// Obsidian's classes is checked against every such element, Jet's own window too, at every redraw.
	it("key every rule on a What's new class, so no rule is checked against Jet's window", () => {
		const ours = selectors().filter((s) => /\.jet-(wn|lcol)/.test(s));
		expect(ours.length).toBeGreaterThan(50);
		const loose = ours.filter((s) => !/\.jet-(wn|lcol)[\w-]*/.test(s.split(/[\s>+~]+/).at(-1) ?? ""));
		expect(loose).toEqual([]);
	});
});
