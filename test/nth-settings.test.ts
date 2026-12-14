/** The number keys in Keys in Jet: one entry, off by default, a modifier for all nine, refused like any key. */
import { afterEach, describe, expect, it } from "vitest";
import { App } from "obsidian";
import JetSearchPlugin from "../src/main";
import { setMac } from "../src/keys/keymap";
import { NTH } from "../src/keys/nth";
import { buttonNamed, goTo, tabOf } from "./settings-ui";

afterEach(() => {
	setMac(true);
	document.body.replaceChildren();
});

const loaded = async () => {
	const app = new App();
	const plugin = new JetSearchPlugin(app as never, { id: "jet-search", name: "Jet", version: "0.0.1" } as never);
	await plugin.onload();
	return { plugin, tab: tabOf(plugin) };
};

const row = (el: HTMLElement) => el.querySelector<HTMLElement>(`tr[data-action="${NTH}"]`);
const kbd = (el: HTMLElement) => row(el)?.querySelector<HTMLElement>(".jet-set-kbd");
const keydown = (key: string, code: string, mods: KeyboardEventInit = {}) =>
	window.dispatchEvent(new KeyboardEvent("keydown", { key, code, ...mods }));
const msg = (el: HTMLElement) => el.querySelector(".jet-set-keymsg")?.textContent;

