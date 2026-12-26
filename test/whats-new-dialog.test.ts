import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, Modal } from "obsidian";
import { WhatsNewModal, type WhatsNewHost } from "../src/whats-new/dialog";
import type { Media, Release } from "../src/whats-new/notes";

const REC: Media = { file: "a.mp4", kind: "rec", w: 1280, h: 800, bytes: 10 };
const SHOT: Media = { file: "a.webp", kind: "shot", w: 1120, h: 700, bytes: 10 };
/** The changelog's detail; the page shows its own text instead. */
const PINNED =
	"A pinned note comes first whenever it matches, above every other result, in every scope, with nothing typed and while you search, until you unpin it from the same quick actions or from the note's own menu.";

// Pages: 0.10.0 Pins, Months by name, More in 0.10.0 · 0.9.2 What changed in 0.9.2 · 0.9.0 Files, Skipped files, Settings → Meaning.
const RELEASES: Release[] = [
	{
		version: "0.10.0",
		date: "2026-12-22",
		anchor: "0100---2026-12-22",
		changes: [
			{
				kind: "New",
				name: "Pins",
				sentence: "Pin a note first, from the quick actions.",
				detail: PINNED,
				lead: "Pin a note so it comes first whenever it matches.",
				points: ["**Pin:** from the quick actions, as `pin`.", "**Unpin:** from the same actions."],
				guide: "pin-a-note-or-rank-a-folder-lower",
			},
			{
				kind: "New",
				name: "Months by name",
				sentence: "A date filter reads `march` as March.",
				detail: "",
				media: [REC],
			},
			{ kind: "New", name: "Dark labels", sentence: "Labels follow the theme.", detail: "" },
			{
				kind: "Fixed",
				name: "An empty box lets go",
				sentence: "The last search stops.",
				detail: "Typing again starts a new one.",
				guide: "search",
			},
		],
	},
	{
		version: "0.9.2",
		date: "2026-12-13",
		anchor: "092---2026-12-13",
		changes: [{ kind: "Fixed", name: "Double Shift", sentence: "A double Shift opens Jet again.", detail: "" }],
	},
	{
		version: "0.9.0",
		date: "2026-12-12",
		anchor: "090---2026-12-12",
		changes: [
			{
				kind: "New",
				name: "Files",
				sentence: "Search the words inside your PDFs.",
				detail: "",
				guide: "files",
				media: [REC],
			},
			{
				kind: "New",
				name: "Skipped files",
				sentence: "A list of the files Jet could not read.",
				detail: "",
				media: [REC],
			},
			{
				kind: "Changed",
				name: "Settings → Meaning",
				sentence: "The tab is called Meaning.",
				detail: "",
				media: [SHOT],
			},
		],
	},
];

const host = (): WhatsNewHost & { open: ReturnType<typeof vi.fn> } => ({ open: vi.fn() });

/** A ResizeObserver that reports the width a test sets. */
let observed: Array<(w: number) => void> = [];
class FakeObserver {
	constructor(private readonly cb: ResizeObserverCallback) {}
	observe(): void {
		observed.push((w) => this.cb([{ contentRect: { width: w } } as ResizeObserverEntry], this as never));
	}
	disconnect(): void {
		observed = [];
	}
}

const key = (el: Element, k: string, shift = false): void => {
	el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true, cancelable: true }));
};

const open = (h = host()) => {
	const m = new WhatsNewModal(new App() as never, h, RELEASES);
	m.open();
	const el = m.modalEl;
	const list = el.querySelector<HTMLElement>(".jet-wn-list") as HTMLElement;
	const pane = el.querySelector<HTMLElement>(".jet-wn-pane") as HTMLElement;
	const rows = (): HTMLElement[] => [...list.querySelectorAll<HTMLElement>("[role=treeitem]")];
	const names = (): string[] => rows().map((r) => r.querySelector(".jet-wn-rn")?.textContent ?? "");
	const selected = (): string => list.querySelector("[aria-selected=true] .jet-wn-rn")?.textContent ?? "(none)";
	const focused = (): string =>
		(document.activeElement as HTMLElement | null)?.querySelector?.(".jet-wn-rn")?.textContent ?? "";
	const btn = el.querySelector<HTMLElement>(".jet-wn-mapbtn") as HTMLElement;
	const side = el.querySelector<HTMLElement>(".jet-wn-side") as HTMLElement;
	const prev = el.querySelector<HTMLButtonElement>(".jet-wn-prev") as HTMLButtonElement;
	const next = el.querySelector<HTMLButtonElement>(".jet-wn-next") as HTMLButtonElement;
	const shown = (): string => pane.querySelector("h3")?.textContent ?? "(none)";
	const where = (): string => el.querySelector(".jet-wn-where")?.textContent ?? "";
	const live = (): string => el.querySelector(".jet-wn-live")?.textContent ?? "";
	const mapOpen = (): boolean => el.hasClass("is-map") && !side.hidden;
	return { m, h, el, list, pane, rows, names, selected, focused, btn, side, prev, next, shown, where, live, mapOpen };
};

