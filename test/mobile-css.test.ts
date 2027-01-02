import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("styles.css", "utf8");
const MARK = "/* Phones and tablets */";

/** The rules written after the marker, as [selector, body] pairs (no nested at-rules in this block). */
const mobileRules = (): Array<[string, string]> => {
	const at = css.indexOf(MARK);
	if (at < 0) return [];
	const out: Array<[string, string]> = [];
	for (const m of css
		.slice(at + MARK.length)
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		out.push([(m[1] ?? "").trim(), (m[2] ?? "").trim()]);
	return out;
};

const rule = (selector: string): string | undefined =>
	mobileRules().find(([s]) => s.split(/,\s*/).includes(selector))?.[1];

describe("phone styles", () => {
	// Everything for phones sits in one block at the end of styles.css, and every selector in it starts
	// with a class Obsidian puts on the body of a phone or tablet, so desktop never reads any of it.
	it("every rule in the phone block is under body.is-mobile or body.is-phone", () => {
		const rules = mobileRules();
		expect(rules.length).toBeGreaterThan(0);
		const loose = rules
			.flatMap(([s]) => s.split(/,\s*/))
			.filter((s) => !/^body\.is-(mobile|phone|tablet)\b/.test(s));
		expect(loose).toEqual([]);
	});

	// Obsidian's Quick Switcher on a phone: the screen's width, from under the header down to the bottom or the
	// keyboard, inside the safe areas, rounded at the top only.
	it("on a phone the window is a sheet from under the header to the bottom, as the Quick Switcher is", () => {
		const w = rule("body.is-phone .modal-container .modal.jet-modal") ?? "";
		expect(w).toMatch(
			/--jet-top:\s*calc\(var\(--safe-area-inset-top\) \+ var\(--header-height\) \+ var\(--size-4-4\)\)/,
		);
		expect(w).toMatch(/margin-top:\s*var\(--jet-top\)/);
		expect(w).toMatch(/width:\s*100vw/);
		expect(w).toMatch(/height:\s*calc\(100% - var\(--jet-top\)\)/);
		expect(w).toMatch(/max-width:\s*none/);
		// The keyboard takes the bottom of the screen: the sheet ends above it.
		expect(w).toMatch(/max-height:\s*calc\(100vh - var\(--keyboard-height, 0px\) - var\(--jet-top\)\)/);
		expect(w).toMatch(
			/padding:\s*0 var\(--safe-area-inset-right\) var\(--safe-area-inset-bottom\) var\(--safe-area-inset-left\)/,
		);
		expect(w).toMatch(
			/border-radius:\s*var\(--touch-radius-xs, var\(--radius-l\)\) var\(--touch-radius-xs, var\(--radius-l\)\) 0 0/,
		);
	});

	it("desktop keeps its fixed window, and a tablet's floating window ends above the keyboard", () => {
		const base = /\.modal\.jet-modal\s*\{([^}]*)\}/.exec(css.slice(0, css.indexOf(MARK)))?.[1] ?? "";
		expect(base).toMatch(/width:\s*900px/);
		expect(base).toMatch(/height:\s*620px/);
		expect(base).toMatch(/max-width:\s*calc\(100vw - 32px\)/);
		expect(base).toMatch(/max-height:\s*calc\(100vh - 64px\)/);
		const t = rule("body.is-tablet .modal-container .modal.jet-modal") ?? "";
		expect(t).toMatch(/max-height:\s*calc\(100vh - 64px - var\(--keyboard-height, 0px\)\)/);
		// Centred in the room above the keyboard, not on the whole screen.
		expect(t).toMatch(/margin-bottom:\s*var\(--keyboard-height, 0px\)/);
		expect(t).toMatch(
			/max-width:\s*calc\(100vw - 32px - var\(--safe-area-inset-left\) - var\(--safe-area-inset-right\)\)/,
		);
	});

	// Obsidian's phone sizes follow the font size setting: the medium size is the user's own, as in the Quick
	// Switcher (names) and the built-in search (the smaller size for the lines under them).
	it("on a phone the box, the rows and their lines use Obsidian's text sizes, which follow the font size", () => {
		expect(rule("body.is-phone .modal.jet-modal .jet-in .jet-q")).toMatch(/font-size:\s*var\(--font-ui-medium\)/);
		expect(rule("body.is-phone .modal.jet-modal .jet-l1")).toMatch(/font-size:\s*var\(--font-ui-medium\)/);
		expect(rule("body.is-phone .modal.jet-modal .jet-row-search")).toMatch(/font-size:\s*var\(--font-ui-medium\)/);
		expect(rule("body.is-phone .modal.jet-modal .jet-l2")).toMatch(/font-size:\s*var\(--font-ui-smaller\)/);
		expect(rule("body.is-phone .modal.jet-modal .jet-rm")).toMatch(/font-size:\s*var\(--font-ui-smaller\)/);
		expect(rule("body.is-phone .modal.jet-modal .jet-h")).toMatch(/font-size:\s*var\(--font-ui-smaller\)/);
		// No fixed line height left to clip the larger text.
		expect(rule("body.is-phone .modal.jet-modal .jet-l1")).toMatch(
			/line-height:\s*1\.\d+;?$|line-height:\s*1\.\d+;/,
		);
	});

	it("on a phone every row is at least 44 px high", () => {
		expect(rule("body.is-phone .modal.jet-modal .jet-row")).toMatch(/min-height:\s*44px/);
		// The one-line search rows had a fixed 34 px.
		expect(rule("body.is-phone .modal.jet-modal .jet-row-search")).toMatch(/height:\s*auto/);
	});

	// Esc and the footer close Jet on a computer; a phone has neither, so Obsidian's own close button shows, at
	// the end of the search row, with a 44 px touch area.
	it("on a phone Obsidian's close button shows, 44 px, with room kept for it in the search row", () => {
		const x = rule("body.is-phone .modal-container .modal.jet-modal > .modal-close-button") ?? "";
		expect(rule("body.is-phone .modal-container .modal.jet-modal > .modal-header-button")).toBe(x);
		expect(x).toMatch(/display:\s*flex/);
		expect(x).toMatch(/width:\s*44px/);
		expect(x).toMatch(/height:\s*44px/);
		expect(rule("body.is-phone .modal.jet-modal .jet-in")).toMatch(/padding-inline-end:\s*5\dpx/);
	});

	it("the footer of key hints is hidden on a phone only", () => {
		expect(rule("body.is-phone .modal.jet-modal .jet-ft")).toMatch(/display:\s*none/);
		// Desktop and tablets keep it: the base rule does not hide it.
		expect(css.slice(0, css.indexOf(MARK))).not.toMatch(/\.jet-ft\s*\{[^}]*display:\s*none/);
	});

	// A finger needs 44 px. The look stays; a transparent area around each small control reaches 44.
	it("the small controls get a 44 px touch area without changing size", () => {
		const reach = (selector: string, from: number): void => {
			const body = rule(selector) ?? "";
			const inset = /inset:\s*(-?\d+)px/.exec(body);
			expect(body, selector).toMatch(/content:\s*""/);
			expect(body, selector).toMatch(/position:\s*absolute/);
			expect(from + 2 * Math.abs(Number(inset?.[1])), selector).toBeGreaterThanOrEqual(44);
		};
		reach("body.is-mobile .jet-clear::before", 22);
		reach("body.is-mobile .jet-fbtn::before", 28);
		reach("body.is-mobile .jet-wnr-x::before", 22);
		// The two sit side by side: their areas must not overlap (11 + 8 px reach, 6 px gap before).
		expect(rule("body.is-mobile .jet-clear")).toMatch(/margin-right:\s*(1[9-9]|[2-9]\d)px/);
	});

	it("a section header holding the sort control is 44 px high, so the sort control is", () => {
		expect(rule("body.is-mobile .jet-h.has-sort")).toMatch(/height:\s*44px/);
		expect(rule("body.is-mobile .jet-sort")).toMatch(/align-self:\s*stretch/);
	});

	// Obsidian's directory scan warns about both: they are only partly supported by the older apps it targets.
	it("the stylesheet needs neither :has() nor display: contents", () => {
		const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
		expect(code).not.toMatch(/:has\(/);
		expect(code).not.toMatch(/display:\s*contents/);
	});

	it("scope chips keep their 26 px look and reach 44 px, with room above and below in the sliding row", () => {
		expect(rule("body.is-mobile .jet-schip::before")).toMatch(/inset:\s*-10px/);
		expect(rule("body.is-mobile .jet-scrow.is-slide .jet-schips")).toMatch(/padding:\s*10px/);
	});

	// Obsidian's phone style turns every settings row into a dark pill with a 30 px radius; Jet's option rows
	// sit inside a card and read as plain lines, as on a computer.
	it("option rows inside a settings card are flat lines with a small indent", () => {
		expect(rule("body.is-mobile .jet-set-opts")).toMatch(/padding:\s*4px 14px 8px 14px/);
		const row = rule("body.is-mobile .jet-set-opts .setting-item") ?? "";
		expect(row).toMatch(/background:\s*none/);
		expect(row).toMatch(/border-radius:\s*0/);
		expect(row).toMatch(/margin:\s*0/);
		expect(rule("body.is-mobile .jet-set-opts .setting-item:first-child")).toMatch(/border-top:\s*0/);
	});

	// Obsidian pads the settings scroll area 48 px at the top (--size-4-12). Sticking at 0 leaves that strip
	// open, and the settings scrolled under the bar show through it; on desktop the bar sticks past the padding.
	// On a phone the strip is under the modal's header, so the bar keeps sticking below it.
	it("the settings tab bar sticks flush to the top of the settings on desktop, below the header on a phone", () => {
		const base = /\.jet-set-tabs\s*\{([^}]*)\}/.exec(css.slice(0, css.indexOf(MARK)))?.[1] ?? "";
		expect(base).toMatch(/position:\s*sticky/);
		expect(base).toMatch(/top:\s*calc\(-1 \* var\(--size-4-12\)\)/);
		expect(rule("body.is-mobile .jet-set-tabs")).toMatch(/top:\s*0/);
	});
});