describe("Open the first nine results, in Keys in Jet", () => {
	it("sits after the other ways to open, with no key by default", async () => {
		const { tab } = await loaded();
		const el = goTo(tab, "open");
		const names = [...el.querySelectorAll(".jet-set-keys tr td:first-child")].map(
			(td) => td.firstChild?.textContent,
		);
		expect(names[names.indexOf("Create a note named after the text") - 1]).toBe("Open the first nine results");
		expect(kbd(el)?.textContent).toBe("Off");
		expect(row(el)?.querySelector(".jet-set-reset")).toBeNull();
	});

	it("a modifier pressed sets all nine; the row shows them, and ↺ turns them off", async () => {
		const { plugin, tab } = await loaded();
		kbd(goTo(tab, "open"))?.click();
		expect(row(tab.containerEl)?.querySelector(".jet-set-rec")?.textContent).toBe(
			"Press ⌃, ⌘ or ⌥… (Esc to cancel)",
		);
		keydown("Control", "ControlLeft", { ctrlKey: true });
		expect(plugin.data.settings.keys[NTH]).toEqual({ mods: ["Ctrl"], key: "1" });
		const el = tab.containerEl;
		expect(kbd(el)?.textContent).toBe("⌃1 … ⌃9");
		expect(kbd(el)?.classList.contains("is-changed")).toBe(true);
		const reset = row(el)?.querySelector<HTMLElement>(".jet-set-reset");
		expect(reset?.textContent).toBe("↺ Off");
		reset?.click();
		expect(plugin.data.settings.keys[NTH]).toBeUndefined();
		expect(kbd(tab.containerEl)?.textContent).toBe("Off");
	});

	it("takes the modifier from a digit pressed with it, by the digit's place (⌥1 types ¡)", async () => {
		const { plugin, tab } = await loaded();
		kbd(goTo(tab, "open"))?.click();
		keydown("¡", "Digit1", { altKey: true });
		expect(plugin.data.settings.keys[NTH]).toEqual({ mods: ["Alt"], key: "1" });
		expect(kbd(tab.containerEl)?.textContent).toBe("⌥1 … ⌥9");
	});

	it("refuses ⌥ when ⌥1 is taken, naming the key", async () => {
		const { plugin, tab } = await loaded();
		tab.display();
		tab.setControlValue("key:copyLink", { mods: ["Alt"], key: "1" });
		kbd(goTo(tab, "open"))?.click();
		keydown("Alt", "AltLeft", { altKey: true });
		expect(plugin.data.settings.keys[NTH]).toBeUndefined();
		expect(msg(tab.containerEl)).toBe("⌥1 already does: Copy a link to the note.");
	});

	it("refuses ⇧ and keys that are not a modifier, saying which to press", async () => {
		const { plugin, tab } = await loaded();
		kbd(goTo(tab, "open"))?.click();
		keydown("Shift", "ShiftLeft", { shiftKey: true });
		expect(plugin.data.settings.keys[NTH]).toBeUndefined();
		expect(msg(tab.containerEl)).toBe("Press ⌃, ⌘ or ⌥, alone or with a digit.");
	});

	it("says ⌘1–9 open Jet's results while its window is open, once ⌘ is chosen", async () => {
		const { tab } = await loaded();
		const note = () => row(tab.containerEl)?.querySelector(".jet-set-keynote")?.textContent;
		kbd(goTo(tab, "open"))?.click();
		keydown("Control", "ControlLeft", { ctrlKey: true });
		expect(note()).toBeUndefined();
		kbd(tab.containerEl)?.click();
		keydown("Meta", "MetaLeft", { metaKey: true });
		expect(kbd(tab.containerEl)?.textContent).toBe("⌘1 … ⌘9");
		expect(note()).toBe("While Jet's window is open, ⌘1–9 open Jet's results, not Obsidian's tabs.");
	});

	it("off macOS offers Ctrl or Alt", async () => {
		setMac(false);
		const { plugin, tab } = await loaded();
		setMac(false);
		kbd(goTo(tab, "open"))?.click();
		expect(row(tab.containerEl)?.querySelector(".jet-set-rec")?.textContent).toBe(
			"Press Ctrl or Alt… (Esc to cancel)",
		);
		keydown("Control", "ControlLeft", { ctrlKey: true });
		expect(plugin.data.settings.keys[NTH]).toEqual({ mods: ["Mod"], key: "1" });
		expect(kbd(tab.containerEl)?.textContent).toBe("Ctrl+1 … Ctrl+9");
	});

	it("while set, refuses another Jet key on one of the nine, naming it", async () => {
		const { plugin, tab } = await loaded();
		tab.display();
		tab.setControlValue(`key:${NTH}`, { mods: ["Ctrl"], key: "1" });
		tab.setControlValue("key:copyLink", { mods: ["Ctrl"], key: "3" });
		expect(plugin.data.settings.keys.copyLink).toBeUndefined();
		expect(msg(tab.containerEl)).toBe("⌃3 already does: Open the first nine results.");
		tab.setControlValue("key:copyLink", { mods: ["Mod"], key: "3" });
		expect(plugin.data.settings.keys.copyLink).toEqual({ mods: ["Mod"], key: "3" });
	});

	it("says so when keys saved on another computer put an action on one of the nine", async () => {
		const { plugin, tab } = await loaded();
		setMac(false);
		// ⌘ (Mod) for the number keys and ⌃3 for Copy link, saved on a Mac: both Ctrl+3 here.
		plugin.data.settings.keys = { [NTH]: { mods: ["Mod"], key: "1" }, copyLink: { mods: ["Ctrl"], key: "3" } };
		expect(msg(goTo(tab, "open"))).toBe(
			"Ctrl+3 is on two actions: Copy a link to the note, and Open the first nine results. Change one of them.",
		);
	});

	it("Esc while waiting leaves it as it was; Reset all turns it off", async () => {
		const { plugin, tab } = await loaded();
		tab.display();
		tab.setControlValue(`key:${NTH}`, { mods: ["Alt"], key: "1" });
		kbd(goTo(tab, "open"))?.click();
		keydown("Escape", "Escape");
		expect(plugin.data.settings.keys[NTH]).toEqual({ mods: ["Alt"], key: "1" });
		buttonNamed(tab.containerEl, "Reset all")?.click();
		expect(plugin.data.settings.keys[NTH]).toBeUndefined();
		expect(tab.getControlValue(`key:${NTH}`)).toBe("Off");
	});
});