beforeEach(() => {
	observed = [];
	vi.stubGlobal("ResizeObserver", FakeObserver);
});

afterEach(() => {
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

describe("What's new: the window", () => {
	it("says the installed version and its date in its header", () => {
		const { el } = open();
		expect(el.querySelector(".jet-wn-title")?.textContent).toBe("What's new in Jet Search");
		expect(el.querySelector(".jet-wn-sub")?.textContent).toBe("0.10.0 · 22 December 2026");
	});

	it("opens on the installed release's first change, the map closed, the change focused and named", () => {
		const { pane, shown, mapOpen, btn, side } = open();
		expect(shown()).toBe("Pins");
		expect(mapOpen()).toBe(false);
		expect(side.hidden).toBe(true);
		expect(document.activeElement).toBe(pane);
		expect(pane.getAttribute("role")).toBe("region");
		expect(pane.getAttribute("aria-label")).toBe("Pins, new in 0.10.0");
		expect(pane.querySelector(".jet-wn-kind .jet-wn-pill")?.textContent).toBe("New");
		expect(pane.querySelector(".jet-wn-kind .jet-wn-pill")?.className).toBe("jet-wn-pill is-new");
		expect(pane.querySelector(".jet-wn-kind")?.textContent).toBe("New 0.10.0 · 22 December 2026");
		// Its own text, not the changelog's: one sentence, then its points, each a bold name and what it does.
		expect(pane.querySelector("h3.jet-wn-h")?.textContent).toBe("Pins");
		expect(pane.querySelector("p.jet-wn-lead")?.textContent).toBe(
			"Pin a note so it comes first whenever it matches.",
		);
		const pts = [...pane.querySelectorAll("ul.jet-wn-pts > li.jet-wn-pt")];
		expect(pts.map((li) => li.querySelector("strong.jet-wn-b")?.textContent)).toEqual(["Pin:", "Unpin:"]);
		expect(pts[0]?.querySelector("code")?.textContent).toBe("pin");
		expect(pane.querySelector(".jet-wn-s, .jet-wn-d")).toBeNull();
		expect(btn.getAttribute("aria-expanded")).toBe("false");
		expect(btn.getAttribute("aria-controls")).toBe(side.id);
	});

	it("keeps the page focused when Obsidian gives the keys to the window's first button as it opens", () => {
		// As Obsidian's own open does: after the window is drawn, its first button takes the keys.
		const real = Modal.prototype.open;
		const spy = vi.spyOn(Modal.prototype, "open").mockImplementation(function (this: Modal) {
			real.call(this);
			this.modalEl.querySelector<HTMLElement>("button")?.focus();
		});
		try {
			const { pane, btn } = open();
			expect(btn.textContent).toContain("All changes");
			expect(document.activeElement).toBe(pane);
		} finally {
			spy.mockRestore();
		}
	});

	it("moves with → and ← across releases, page by page, and says where you are", () => {
		const { pane, shown, where, prev, next } = open();
		expect(where()).toBe("1 of 3 in 0.10.0");
		expect(prev.disabled).toBe(true);
		key(pane, "ArrowLeft");
		expect(shown()).toBe("Pins");
		key(pane, "ArrowRight");
		expect(shown()).toBe("Months by name");
		expect(where()).toBe("2 of 3 in 0.10.0");
		key(pane, "ArrowRight");
		expect(shown()).toBe("More in 0.10.0");
		expect(where()).toBe("3 of 3 in 0.10.0");
		key(pane, "ArrowRight");
		expect(shown()).toBe("What changed in 0.9.2");
		expect(where()).toBe("1 of 1 in 0.9.2");
		key(pane, "ArrowRight");
		key(pane, "ArrowRight");
		key(pane, "ArrowRight");
		expect(shown()).toBe("Settings → Meaning");
		expect(where()).toBe("3 of 3 in 0.9.0");
		expect(next.disabled).toBe(true);
		key(pane, "ArrowRight");
		expect(shown()).toBe("Settings → Meaning");
		key(pane, "ArrowLeft");
		expect(shown()).toBe("Skipped files");
	});

	it("names the page Previous and Next go to, with its release when it is another one", () => {
		const { pane, prev, next } = open();
		expect(next.getAttribute("aria-label")).toBe("Next page: Months by name, in 0.10.0");
		expect(next.querySelector(".jet-wn-nn")?.textContent).toBe("Months by name");
		expect(next.querySelector(".jet-wn-nv")?.textContent).toBe("");
		key(pane, "ArrowRight");
		expect(next.getAttribute("aria-label")).toBe("Next page: More in 0.10.0");
		expect(next.querySelector(".jet-wn-nn")?.textContent).toBe("More in 0.10.0");
		key(pane, "ArrowRight");
		expect(next.getAttribute("aria-label")).toBe("Next page: What changed in 0.9.2");
		expect(next.querySelector(".jet-wn-nv")?.textContent).toBe("0.9.2");
		expect(prev.getAttribute("aria-label")).toBe("Previous page: Months by name, in 0.10.0");
		next.click();
		expect(prev.querySelector(".jet-wn-nv")?.textContent).toBe("0.10.0");
		// The button keeps the keys, so it can be pressed again.
		prev.focus();
		prev.click();
		expect(document.querySelector(".jet-wn-pane h3")?.textContent).toBe("More in 0.10.0");
		expect(document.activeElement).toBe(prev);
	});

	it("keeps the keys in the change when a move redraws what had them", () => {
		const { pane, shown } = open();
		pane.querySelector<HTMLElement>(".jet-wn-gbtn")?.focus();
		key(document.activeElement as HTMLElement, "ArrowRight");
		expect(shown()).toBe("Months by name");
		expect(document.activeElement).toBe(pane);
		key(pane, "ArrowRight");
		expect(shown()).toBe("More in 0.10.0");
	});

	it("moves the keys to Previous when Next goes away at the last change", () => {
		const { pane, prev, next } = open();
		for (let i = 0; i < 5; i++) key(pane, "ArrowRight");
		expect(next.disabled).toBe(false);
		next.focus();
		next.click();
		expect(next.disabled).toBe(true);
		expect(document.activeElement).toBe(prev);
	});

	it("says each move once, in a polite line, and not by the change on every redraw", () => {
		const { pane, live } = open();
		expect(live()).toBe("");
		expect(document.querySelector(".jet-wn-live")?.getAttribute("aria-live")).toBe("polite");
		expect(pane.hasAttribute("aria-live")).toBe(false);
		key(pane, "ArrowRight");
		expect(live()).toBe("Months by name, new in 0.10.0");
		expect(pane.getAttribute("aria-label")).toBe("Months by name, new in 0.10.0");
		key(pane, "ArrowRight");
		expect(live()).toBe("More in 0.10.0");
		expect(pane.getAttribute("aria-label")).toBe("More in 0.10.0");
	});

	it("lists a release's other changes on its last page, as New, Changed and Fixed, each with its sentence and detail", () => {
		const { pane } = open();
		key(pane, "ArrowRight");
		key(pane, "ArrowRight");
		expect(pane.querySelector(".jet-wn-kind")?.textContent).toBe("0.10.0 · 22 December 2026");
		expect(pane.querySelector(".jet-wn-kind .jet-wn-pill")).toBeNull();
		const groups = [...pane.querySelectorAll(".jet-wn-more section")];
		expect(groups.map((g) => g.querySelector("h4")?.textContent)).toEqual(["New", "Fixed"]);
		expect(groups[1]?.querySelector("h4 .jet-wn-pill")?.className).toBe("jet-wn-pill is-fixed");
		const item = groups[1]?.querySelector("li");
		expect(item?.querySelector(".jet-wn-mn")?.textContent).toBe("An empty box lets go");
		expect(item?.querySelector(".jet-wn-ms")?.textContent).toBe("The last search stops.");
		expect(item?.querySelector(".jet-wn-md")?.textContent).toBe("Typing again starts a new one.");
		expect(groups[0]?.querySelector(".jet-wn-md")).toBeNull();
	});

	it("keeps a listed change's link to its guide section, and gives a change without one none", () => {
		const { h, pane } = open();
		key(pane, "ArrowRight");
		key(pane, "ArrowRight");
		const [dark, empty] = [...pane.querySelectorAll(".jet-wn-more li")];
		expect(dark?.querySelector(".jet-wn-guide")).toBeNull();
		const link = empty?.querySelector<HTMLElement>(".jet-wn-guide");
		expect(link?.textContent).toBe("Read more in the guide");
		expect(link?.hasAttribute("title")).toBe(false);
		link?.click();
		expect(h.open).toHaveBeenCalledWith("https://github.com/eknowledger/jet-search/blob/main/docs/guide.md#search");
		expect(pane.querySelectorAll(".jet-wn-guide")).toHaveLength(1);
	});

	it("calls a release's only page What changed in it", () => {
		const { pane, shown } = open();
		for (let i = 0; i < 3; i++) key(pane, "ArrowRight");
		expect(shown()).toBe("What changed in 0.9.2");
		expect(pane.querySelector(".jet-wn-more .jet-wn-mn")?.textContent).toBe("Double Shift");
	});

	it("draws a release's other changes in two columns, and a lone change in one at the page's width for text", () => {
		const { pane } = open();
		key(pane, "ArrowRight");
		key(pane, "ArrowRight");
		// Two changes, under New and under Fixed: the columns share them out.
		expect(pane.querySelector(".jet-wn-more")?.classList.contains("is-one")).toBe(false);
		key(pane, "ArrowRight");
		expect(pane.querySelector(".jet-wn-more")?.classList.contains("is-one")).toBe(true);
	});

	it("shows the changelog's sentence on a page with no text of its own, code as code, and no detail line when it has none", () => {
		const { pane } = open();
		key(pane, "ArrowRight");
		expect(pane.querySelector(".jet-wn-s code")?.textContent).toBe("march");
		expect(pane.querySelector(".jet-wn-d")).toBeNull();
	});

	it("links a change to its guide section with a button at the top, beside its kind, and a change without one to nothing", () => {
		const { h, pane } = open();
		const b = pane.querySelector<HTMLElement>(".jet-wn-top > button.jet-wn-gbtn");
		expect(b?.textContent).toBe("Read it in the guide");
		expect(b?.previousElementSibling?.classList.contains("jet-wn-kind")).toBe(true);
		b?.click();
		expect(h.open).toHaveBeenCalledWith(
			"https://github.com/eknowledger/jet-search/blob/main/docs/guide.md#pin-a-note-or-rank-a-folder-lower",
		);
		key(pane, "ArrowRight");
		expect(pane.querySelector(".jet-wn-gbtn, .jet-wn-guide")).toBeNull();
	});

	it("says an earlier change's release and date, after its kind in a coloured label", () => {
		const { pane } = open();
		for (let i = 0; i < 4; i++) key(pane, "ArrowRight");
		expect(pane.querySelector(".jet-wn-kind")?.textContent).toBe("New 0.9.0 · 12 December 2026");
		expect(pane.getAttribute("aria-label")).toBe("Files, new in 0.9.0");
		key(pane, "ArrowRight");
		key(pane, "ArrowRight");
		expect(pane.querySelector(".jet-wn-pill")?.className).toBe("jet-wn-pill is-changed");
		expect(pane.querySelector(".jet-wn-pill")?.textContent).toBe("Changed");
	});

	it("leaves a key with Ctrl, ⌘ or Alt to others", () => {
		const { pane, shown, mapOpen } = open();
		for (const mod of ["metaKey", "ctrlKey", "altKey"])
			pane.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", [mod]: true, bubbles: true }));
		pane.dispatchEvent(new KeyboardEvent("keydown", { key: "l", metaKey: true, bubbles: true }));
		expect(shown()).toBe("Pins");
		expect(mapOpen()).toBe(false);
	});

	it("closes with Esc", () => {
		const { m } = open();
		m.scope.press("Escape");
		expect(m.isOpen).toBe(false);
	});

	it("is a dialog named by its title", () => {
		const { el } = open();
		expect(el.getAttribute("role")).toBe("dialog");
		expect(el.getAttribute("aria-modal")).toBe("true");
		expect(el.querySelector(`#${el.getAttribute("aria-labelledby")}`)?.textContent).toBe(
			"What's new in Jet Search",
		);
	});
});

describe("What's new: the map of every release", () => {
	it("opens over the change with L or its button, on the change shown, that change's release open", () => {
		const { pane, btn, focused, mapOpen, list } = open();
		for (let i = 0; i < 3; i++) key(pane, "ArrowRight");
		key(pane, "l");
		expect(mapOpen()).toBe(true);
		expect(btn.getAttribute("aria-expanded")).toBe("true");
		expect(focused()).toBe("What changed in 0.9.2 · 1");
		expect(list.querySelector('[data-key="g1"]')?.getAttribute("aria-expanded")).toBe("true");
		key(list, "L");
		expect(mapOpen()).toBe(false);
		// Opened with L from the page, closed: the keys go back to the page, so Space is the recording's again.
		expect(document.activeElement).toBe(pane);
		btn.click();
		expect(mapOpen()).toBe(true);
	});

	it("gives the keys back to where the map was opened from when L or Esc closes it", () => {
		const { m, pane, btn, list, mapOpen } = open();
		key(pane, "l");
		m.scope.press("Escape");
		expect(mapOpen()).toBe(false);
		expect(document.activeElement).toBe(pane);
		btn.focus();
		btn.click();
		key(list, "l");
		expect(document.activeElement).toBe(btn);
	});

	it("lists every release, the one shown open with its pages as New, Changed and Fixed, its other changes last", () => {
		const { btn, list, names } = open();
		btn.click();
		expect([...list.querySelectorAll(".jet-wn-lh")].map((h) => h.textContent)).toEqual(["New"]);
		expect(list.querySelector(".jet-wn-lh")?.getAttribute("role")).toBe("presentation");
		expect(list.querySelector(".jet-wn-lh .jet-wn-pill")?.className).toBe("jet-wn-pill is-new");
		expect(names()).toEqual(["0.10.0", "Pins", "Months by name", "More in 0.10.0 · 2", "0.9.2", "0.9.0"]);
		expect(list.querySelector('[data-key="g0"]')?.getAttribute("aria-expanded")).toBe("true");
		expect(list.querySelector('[data-key="g0"] .jet-wn-cnt')?.textContent).toBe("3");
		const g = list.querySelector('[data-key="g1"]');
		expect(g?.getAttribute("aria-expanded")).toBe("false");
		expect(g?.querySelector(".jet-wn-rd")?.textContent).toBe("13 December");
		expect(g?.querySelector(".jet-wn-cnt")?.textContent).toBe("1");
	});

	it("moves with ↑ ↓ Home and End without changing the change shown until you choose one", () => {
		const { btn, list, selected, shown } = open();
		btn.click();
		key(list, "ArrowDown");
		expect(selected()).toBe("Months by name");
		expect(shown()).toBe("Pins");
		key(list, "End");
		expect(selected()).toBe("0.9.0");
		key(list, "Home");
		expect(selected()).toBe("0.10.0");
		key(list, "ArrowUp");
		expect(selected()).toBe("0.10.0");
		key(list, "ArrowDown");
		expect(selected()).toBe("Pins");
	});

	it("opens an earlier release with → or Enter, closes it with ←, and ← on one of its changes goes back to it", () => {
		const { btn, list, names, selected } = open();
		btn.click();
		key(list, "End");
		key(list, "ArrowRight");
		expect(names()).toEqual([
			"0.10.0",
			"Pins",
			"Months by name",
			"More in 0.10.0 · 2",
			"0.9.2",
			"0.9.0",
			"Files",
			"Skipped files",
			"Settings → Meaning",
		]);
		expect([...list.querySelectorAll(".jet-wn-lh")].map((h) => h.textContent)).toEqual(["New", "New", "Changed"]);
		expect(list.querySelector('[data-key="g2"]')?.getAttribute("aria-expanded")).toBe("true");
		key(list, "ArrowRight");
		expect(selected()).toBe("Files");
		key(list, "ArrowDown");
		key(list, "ArrowDown");
		// ↓ goes over the Changed heading.
		expect(selected()).toBe("Settings → Meaning");
		key(list, "ArrowLeft");
		expect(selected()).toBe("0.9.0");
		key(list, "ArrowLeft");
		expect(names()).toHaveLength(6);
		key(list, "Enter");
		expect(names()).toHaveLength(9);
		key(list, "Enter");
		expect(names()).toHaveLength(6);
		key(list, "Home");
		key(list, "ArrowLeft");
		expect(names()).toEqual(["0.10.0", "0.9.2", "0.9.0"]);
	});

	it("shows the change you choose with Enter, Space or a click, and closes, the change focused", () => {
		const { btn, list, pane, shown, mapOpen, where } = open();
		btn.click();
		key(list, "ArrowDown");
		key(list, "Enter");
		expect(shown()).toBe("Months by name");
		expect(mapOpen()).toBe(false);
		expect(document.activeElement).toBe(pane);
		btn.click();
		key(list, "ArrowDown");
		key(list, " ");
		expect(shown()).toBe("More in 0.10.0");
		btn.click();
		(list.querySelector('[data-key="g2"]') as HTMLElement).click();
		expect(mapOpen()).toBe(true);
		(list.querySelector('[data-key="p2:1"]') as HTMLElement).click();
		expect(shown()).toBe("Skipped files");
		expect(where()).toBe("2 of 3 in 0.9.0");
		expect(mapOpen()).toBe(false);
	});

	it("closes with Esc, the change shown as it was and the button focused; a second Esc closes the window", () => {
		const { m, btn, list, shown, mapOpen } = open();
		// A click gives the button the keys, as in Obsidian.
		btn.focus();
		btn.click();
		key(list, "ArrowDown");
		m.scope.press("Escape");
		expect(mapOpen()).toBe(false);
		expect(shown()).toBe("Pins");
		expect(document.activeElement).toBe(btn);
		expect(m.isOpen).toBe(true);
		m.scope.press("Escape");
		expect(m.isOpen).toBe(false);
	});

	it("leaves the change out of reach while it is open, and reads a choice once, as the change takes the keys", () => {
		const { btn, list, pane, live } = open();
		btn.click();
		expect(pane.hasAttribute("inert")).toBe(true);
		key(list, "ArrowDown");
		key(list, "Enter");
		expect(pane.hasAttribute("inert")).toBe(false);
		expect(document.activeElement).toBe(pane);
		expect(pane.getAttribute("aria-label")).toBe("Months by name, new in 0.10.0");
		expect(live()).toBe("");
	});

	it("keeps ← → to itself while it is open", () => {
		const { btn, list, shown } = open();
		btn.click();
		key(list, "ArrowRight");
		expect(shown()).toBe("Pins");
	});

	it("marks the rows as a tree, a row's sentence read once, as its description", () => {
		const { btn, list, rows } = open();
		btn.click();
		expect(list.getAttribute("role")).toBe("tree");
		expect(rows()[0]?.getAttribute("aria-level")).toBe("1");
		expect(rows()[0]?.getAttribute("aria-description")).toBe("Released 22 December 2026. 3 new, 1 fixed.");
		expect(rows()[1]?.getAttribute("aria-level")).toBe("2");
		expect(rows()[1]?.getAttribute("aria-description")).toBe(
			"New in 0.10.0. Pin a note first, from the quick actions.",
		);
		expect(rows()[1]?.querySelector(".jet-wn-rs")?.getAttribute("aria-hidden")).toBe("true");
		expect(rows()[3]?.getAttribute("aria-description")).toBe("1 new, 1 fixed.");
		expect(rows().filter((r) => r.tabIndex === 0)).toHaveLength(1);
	});
});

describe("What's new: the footer", () => {
	it("turns the option off from Don't tell me after updates, and says where to turn it on", () => {
		const h = { ...host(), stopTelling: vi.fn() };
		const { el } = open(h);
		const b = el.querySelector<HTMLElement>(".jet-wn-tell") as HTMLElement;
		expect(b.textContent).toBe("Don't tell me after updates");
		b.click();
		expect(h.stopTelling).toHaveBeenCalledOnce();
		expect(b.textContent).toBe("Turned off. Turn it on in Settings, Advanced.");
	});

	it("opens the full changelog at the installed release", () => {
		const { h, el } = open();
		el.querySelector<HTMLElement>(".jet-wn-full")?.click();
		expect(h.open).toHaveBeenCalledWith(
			"https://github.com/eknowledger/jet-search/blob/main/CHANGELOG.md#0100---2026-12-22",
		);
	});

	it("hides Obsidian's own title and close button, its × taking their place", () => {
		const m = new WhatsNewModal(new App() as never, host(), RELEASES);
		const own = m.modalEl.createDiv({ cls: "modal-close-button" });
		m.open();
		expect(own.hasClass("jet-wn-off")).toBe(true);
		expect(m.contentEl.hasClass("jet-wn-content")).toBe(true);
		expect(m.modalEl.querySelector(".jet-wn-x")).not.toBeNull();
	});

	it("closes with its ×", () => {
		const { m, el } = open();
		el.querySelector<HTMLElement>(".jet-wn-x")?.click();
		expect(m.isOpen).toBe(false);
	});

	it("closes with Done, lets go of what it drew, and says it closed", () => {
		const h = { ...host(), closed: vi.fn() };
		const { m, el } = open(h);
		el.querySelector<HTMLElement>(".jet-wn-done")?.click();
		expect(m.isOpen).toBe(false);
		expect(m.contentEl.childElementCount).toBe(0);
		expect(observed).toHaveLength(0);
		expect(h.closed).toHaveBeenCalledOnce();
	});
});

describe("What's new: a narrow window", () => {
	it("is marked, and keeps the map and the moves as they are on a wide one", () => {
		const { el, pane, btn, list, shown, mapOpen } = open();
		observed.forEach((f) => f(400));
		expect(el.hasClass("is-narrow")).toBe(true);
		key(pane, "ArrowRight");
		expect(shown()).toBe("Months by name");
		btn.click();
		expect(mapOpen()).toBe(true);
		key(list, "ArrowDown");
		key(list, "Enter");
		expect(shown()).toBe("More in 0.10.0");
		observed.forEach((f) => f(800));
		expect(el.hasClass("is-narrow")).toBe(false);
	});

	it("is marked tight under 760 px, where Previous and Next have no room for their names, and narrow is tight too", () => {
		const { el } = open();
		observed.forEach((f) => f(700));
		expect([el.hasClass("is-tight"), el.hasClass("is-narrow")]).toEqual([true, false]);
		observed.forEach((f) => f(400));
		expect([el.hasClass("is-tight"), el.hasClass("is-narrow")]).toEqual([true, true]);
		observed.forEach((f) => f(800));
		expect([el.hasClass("is-tight"), el.hasClass("is-narrow")]).toEqual([false, false]);
	});
});

describe("the window's footer and hover", () => {
	it("is in three parts, Previous, where you are and Next in the middle", () => {
		const { el } = open();
		const foot = el.querySelector(".jet-wn-foot") as HTMLElement;
		expect([...foot.children].map((c) => c.className.split(" ")[0])).toEqual([
			"jet-wn-fl",
			"jet-wn-nav",
			"jet-wn-fr",
		]);
		expect(foot.querySelector(".jet-wn-fl .jet-wn-tell")).toBeNull();
		expect(foot.querySelector(".jet-wn-fr .jet-wn-full")).not.toBeNull();
		expect(foot.querySelector(".jet-wn-fr .jet-wn-done")).not.toBeNull();
	});

	it("keeps the left part when it offers to stop telling, so the middle stays the middle", () => {
		const { el } = open({ open: vi.fn(), stopTelling: vi.fn() });
		expect(el.querySelector(".jet-wn-foot > .jet-wn-fl > .jet-wn-tell")).not.toBeNull();
	});

	it("gives nothing a hover title, on any change or in the map", () => {
		const { el, btn } = open();
		for (let i = 0; i < 5; i++) {
			expect(el.querySelectorAll("[title]").length).toBe(0);
			key(el, "ArrowRight");
		}
		btn.click();
		expect(el.querySelectorAll("[title]").length).toBe(0);
	});
});
