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

	it("lets Don't tell me after updates wrap in a window too tight for the footer, so it stays clear of Previous", () => {
		const tell = rule(".jet-wn.is-tight button.jet-wn-tell");
		expect(tell).toMatch(/white-space:\s*normal/);
		expect(tell).toMatch(/height:\s*auto/);
	});

	it("keeps only the arrows of Previous and Next in a window too tight for their names, the option wrapping first", () => {
		// Between 560 and 760 px a name, its release and Turned off… did not fit: Next ran under Full changelog.
		expect(rule(".jet-wn.is-tight .jet-wn-nn")).toMatch(/display:\s*none/);
		expect(rule(".jet-wn.is-tight .jet-wn-nv")).toMatch(/display:\s*none/);
		expect(rule(".jet-wn.is-tight .jet-wn-foot")).toMatch(
			/grid-template-columns:\s*minmax\(min-content, 1fr\) minmax\(0, auto\) minmax\(max-content, 1fr\)/,
		);
		// A narrow window keeps its own columns, the option's text wrapping in a third of the footer.
		expect(rule(".jet-wn.is-narrow .jet-wn-foot")).toMatch(/grid-template-columns:\s*1fr auto 1fr/);
	});

	it("gives the footer's sides the width of their buttons, Previous and Next giving up room first", () => {
		// A long name (Nothing found, said calmly) ran under Full changelog and cut Don't tell me after updates:
		// the sides could shrink to nothing while the middle kept its whole width.
		expect(rule(".jet-wn-foot")).toMatch(/grid-template-columns:\s*minmax\(max-content, 1fr\) minmax\(0, auto\)/);
		expect(rule(".jet-wn-nav")).toMatch(/min-width:\s*0/);
		const btn = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
			.filter((m) => (m[1] ?? "").split(",").some((x) => x.trim() === ".jet-wn-next"))
			.map((m) => m[2] ?? "")
			.join(";");
		expect(btn).toMatch(/min-width:\s*0/);
		expect(rule(".jet-wn-nn")).toMatch(/text-overflow:\s*ellipsis/);
	});

	it("keeps Previous, where you are and Next in the middle of the footer", () => {
		const foot = rule(".jet-wn-foot");
		expect(foot).toMatch(/display:\s*grid/);
		expect(foot).toMatch(
			/grid-template-columns:\s*minmax\(max-content, 1fr\) minmax\(0, auto\) minmax\(max-content, 1fr\)/,
		);
		const right = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
			.filter((m) => (m[1] ?? "").split(",").some((x) => x.trim() === ".jet-wn-fr"))
			.map((m) => m[2] ?? "")
			.join(";");
		expect(right).toMatch(/justify-content:\s*flex-end/);
	});

	it("lays a release's other changes out under each kind's label across the page, two to a row starting level", () => {
		// Each kind's own list holds the two columns, so its label is across the page, above them.
		expect(rule(".jet-wn-mu")).toMatch(/display:\s*grid/);
		expect(rule(".jet-wn-mu")).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\)/);
		expect(rule(".jet-wn-mg + .jet-wn-mg > .jet-wn-mh")).toMatch(/margin-top:\s*20px/);
		// One change, or a narrow window: one column.
		expect(rule(".jet-wn-more.is-one .jet-wn-mu")).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\);/);
		expect(rule(".jet-wn.is-narrow .jet-wn-mu")).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\);/);
		expect(rule(".jet-wn-more.is-one")).toMatch(/max-width:\s*80ch/);
		// Not CSS columns, which the plugin directory's review counts as only partly supported.
		expect(css).not.toMatch(/[\s;{]columns:|column-(span|count|width|rule|fill)|break-inside/);
	});

	it("colours each kind's label from the theme, so it reads in light and dark", () => {
		for (const [k, c] of [
			["new", "green"],
			["changed", "blue"],
			["fixed", "orange"],
		])
			expect(rule(`.jet-wn-pill.is-${k}`), k).toMatch(new RegExp(`--color-${c}-rgb`));
	});

	it("draws every recording and screenshot of a page at the page's full width, at its own shape, one under another", () => {
		expect(rule(".jet-wn-frame")).toMatch(/width:\s*100%/);
		expect(rule(".jet-wn-frame")).toMatch(/aspect-ratio:\s*var\(--jet-wn-ratio/);
		// Never held to the room left under the text, which made them small: the page scrolls instead.
		expect(rule(".jet-wn-frame")).not.toMatch(/cqh|max-height/);
		expect(rule(".jet-wn-pane")).toMatch(/overflow:\s*auto/);
		expect(rule(".jet-wn-stack")).toMatch(/flex-direction:\s*column/);
	});

	it("places a still's dots, its light and its label from the part's box alone, and dims the rest only while one is shown", () => {
		expect(rule(".jet-wn button.jet-wn-dot")).toMatch(/left:\s*clamp\([^;]*var\(--x\)/);
		expect(rule(".jet-wn button.jet-wn-dot")).toMatch(/top:\s*clamp\([^;]*var\(--y\)/);
		for (const k of ["--l", "--t", "--w", "--h"]) expect(rule(".jet-wn-spot")).toContain(`var(${k})`);
		expect(rule(".jet-wn-spot")).toMatch(/box-shadow:\s*0 0 0 9999px/);
		expect(rule(".jet-wn-spot")).toMatch(/opacity:\s*0/);
		expect(rule(".jet-wn-spot")).toMatch(/pointer-events:\s*none/);
		expect(rule(".jet-wn-frame.is-spot .jet-wn-spot")).toMatch(/opacity:\s*1/);
		expect(rule(".jet-wn-plab.is-above")).toMatch(/bottom:\s*calc\(100% - var\(--y\)/);
		// The numbers' order is the still's own: they never show through the map over the page.
		expect(rule(".jet-wn-frame")).toMatch(/isolation:\s*isolate/);
		expect(rule(".jet-wn-bf")).toMatch(/isolation:\s*isolate/);
	});

	it("draws a release in the map as a bar, apart from its pages", () => {
		expect(rule(".jet-wn-row.is-group")).toMatch(/background:\s*var\(--background-secondary\)/);
		expect(rule(".jet-wn-row.is-group")).toMatch(/border:\s*1px solid/);
		const all = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
			.filter((m) => (m[1] ?? "").split(",").some((x) => x.trim() === ".jet-wn-row.is-group .jet-wn-rn"))
			.map((m) => m[2])
			.join("");
		expect(all).toMatch(/font-weight:\s*700/);
	});
});
