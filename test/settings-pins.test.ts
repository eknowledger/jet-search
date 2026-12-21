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

	it("shows four slots, Open in background and Pin first, a drawing of the bar, and what ⋯ does with four", async () => {
		const { tab } = await loaded();
		const c = card(goTo(tab, "results"), "Quick actions");
		expect(slots(c)).toEqual(["Open in background", "Pin / Unpin", "None", "None"]);
		expect([...c.querySelectorAll(".jet-qa-bar .jet-qa-bi")].map((i) => i.getAttribute("data-icon"))).toEqual([
			"square-arrow-down-right",
			"pin",
			"more-horizontal",
		]);
		expect(c.querySelector(".jet-qa-note")?.textContent).toBe("With four slots filled, ⋯ opens the ⌘K actions.");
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

	it("lists the actions by group, marks those for notes only and those in another slot, and swaps on a pick", async () => {
		const { plugin, tab } = await loaded();
		let c = card(goTo(tab, "results"), "Quick actions");
		c.querySelectorAll<HTMLElement>(".jet-qa-pick")[2]?.click();
		const titles = (Menu.last as Menu).items.map((i) => i.title);
		expect(titles.slice(0, 6)).toEqual([
			"None",
			"Open",
			"Open in backgroundswap with slot 1",
			"Open in new tab",
			"Open to the right",
			"Open in a new window",
		]);
		expect(titles).toContain("Bookmarknotes only");
		expect(titles).toContain("Pin / Unpinswap with slot 2");
		// Picking the action in slot 1 for slot 3 swaps the two.
		(Menu.last as Menu).items.find((i) => i.title.startsWith("Open in background"))?.click?.();
		c = card(goTo(tab, "results"), "Quick actions");
		expect(slots(c)).toEqual(["None", "Pin / Unpin", "Open in background", "None"]);
		c.querySelectorAll<HTMLElement>(".jet-qa-pick")[0]?.click();
		(Menu.last as Menu).items.find((i) => i.title === "Copy wikilink")?.click?.();
		c = card(goTo(tab, "results"), "Quick actions");
		expect(slots(c)).toEqual(["Copy wikilink", "Pin / Unpin", "Open in background", "None"]);
		expect(plugin.data.settings.quick).toEqual(["copy-link", null, "background", null]);
		// The drawing follows, empty slots closed up.
		expect([...c.querySelectorAll(".jet-qa-bar .jet-qa-bi")].map((i) => i.getAttribute("data-icon"))).toEqual([
			"link",
			"pin",
			"square-arrow-down-right",
			"more-horizontal",
		]);
	});
});
