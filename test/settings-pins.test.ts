import { afterEach, describe, expect, it } from "vitest";
import { App, Menu, TFile } from "obsidian";
import JetSearchPlugin from "../src/main";
import { buttonNamed, goTo, rowNamed, tabOf } from "./settings-ui";

afterEach(() => document.body.replaceChildren());

const loaded = async () => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	for (const p of ["Areas/Home/Things to fix.md", "Archive/Old.md"]) files.set(p, new TFile(p));
	const plugin = new JetSearchPlugin(app as never, { id: "jet-search", name: "Jet", version: "0.0.1" } as never);
	await plugin.onload();
	return { plugin, tab: tabOf(plugin) };
};
const card = (el: HTMLElement, name: string): HTMLElement => {
	const c = [...el.querySelectorAll<HTMLElement>(".jet-set-card")].find(
		(x) => x.querySelector(".jet-set-name")?.textContent === name,
	);
	if (!c) throw new Error(`no card ${name}`);
	return c;
};

describe("Settings › Results: Pinned and ranked lower", () => {
	it("has the buttons, and lists what is pinned and lowered, each with ×, and where they apply", async () => {
		const { plugin, tab } = await loaded();
		let c = card(goTo(tab, "results"), "Pinned and ranked lower");
		expect(buttonNamed(c, "Pin a note")).not.toBeNull();
		expect(buttonNamed(c, "Rank a folder lower")).not.toBeNull();
		expect(c.querySelector(".jet-pin-row")).toBeNull();
		// Where they apply can be chosen before anything is pinned.
		expect(rowNamed(c, "Pins and lower ranks apply")).not.toBeNull();
		plugin.pins.pin("Areas/Home/Things to fix.md", true);
		plugin.pins.lowerFolder("Archive", true);
		c = card(goTo(tab, "results"), "Pinned and ranked lower");
		const rows = [...c.querySelectorAll(".jet-pin-row")].map((r) => [
			r.querySelector(".setting-item-name")?.textContent,
			r.querySelector(".jet-pin-pill")?.textContent,
		]);
		expect(rows).toEqual([
			["Areas/Home/Things to fix", "Pinned"],
			["Archive", "Lower"],
		]);
		const apply = rowNamed(c, "Pins and lower ranks apply")?.querySelector<HTMLSelectElement>("select");
		expect(apply?.value).toBe("every");
		if (!apply) throw new Error("no select");
		apply.value = "best";
		apply.dispatchEvent(new Event("change"));
		expect(plugin.data.settings.ranksApply).toBe("best");
		// × takes one away.
		c.querySelector<HTMLElement>(".jet-pin-row .clickable-icon")?.click();
		expect(plugin.data.settings.ranks.pinned).toEqual([]);
		expect(plugin.data.settings.ranks.folders).toEqual(["Archive"]);
	});
});

