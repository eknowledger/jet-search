import { afterEach, describe, expect, it } from "vitest";
import { App } from "obsidian";
import type { View } from "../src/explain/view";
import { findFilters } from "../src/filters/filter";
import { type Entry, JetModal, type ModalHost } from "../src/modal/jet-modal";
import { edit } from "./box";

const item = (path: string): Entry => ({
	type: "item",
	path,
	title: path,
	titleRanges: [],
	folder: "",
	excerpt: "",
	excerptRanges: [],
});

/** A host whose list is two recent notes with nothing typed, and three results for any text. */
const fakeHost = (
	row: { version: string; line: string } | null = {
		version: "Jet 0.10",
		line: "Pins, a wrong first letter, and 5 more",
	},
) => {
	const opened: string[] = [];
	const offer: string[] = [];
	let paints: Array<(e: Entry[]) => void> = [];
	const host: ModalHost = {
		placeholder: "Search notes…",
		list: (text, paint) => {
			paints.push(paint);
			paint(
				text
					? [
							{ type: "header", label: "Titles", count: 3 },
							item("Kitchen.md"),
							item("Knife.md"),
							item("List.md"),
						]
					: [{ type: "header", label: "Past week" }, item("Shopping.md"), item("Budget.md")],
			);
		},
		open: (p) => opened.push(p),
		hints: () => [
			["↵", "Open"],
			["↑↓", "Choose"],
			["Esc", "Close"],
		],
		closed: () => {},
		previewOn: () => false,
		setPreviewOn: () => {},
		copyLink: () => {},
		insertLink: () => {},
		whatsNewRow: () => row,
		whatsNew: (what) => offer.push(what),
	};
	const later = (e: Entry[]): void => {
		const p = paints.at(-1);
		paints = [];
		p?.(e);
	};
	return { host, opened, offer, later };
};
const press = (m: JetModal, key: string, mods: string[] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const type = (m: JetModal, text: string): void => edit(m, text);
const footer = (): string => $(".jet-ft")?.textContent ?? "";

describe("What's new: the row at the top of Jet's list", () => {
	afterEach(() => document.body.replaceChildren());

	it("shows the new version and its first changes above the list, with nothing typed and while searching", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		const row = $(".jet-wnr");
		expect(row?.textContent).toBe("Jet 0.10 · Pins, a wrong first letter, and 5 more");
		expect(row?.querySelector("b")?.textContent).toBe("Jet 0.10");
		// Above the list's scroll area, not one of its rows.
		expect(m.modalEl.querySelector(".jet-list")?.contains(row ?? null)).toBe(false);
		type(m, "kitchen");
		expect($(".jet-wnr")).not.toBeNull();
		m.close();
	});

	it("puts the list in a column under the row while the row is offered", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		const col = $(".jet-lcol");
		expect(col?.parentElement?.hasClass("jet-body")).toBe(true);
		expect(col?.querySelector(".jet-wnr")).not.toBeNull();
		expect($(".jet-list")?.parentElement).toBe(col);
		m.close();
	});

	it("says what Esc does while the row is chosen: close the window, or clear what is typed", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		press(m, "ArrowUp");
		expect(footer()).toContain("EscClose");
		press(m, "ArrowDown");
		type(m, "kitchen");
		press(m, "ArrowUp");
		expect(footer()).toContain("EscClear");
		m.close();
	});

	it("says Esc closes help while help is open, and keeps help's own entry in the footer", () => {
		const { host } = fakeHost();
		// With the preview on, help sits beside the list, and the row stays in view.
		const m = new JetModal(new App() as never, {
			...host,
			previewOn: () => true,
			help: { property: () => "status", known: () => false, scopes: () => [], tip: () => true, tab: "words" },
		});
		m.open();
		const plain = footer();
		m.tapped("Control");
		// Typing gives the keys back to the box, help still open; ↑ then reaches the row.
		type(m, "kitchen");
		press(m, "ArrowUp");
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(true);
		expect(footer()).toContain("EscClose help");
		// Help's own entry, as help writes it while it is open.
		expect(footer()).toContain("⌃Close help");
		expect(plain).toContain("Help");
		m.close();
	});

	it("is not reached while help takes the list's place, the row hidden with it", () => {
		const { host, offer } = fakeHost();
		const m = new JetModal(new App() as never, {
			...host,
			help: { property: () => "status", known: () => false, scopes: () => [], tip: () => true, tab: "words" },
		});
		m.open();
		m.tapped("Control");
		type(m, "kitchen");
		press(m, "ArrowUp");
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(false);
		press(m, "Enter");
		expect(offer).not.toContain("open");
		m.close();
	});

	it("is not reached while Explain is open, and opening Explain lets a chosen row go", async () => {
		const view = (head: string): View => ({ tone: "ok", head, detail: null, tables: [], notes: [], setup: [] });
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, {
			...host,
			explain: {
				run: () => Promise.resolve({ search: view("3 notes hold the word."), note: null, lines: () => [] }),
				find: () => [],
				keep: () => {},
			},
		});
		m.open();
		type(m, "kitchen");
		press(m, "ArrowUp");
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(true);
		press(m, "e", ["Mod", "Shift"]);
		await new Promise((r) => setTimeout(r, 20));
		expect(m.modalEl.hasClass("is-explaining")).toBe(true);
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(false);
		expect(document.querySelectorAll(".jet-row")[0]?.hasClass("is-selected")).toBe(true);
		press(m, "ArrowUp");
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(false);
		m.close();
	});

	it("lets go when a filter chip is chosen with ⌫, so Esc and the footer are the chip's", () => {
		const known = (k: string) => k.toLowerCase() === "status";
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, {
			...host,
			filters: {
				find: (t) => findFilters(t, known),
				values: () => [],
				tags: () => [],
				keys: () => [["status", 9]],
				scopes: () => [],
				complete: () => null,
				fix: () => null,
				preview: () => [],
			},
		});
		m.open();
		type(m, "status:draft ");
		// The filter stays in the box as its text, drawn as a chip.
		expect(m.box.text).toBe("status:draft ");
		press(m, "ArrowUp");
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(true);
		press(m, "Backspace");
		expect(m.box.chosen).toBeTruthy();
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(false);
		expect(footer()).not.toContain("What's new");
		m.close();
	});

	it("is not there when the host has no offer, and the window is built as it always was", () => {
		const { host } = fakeHost(null);
		const m = new JetModal(new App() as never, host);
		m.open();
		expect($(".jet-wnr")).toBeNull();
		// No column around the list: a box there makes the list's layout dearer each time the window opens.
		expect($(".jet-lcol")).toBeNull();
		expect($(".jet-list")?.parentElement?.hasClass("jet-body")).toBe(true);
		expect(m.box.view.contentDOM.getAttribute("aria-controls")).toBe("jet-list");
		m.close();
	});

	it("leaves the selection on the first result, so Enter opens it as always", () => {
		const { host, opened, offer } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(false);
		expect($(".jet-row.is-selected")).not.toBeNull();
		press(m, "Enter");
		expect(opened).toEqual(["Shopping.md"]);
		expect(offer).toEqual([]);
	});

	it("is reached with ↑ from the first result, says ↵ What's new, and Enter opens What's new and closes Jet", () => {
		const { host, opened, offer } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		press(m, "ArrowUp");
		const row = $(".jet-wnr");
		expect(row?.hasClass("is-selected")).toBe(true);
		expect($(".jet-row.is-selected")).toBeNull();
		expect(m.box.view.contentDOM.getAttribute("aria-activedescendant")).toBe(row?.id);
		expect(footer()).toContain("What's new");
		// Jet is gone before What's new opens, so nothing of Jet's closing moves the keys out of What's new.
		let jetThere: boolean | null = null;
		const open = host.whatsNew;
		host.whatsNew = (what) => {
			jetThere = m.modalEl.isConnected;
			open?.(what);
		};
		press(m, "Enter");
		expect(offer).toEqual(["open"]);
		expect(jetThere).toBe(false);
		expect(opened).toEqual([]);
		expect(m.modalEl.isConnected).toBe(false);
	});

	it("lets go when a result is clicked or pointed at, so that result opens, not What's new", () => {
		const a = fakeHost();
		const m = new JetModal(new App() as never, a.host);
		m.open();
		type(m, "kitchen");
		press(m, "ArrowUp");
		(document.querySelectorAll(".jet-row")[2] as HTMLElement).click();
		expect(a.opened).toEqual(["List.md"]);
		expect(a.offer).toEqual([]);
		m.close();
		const b = fakeHost();
		const m2 = new JetModal(new App() as never, b.host);
		m2.open();
		type(m2, "kitchen");
		press(m2, "ArrowUp");
		const row = document.querySelectorAll(".jet-row")[1] as HTMLElement;
		row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 5, clientY: 5 }));
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(false);
		expect(footer()).not.toContain("What's new");
		press(m2, "Enter");
		expect(b.opened).toEqual(["Knife.md"]);
		expect(b.offer).toEqual([]);
	});

	it("goes back to the first result with ↓, and to the last with ↑", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "kitchen");
		press(m, "ArrowUp");
		press(m, "ArrowDown");
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(false);
		expect(document.querySelectorAll(".jet-row")[0]?.hasClass("is-selected")).toBe(true);
		press(m, "ArrowUp");
		press(m, "ArrowUp");
		expect(document.querySelectorAll(".jet-row")[2]?.hasClass("is-selected")).toBe(true);
		expect(footer()).not.toContain("What's new");
		m.close();
	});

	it("stays selected when the same search paints again, and lets go when the search changes", () => {
		const { host, later } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "kitchen");
		press(m, "ArrowUp");
		later([
			{ type: "header", label: "Titles", count: 4 },
			item("Kitchen.md"),
			item("Knife.md"),
			item("List.md"),
			item("Lamp.md"),
		]);
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(true);
		expect($(".jet-row.is-selected")).toBeNull();
		type(m, "kitchen r");
		expect($(".jet-wnr")?.hasClass("is-selected")).toBe(false);
		expect(document.querySelectorAll(".jet-row")[0]?.hasClass("is-selected")).toBe(true);
		m.close();
	});

	it("opens What's new when clicked, and × hides it without opening anything", () => {
		const a = fakeHost();
		const m = new JetModal(new App() as never, a.host);
		m.open();
		$(".jet-wnr .jet-wnr-x")?.click();
		expect(a.offer).toEqual(["hide"]);
		expect($(".jet-wnr")).toBeNull();
		expect(document.querySelectorAll(".jet-row")[0]?.hasClass("is-selected")).toBe(true);
		m.close();
		const b = fakeHost();
		const m2 = new JetModal(new App() as never, b.host);
		m2.open();
		$(".jet-wnr")?.click();
		expect(b.offer).toEqual(["open"]);
		expect(m2.modalEl.isConnected).toBe(false);
	});

	it("hides with × while selected, and the selection goes back to the first result", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		press(m, "ArrowUp");
		$(".jet-wnr .jet-wnr-x")?.click();
		expect(document.querySelectorAll(".jet-row")[0]?.hasClass("is-selected")).toBe(true);
		expect(m.box.view.contentDOM.getAttribute("aria-activedescendant")).not.toBe("jet-wn-offer");
		m.close();
	});

	it("is an option of its own list for screen readers, named with its words, × named as what it does", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		const row = $(".jet-wnr");
		expect(row?.getAttribute("role")).toBe("option");
		expect(row?.parentElement?.getAttribute("role")).toBe("listbox");
		expect(row?.getAttribute("aria-label")).toBe("What's new in Jet 0.10: Pins, a wrong first letter, and 5 more");
		expect($(".jet-wnr-x")?.getAttribute("aria-label")).toBe("Hide until the next update");
		expect(m.box.view.contentDOM.getAttribute("aria-controls")).toBe("jet-list jet-wn-offers");
		m.close();
	});

	it("draws its two icons in its own styles, with no SVG to match against every svg and path rule", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		expect($(".jet-wnr svg")).toBeNull();
		expect($(".jet-wnr-ic")?.getAttribute("aria-hidden")).toBe("true");
		expect($(".jet-wnr-x")?.childElementCount).toBe(0);
		m.close();
	});

	it("does not touch the list's rows: no row is added, and the first result is still row 0", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "kitchen");
		const rows = [...document.querySelectorAll<HTMLElement>(".jet-list > *")].filter((r) => r.isConnected);
		expect(rows.some((r) => r.hasClass("jet-wnr"))).toBe(false);
		expect(document.querySelectorAll(".jet-row")[0]?.dataset.index).toBe("1");
		m.close();
	});
});
