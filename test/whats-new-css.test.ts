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

	it("keeps What's new's play button a 58 px circle, its triangle nudged right inside it", () => {
		const all = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
			.filter((m) => (m[1] ?? "").split(",").some((s) => s.trim() === ".jet-wn button.jet-wn-play"))
			.map((m) => m[2] ?? "")
			.join(";");
		expect(all).toMatch(/width:\s*58px/);
		expect(all).toMatch(/height:\s*58px/);
		expect(all).toMatch(/border-radius:\s*50%/);
		expect(all).toMatch(/box-sizing:\s*border-box/);
	});

	it("darkens What's new's kind labels in a light theme, so their words read on their tint", () => {
		expect(rule(".theme-light .jet-wn-pill")).toMatch(
			/color:\s*color-mix\(in srgb, rgb\(var\(--jet-wn-hue\)\) 55%, var\(--text-normal\)\)/,
		);
		expect(rule(".jet-wn-pill")).toMatch(/color:\s*rgb\(var\(--jet-wn-hue\)\)/);
	});

	it("lets only the list scroll, under the row", () => {
		expect(rule(".jet-lcol")).toMatch(/flex-direction:\s*column/);
		expect(rule(".jet-list")).toMatch(/overflow-y:\s*auto/);
		expect(rule(".jet-wnrs")).toMatch(/flex:\s*none/);
	});
});

describe("What's new's window", () => {
	it("shows no tooltips: its labels are read out, not shown on hover", () => {
		// Obsidian draws a tooltip for each element with a label unless --no-tooltip is true where it is.
		for (const at of [".modal.jet-wn", ".jet-wn-big"]) expect(rule(at), at).toMatch(/--no-tooltip:\s*true/);
	});

	it("draws no ring around the page, which holds the keys each time it shows one; a row in the list keeps its own", () => {
		expect(rule(".jet-wn-pane:focus")).toMatch(/outline:\s*none/);
		expect(rule(".jet-wn-pane:focus-visible")).toBe("");
		expect(rule(".jet-wn-row:focus-visible")).toMatch(/outline:\s*2px solid/);
	});

	it("lets Don't tell me after updates wrap on a narrow window, so it stays clear of Previous", () => {
		const tell = rule(".jet-wn.is-narrow button.jet-wn-tell");
		expect(tell).toMatch(/white-space:\s*normal/);
		expect(tell).toMatch(/height:\s*auto/);
	});

	it("keeps Previous, where you are and Next in the middle of the footer", () => {
		const foot = rule(".jet-wn-foot");
		expect(foot).toMatch(/display:\s*grid/);
		expect(foot).toMatch(/grid-template-columns:\s*1fr auto 1fr/);
		const right = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
			.filter((m) => (m[1] ?? "").split(",").some((x) => x.trim() === ".jet-wn-fr"))
			.map((m) => m[2] ?? "")
			.join(";");
		expect(right).toMatch(/justify-content:\s*flex-end/);
	});

	it("colours each kind's label from the theme, so it reads in light and dark", () => {
		for (const [k, c] of [
			["new", "green"],
			["changed", "blue"],
			["fixed", "orange"],
		])
			expect(rule(`.jet-wn-pill.is-${k}`), k).toMatch(new RegExp(`--color-${c}-rgb`));
	});

	it("puts a still's numbered list beside it, and under it on a narrow window", () => {
		expect(rule(".jet-wn-media.has-legend")).toMatch(/display:\s*flex/);
		// A long list makes the page longer, which scrolls as a whole: the list never scrolls on its own.
		expect(rule(".jet-wn-media.has-legend")).toMatch(/flex-shrink:\s*0/);
		expect(rule(".jet-wn-legend")).not.toMatch(/overflow/);
		// The still beside its list, at the top, as the text above it starts.
		expect(rule(".jet-wn-stage")).toMatch(/place-items:\s*start/);
		expect(rule(".jet-wn.is-narrow .jet-wn-media.has-legend")).toMatch(/flex-direction:\s*column/);
	});
});