describe("Settings › Results: Quick actions", () => {
	const slots = (c: HTMLElement) => [...c.querySelectorAll(".jet-qa-pick .jet-qa-t")].map((t) => t.textContent);

	it("shows the preview on top, then four slots with a handle, Open in background and Pin first", async () => {
		const { tab } = await loaded();
		const c = card(goTo(tab, "results"), "Quick actions");
		const o = c.querySelector(".jet-qa") as HTMLElement;
		expect([...o.children].map((e) => e.className)).toEqual([
			"jet-qa-cap",
			"jet-qa-prev",
			"jet-qa-slots",
			"jet-qa-note",
			"jet-qa-live",
		]);
		expect(o.querySelector(".jet-qa-cap")?.textContent).toBe("Preview");
		// The row under the pointer, with the bar these slots give; a quieter row under it shows its date.
		const row = o.querySelector(".jet-qa-prev .jet-qa-row") as HTMLElement;
		expect(row.querySelector(".jet-qa-title")?.textContent).toBe("Moving to Lisbon");
		expect(row.querySelector(".jet-qa-crumb")?.textContent).toBe("Archive / Moving to Lisbon");
		expect([...c.querySelectorAll(".jet-qa-bar .jet-qa-bi")].map((i) => i.getAttribute("data-icon"))).toEqual([
			"square-arrow-down-right",
			"pin",
			"more-horizontal",
		]);
		expect(o.querySelector(".jet-qa-prev .jet-qa-row2 .jet-qa-date")?.textContent).toBe("Oct 12");
		expect(slots(c)).toEqual(["Open in background", "Pin / Unpin", "None", "None"]);
		const grips = [...c.querySelectorAll<HTMLElement>(".jet-qa-slot .jet-qa-grip")];
		expect(grips.map((g) => [g.tabIndex, g.getAttribute("data-icon")])).toEqual(
			Array.from({ length: 4 }, () => [0, "grip-vertical"]),
		);
		expect(grips.map((g) => [g.getAttribute("role"), g.getAttribute("aria-haspopup")])).toEqual(
			Array.from({ length: 4 }, () => ["button", "menu"]),
		);
		expect(grips[0]?.getAttribute("aria-label")).toBe(
			"Move Open in background, slot 1. ↑ and ↓ move it; Enter opens the moves.",
		);
		expect(grips[2]?.getAttribute("aria-label")).toBe(
			"Move the empty slot 3. ↑ and ↓ move it; Enter opens the moves.",
		);
		expect([...c.querySelectorAll(".jet-qa-slot .jet-qa-n")].map((n) => n.textContent)).toEqual([
			"1",
			"2",
			"3",
			"4",
		]);
		expect(c.querySelector(".jet-qa-note")?.textContent).toBe("With four slots filled, ⋯ opens the ⌘K actions.");
		expect(c.querySelector(".jet-qa-live")?.getAttribute("aria-live")).toBe("polite");
	});

	it("moves a slot with ↑ and ↓ on its handle, the focus staying on it, and says where", async () => {
		const { plugin, tab } = await loaded();
		const el = goTo(tab, "results");
		document.body.append(el);
		const c = card(el, "Quick actions");
		const grip = (i: number) => c.querySelectorAll<HTMLElement>(".jet-qa-grip")[i] as HTMLElement;
		const key = (g: HTMLElement, k: string) =>
			g.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
		grip(0).focus();
		key(grip(0), "ArrowUp");
		expect(slots(c)).toEqual(["Open in background", "Pin / Unpin", "None", "None"]);
		key(grip(0), "ArrowDown");
		expect(slots(c)).toEqual(["Pin / Unpin", "Open in background", "None", "None"]);
		expect(document.activeElement).toBe(grip(1));
		expect(c.querySelector(".jet-qa-live")?.textContent).toBe("Open in background moved to slot 2");
		key(grip(1), "ArrowDown");
		key(grip(2), "ArrowDown");
		expect(slots(c)).toEqual(["Pin / Unpin", "None", "None", "Open in background"]);
		expect(document.activeElement).toBe(grip(3));
		expect(plugin.data.settings.quick).toEqual(["pin", "none", null, "background"]);
		// The preview follows: the bar's icons in slot order.
		expect([...c.querySelectorAll(".jet-qa-bar .jet-qa-bi")].map((i) => i.getAttribute("data-icon"))).toEqual([
			"pin",
			"square-arrow-down-right",
			"more-horizontal",
		]);
	});

	it("opens the moves from a slot's handle with Enter, Space or a press, and moves the slot from there", async () => {
		const { plugin, tab } = await loaded();
		const el = goTo(tab, "results");
		document.body.append(el);
		const c = card(el, "Quick actions");
		const grip = (i: number) => c.querySelectorAll<HTMLElement>(".jet-qa-grip")[i] as HTMLElement;
		const key = (g: HTMLElement, k: string) =>
			g.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
		const labels = () => (Menu.last as Menu).items.map((i) => i.label);
		Menu.last = null;
		grip(0).focus();
		key(grip(0), "Enter");
		// Only the moves that go somewhere.
		expect(labels()).toEqual(["Move down", "Move to the bottom"]);
		expect(grip(0).getAttribute("aria-expanded")).toBe("true");
		(Menu.last as Menu).hide();
		expect(grip(0).getAttribute("aria-expanded")).toBe("false");
		Menu.last = null;
		key(grip(1), " ");
		expect(labels()).toEqual(["Move up", "Move down", "Move to the bottom"]);
		Menu.last = null;
		// A screen reader presses a button with a click.
		grip(3).click();
		expect(labels()).toEqual(["Move up", "Move to the top"]);
		(Menu.last as Menu).items.find((i) => i.label === "Move to the top")?.click?.();
		expect(slots(c)).toEqual(["None", "Open in background", "Pin / Unpin", "None"]);
		expect(plugin.data.settings.quick).toEqual(["none", "background", "pin", null]);
		expect(document.activeElement).toBe(grip(0));
		expect(c.querySelector(".jet-qa-live")?.textContent).toBe("An empty slot moved to slot 1");
		grip(0).click();
		(Menu.last as Menu).items.find((i) => i.label === "Move to the bottom")?.click?.();
		expect(slots(c)).toEqual(["Open in background", "Pin / Unpin", "None", "None"]);
		expect(document.activeElement).toBe(grip(3));
	});

	it("opens no menu when a press on a handle was a drag", async () => {
		const { tab } = await loaded();
		const el = goTo(tab, "results");
		document.body.append(el);
		const c = card(el, "Quick actions");
		const rows = [...c.querySelectorAll<HTMLElement>(".jet-qa-slot")];
		const rect = (top: number, h: number) => ({ top, bottom: top + h, height: h, left: 0, right: 400 }) as DOMRect;
		(c.querySelector(".jet-qa-slots") as HTMLElement).getBoundingClientRect = () => rect(100, 160);
		rows.forEach((r, i) => (r.getBoundingClientRect = () => rect(100 + i * 40, 40)));
		const grip = rows[1]?.querySelector(".jet-qa-grip") as HTMLElement;
		const ev = (type: string, y: number) =>
			new MouseEvent(type, { clientX: 10, clientY: y, button: 0, bubbles: true }) as PointerEvent;
		Menu.last = null;
		// Dragged a little and let go in its own place: nothing moves, and the click after it opens nothing.
		grip.dispatchEvent(ev("pointerdown", 160));
		grip.dispatchEvent(ev("pointermove", 166));
		grip.dispatchEvent(ev("pointerup", 166));
		grip.dispatchEvent(ev("click", 166));
		expect(Menu.last).toBeNull();
		// A press that stays put is a click: the moves open.
		grip.dispatchEvent(ev("pointerdown", 160));
		grip.dispatchEvent(ev("pointerup", 160));
		grip.dispatchEvent(ev("click", 160));
		expect((Menu.last as Menu | null)?.items.map((i) => i.label)).toEqual([
			"Move up",
			"Move down",
			"Move to the bottom",
		]);
	});

	it("moves a slot by dragging its handle, with a line where it will land", async () => {
		const { plugin, tab } = await loaded();
		const el = goTo(tab, "results");
		document.body.append(el);
		const c = card(el, "Quick actions");
		const list = c.querySelector(".jet-qa-slots") as HTMLElement;
		const rows = [...c.querySelectorAll<HTMLElement>(".jet-qa-slot")];
		const rect = (top: number, h: number) => ({ top, bottom: top + h, height: h, left: 0, right: 400 }) as DOMRect;
		list.getBoundingClientRect = () => rect(100, 160);
		rows.forEach((r, i) => (r.getBoundingClientRect = () => rect(100 + i * 40, 40)));
		const grip = rows[0]?.querySelector(".jet-qa-grip") as HTMLElement;
		const ev = (type: string, y: number) =>
			new MouseEvent(type, { clientX: 10, clientY: y, button: 0, bubbles: true }) as PointerEvent;
		grip.dispatchEvent(ev("pointerdown", 120));
		expect(rows[0]?.hasClass("is-dragging")).toBe(true);
		// Past the middle of slot 3: it will land after it.
		grip.dispatchEvent(ev("pointermove", 205));
		const line = c.querySelector<HTMLElement>(".jet-qa-drop");
		expect(line?.hasClass("is-hidden")).toBe(false);
		expect(line?.style.top).toBe("120px");
		grip.dispatchEvent(ev("pointerup", 205));
		expect(slots(c)).toEqual(["Pin / Unpin", "None", "Open in background", "None"]);
		expect(plugin.data.settings.quick).toEqual(["pin", "none", "background", null]);
		expect(c.querySelector(".jet-qa-live")?.textContent).toBe("Open in background moved to slot 3");
		expect(c.querySelector(".jet-qa-slot.is-dragging")).toBeNull();
		// Let go where it started: nothing changes.
		const g2 = c.querySelectorAll<HTMLElement>(".jet-qa-grip")[1] as HTMLElement;
		[...c.querySelectorAll<HTMLElement>(".jet-qa-slot")].forEach(
			(r, i) => (r.getBoundingClientRect = () => rect(100 + i * 40, 40)),
		);
		g2.dispatchEvent(ev("pointerdown", 160));
		g2.dispatchEvent(ev("pointermove", 165));
		g2.dispatchEvent(ev("pointerup", 165));
		expect(slots(c)).toEqual(["Pin / Unpin", "None", "Open in background", "None"]);
	});

	it("ends a drag the window lets go of, as a cancel: nothing moves and the row is not left dimmed", async () => {
		const { tab } = await loaded();
		const el = goTo(tab, "results");
		document.body.append(el);
		const c = card(el, "Quick actions");
		const rows = [...c.querySelectorAll<HTMLElement>(".jet-qa-slot")];
		const rect = (top: number, h: number) => ({ top, bottom: top + h, height: h, left: 0, right: 400 }) as DOMRect;
		(c.querySelector(".jet-qa-slots") as HTMLElement).getBoundingClientRect = () => rect(100, 160);
		rows.forEach((r, i) => (r.getBoundingClientRect = () => rect(100 + i * 40, 40)));
		const grip = rows[0]?.querySelector(".jet-qa-grip") as HTMLElement;
		const ev = (type: string, y: number) =>
			new MouseEvent(type, { clientX: 10, clientY: y, button: 0, bubbles: true }) as PointerEvent;
		for (const end of ["pointercancel", "lostpointercapture"]) {
			grip.dispatchEvent(ev("pointerdown", 120));
			grip.dispatchEvent(ev("pointermove", 205));
			grip.dispatchEvent(ev(end, 205));
			expect(rows[0]?.hasClass("is-dragging")).toBe(false);
			expect(c.querySelector(".jet-qa-drop")?.hasClass("is-hidden")).toBe(true);
			// A move after it changes nothing; a release does not drop it either.
			grip.dispatchEvent(ev("pointermove", 245));
			grip.dispatchEvent(ev("pointerup", 245));
			expect(slots(c)).toEqual(["Open in background", "Pin / Unpin", "None", "None"]);
		}
	});

	it("gives the focus back to a slot's button after a pick from its menu", async () => {
		const { tab } = await loaded();
		const el = goTo(tab, "results");
		document.body.append(el);
		let c = card(el, "Quick actions");
		c.querySelectorAll<HTMLElement>(".jet-qa-pick")[2]?.click();
		(Menu.last as Menu).items.find((i) => i.label === "Copy wikilink")?.click?.();
		c = card(tab.containerEl, "Quick actions");
		expect(document.activeElement).toBe(c.querySelectorAll(".jet-qa-pick")[2]);
	});

	it("lights a slot's icon in the preview while the pointer is over the slot", async () => {
		const { tab } = await loaded();
		const c = card(goTo(tab, "results"), "Quick actions");
		const lit = () => [...c.querySelectorAll(".jet-qa-bi.is-lit")].map((i) => i.getAttribute("data-icon"));
		const row = c.querySelectorAll<HTMLElement>(".jet-qa-slot")[1] as HTMLElement;
		row.dispatchEvent(new MouseEvent("mouseenter"));
		expect(lit()).toEqual(["pin"]);
		row.dispatchEvent(new MouseEvent("mouseleave"));
		expect(lit()).toEqual([]);
		// An empty slot has no icon to light.
		c.querySelectorAll<HTMLElement>(".jet-qa-slot")[3]?.dispatchEvent(new MouseEvent("mouseenter"));
		expect(lit()).toEqual([]);
	});

	it("draws a slot's menu itself, in the settings' window, notes only a hint apart from the name", async () => {
		const { tab } = await loaded();
		const c = card(goTo(tab, "results"), "Quick actions");
		const b = c.querySelectorAll<HTMLElement>(".jet-qa-pick")[2] as HTMLElement;
		b.click();
		const menu = Menu.last as Menu;
		expect(menu.native).toBe(false);
		expect(menu.doc).toBe(b.ownerDocument);
		expect(menu.items.find((i) => i.label === "Bookmark")?.hint).toBe("notes only");
	});

	it("lists by group only the actions in no other slot, marks those for notes only, and puts one in on a pick", async () => {
		const { plugin, tab } = await loaded();
		let c = card(goTo(tab, "results"), "Quick actions");
		c.querySelectorAll<HTMLElement>(".jet-qa-pick")[1]?.click();
		let items = (Menu.last as Menu).items;
		expect(items.slice(0, 5).map((i) => [i.label, i.isLabel, i.checked])).toEqual([
			["None", false, false],
			["Open", true, null],
			["Open in new tab", false, false],
			["Open to the right", false, false],
			["Open in a new window", false, false],
		]);
		// Its own action is listed and checked; slot 1's is not offered, nor any swap.
		expect(items.find((i) => i.label === "Pin / Unpin")?.checked).toBe(true);
		expect(items.some((i) => i.label === "Open in background")).toBe(false);
		expect(items.some((i) => /swap/iu.test(i.title))).toBe(false);
		expect(items.find((i) => i.label === "Bookmark")?.hint).toBe("notes only");
		expect(items.filter((i) => i.hint).every((i) => i.hint === "notes only")).toBe(true);
		(Menu.last as Menu).items.find((i) => i.label === "Copy wikilink")?.click?.();
		c = card(goTo(tab, "results"), "Quick actions");
		expect(slots(c)).toEqual(["Open in background", "Copy wikilink", "None", "None"]);
		expect(plugin.data.settings.quick).toEqual([null, "copy-link", null, null]);
		plugin.data.settings.quick = ["background", "split", "window", null];
		c = card(goTo(tab, "results"), "Quick actions");
		c.querySelectorAll<HTMLElement>(".jet-qa-pick")[3]?.click();
		items = (Menu.last as Menu).items;
		expect(items.filter((i) => !i.isLabel && i.label.startsWith("Open")).map((i) => i.label)).toEqual([
			"Open in new tab",
		]);
		// The drawing follows, empty slots closed up.
		expect([...c.querySelectorAll(".jet-qa-bar .jet-qa-bi")].map((i) => i.getAttribute("data-icon"))).toEqual([
			"square-arrow-down-right",
			"columns-2",
			"picture-in-picture-2",
			"more-horizontal",
		]);
	});
});
