import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { WhatsNewModal, type WhatsNewHost } from "../src/whats-new/dialog";
import type { Release } from "../src/whats-new/notes";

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
				detail: "A pinned note comes first whenever it matches.",
				guide: "pin-a-note-or-rank-a-folder-lower",
			},
			{ kind: "New", name: "Months by name", sentence: "A date filter reads `march` as March.", detail: "" },
			{ kind: "Fixed", name: "An empty box lets go", sentence: "The last search stops.", detail: "" },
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
			{ kind: "New", name: "Files", sentence: "Search the words inside your PDFs.", detail: "", guide: "files" },
			{ kind: "New", name: "Skipped files", sentence: "A list of the files Jet could not read.", detail: "" },
			{ kind: "Changed", name: "Settings → Meaning", sentence: "The tab is called Meaning.", detail: "" },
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
	return { m, h, el, list, pane, rows, names, selected, focused };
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

	it("lists the installed release's changes as New and Fixed, then every earlier release, closed", () => {
		const { list, names } = open();
		expect([...list.querySelectorAll(".jet-wn-lh")].map((h) => h.textContent)).toEqual([
			"New2",
			"Fixed1",
			"Earlier releases",
		]);
		expect(names()).toEqual(["Pins", "Months by name", "An empty box lets go", "0.9.2", "0.9.0"]);
		const g = list.querySelector('[data-key="g1"]');
		expect(g?.getAttribute("aria-expanded")).toBe("false");
		expect(g?.querySelector(".jet-wn-rd")?.textContent).toBe("13 December");
		expect(g?.querySelector(".jet-wn-cnt")?.textContent).toBe("1");
	});

	it("starts with the first change selected and focused, and shows it", () => {
		const { selected, focused, pane } = open();
		expect(selected()).toBe("Pins");
		expect(focused()).toBe("Pins");
		expect(pane.querySelector(".jet-wn-kind")?.textContent).toBe("New in 0.10.0");
		expect(pane.querySelector("h3")?.textContent).toBe("Pins");
		expect(pane.querySelector(".jet-wn-s")?.textContent).toBe("Pin a note first, from the quick actions.");
		expect(pane.querySelector(".jet-wn-d")?.textContent).toBe("A pinned note comes first whenever it matches.");
	});

	it("moves with ↑ ↓ Home and End, and the change on the right follows", () => {
		const { list, selected, pane } = open();
		key(list, "ArrowDown");
		expect(selected()).toBe("Months by name");
		expect(pane.querySelector("h3")?.textContent).toBe("Months by name");
		key(list, "End");
		expect(selected()).toBe("0.9.0");
		key(list, "Home");
		expect(selected()).toBe("Pins");
		key(list, "ArrowUp");
		expect(selected()).toBe("Pins");
	});

	it("writes code in a sentence as code, and has no detail line when the changelog has none", () => {
		const { list, pane } = open();
		key(list, "ArrowDown");
		expect(pane.querySelector(".jet-wn-s code")?.textContent).toBe("march");
		expect(pane.querySelector(".jet-wn-d")).toBeNull();
	});

	it("links a change to its guide section, and a change without one to nothing", () => {
		const { h, list, pane } = open();
		pane.querySelector<HTMLElement>(".jet-wn-guide")?.click();
		expect(h.open).toHaveBeenCalledWith(
			"https://github.com/eknowledger/jet-search/blob/main/docs/guide.md#pin-a-note-or-rank-a-folder-lower",
		);
		key(list, "ArrowDown");
		expect(pane.querySelector(".jet-wn-guide")).toBeNull();
	});

	it("opens an earlier release with → or Enter, closes it with ←, and ← on one of its changes goes back to it", () => {
		const { list, names, selected } = open();
		key(list, "End");
		key(list, "ArrowRight");
		expect(names()).toEqual([
			"Pins",
			"Months by name",
			"An empty box lets go",
			"0.9.2",
			"0.9.0",
			"Files",
			"Skipped files",
			"Settings → Meaning",
		]);
		expect(list.querySelector('[data-key="g2"]')?.getAttribute("aria-expanded")).toBe("true");
		key(list, "ArrowRight");
		expect(selected()).toBe("Files");
		key(list, "ArrowLeft");
		expect(selected()).toBe("0.9.0");
		key(list, "ArrowLeft");
		expect(names()).toHaveLength(5);
		key(list, "Enter");
		expect(names()).toHaveLength(8);
		key(list, "Enter");
		expect(names()).toHaveLength(5);
	});

	it("shows an earlier release's date, its counts and its changes when it is selected", () => {
		const { list, pane } = open();
		key(list, "End");
		expect(pane.querySelector(".jet-wn-kind")?.textContent).toBe("Released 12 December 2026");
		expect(pane.querySelector("h3")?.textContent).toBe("0.9.0");
		expect(pane.querySelector(".jet-wn-d")?.textContent).toBe("2 new, 1 changed.");
		expect([...pane.querySelectorAll(".jet-wn-ls li")].map((l) => l.textContent)).toEqual([
			"Files: Search the words inside your PDFs.",
			"Skipped files: A list of the files Jet could not read.",
			"Settings → Meaning: The tab is called Meaning.",
		]);
	});

	it("says an earlier change's release and date", () => {
		const { list, pane } = open();
		key(list, "End");
		key(list, "ArrowRight");
		key(list, "ArrowDown");
		expect(pane.querySelector(".jet-wn-kind")?.textContent).toBe("New in 0.9.0 · 12 December 2026");
	});

	it("moves into the change with Enter or Space", () => {
		const { list, pane } = open();
		key(list, "Enter");
		expect(document.activeElement).toBe(pane);
		(list.querySelector("[aria-selected=true]") as HTMLElement).focus();
		key(list, " ");
		expect(document.activeElement).toBe(pane);
	});

	it("selects a change you click, and opens or closes a release you click", () => {
		const { list, names, selected } = open();
		(list.querySelector('[data-key="c0:2"]') as HTMLElement).click();
		expect(selected()).toBe("An empty box lets go");
		(list.querySelector('[data-key="g2"]') as HTMLElement).click();
		expect(selected()).toBe("0.9.0");
		expect(names()).toHaveLength(8);
		(list.querySelector('[data-key="g2"]') as HTMLElement).click();
		expect(names()).toHaveLength(5);
	});

	it("leaves a key with Ctrl, ⌘ or Alt to others, and Tab on a wide window to the browser", () => {
		const { list, selected } = open();
		list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", metaKey: true, bubbles: true }));
		list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", ctrlKey: true, bubbles: true }));
		list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
		expect(selected()).toBe("Pins");
		const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
		list.dispatchEvent(tab);
		expect(tab.defaultPrevented).toBe(false);
	});

	it("closes with Esc", () => {
		const { m } = open();
		m.scope.press("Escape");
		expect(m.isOpen).toBe(false);
	});

	it("is a dialog named by its title, and a row's sentence is read once, as its description", () => {
		const { el, rows } = open();
		expect(el.getAttribute("role")).toBe("dialog");
		expect(el.getAttribute("aria-modal")).toBe("true");
		expect(el.querySelector(`#${el.getAttribute("aria-labelledby")}`)?.textContent).toBe(
			"What's new in Jet Search",
		);
		expect(rows()[0]?.querySelector(".jet-wn-rs")?.getAttribute("aria-hidden")).toBe("true");
	});

	it("marks the rows as a tree, and does not read the change aloud on every move", () => {
		const { list, pane, rows } = open();
		expect(list.getAttribute("role")).toBe("tree");
		expect(rows()[0]?.getAttribute("aria-level")).toBe("1");
		expect(rows()[0]?.getAttribute("aria-description")).toBe(
			"New in 0.10.0. Pin a note first, from the quick actions.",
		);
		expect(rows().filter((r) => r.tabIndex === 0)).toHaveLength(1);
		expect(pane.hasAttribute("aria-live")).toBe(false);
	});
});

describe("What's new: the footer", () => {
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
	it("shows one list, and a change opens full width with a way back to the same row", () => {
		const { el, list, focused, pane } = open();
		observed.forEach((f) => f(400));
		expect(el.hasClass("is-narrow")).toBe(true);
		key(list, "ArrowDown");
		key(list, "Enter");
		expect(el.hasClass("is-pane")).toBe(true);
		expect(document.activeElement).toBe(pane);
		el.querySelector<HTMLElement>(".jet-wn-back")?.click();
		expect(el.hasClass("is-pane")).toBe(false);
		expect(focused()).toBe("Months by name");
	});

	it("opens a change with Tab, and with a tap", () => {
		const { el, list } = open();
		observed.forEach((f) => f(400));
		key(list, "Tab");
		expect(el.hasClass("is-pane")).toBe(true);
		el.querySelector<HTMLElement>(".jet-wn-back")?.click();
		(list.querySelector('[data-key="c0:1"]') as HTMLElement).click();
		expect(el.hasClass("is-pane")).toBe(true);
	});

	it("goes back to two panes when the window is wide again", () => {
		const { el, list } = open();
		observed.forEach((f) => f(400));
		key(list, "Enter");
		observed.forEach((f) => f(800));
		expect(el.hasClass("is-narrow")).toBe(false);
		expect(el.hasClass("is-pane")).toBe(false);
	});
});
