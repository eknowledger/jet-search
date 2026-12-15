import { afterEach, describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import JetSearchPlugin from "../src/main";
import { normalizeData } from "../src/data";
import { goTo, rowNamed, tabOf } from "./settings-ui";

const tabs: Array<{ hide(): void }> = [];
afterEach(() => {
	// A key still waiting for its press must not take the next test's.
	for (const t of tabs.splice(0)) t.hide();
	document.body.replaceChildren();
});

const loaded = async (data: unknown = null) => {
	const app = new App();
	(app.vault as unknown as { files: Map<string, TFile> }).files.set("A/One.md", new TFile("A/One.md"));
	const plugin = new JetSearchPlugin(app as never, { id: "jet-search", name: "Jet", version: "0.0.1" } as never);
	Object.assign(plugin, { loadData: async () => data, saveData: async () => {} });
	await plugin.onload();
	const tab = tabOf(plugin);
	tabs.push(tab);
	return { plugin, tab };
};
const helpRow = (el: HTMLElement) => el.querySelector<HTMLElement>('tr[data-action="help"]');
const press = (type: "keydown" | "keyup", key: string, code = key) =>
	window.dispatchEvent(new KeyboardEvent(type, { key, code, ctrlKey: key === "Control" }));

describe("the help key in Keys in Jet", () => {
	it("is a row of its own under Explain: a tap of ⌃", async () => {
		const { tab } = await loaded();
		const el = goTo(tab, "open");
		const rows = [...el.querySelectorAll<HTMLElement>("tr[data-action]")].map((r) => r.dataset.action);
		expect(rows[rows.indexOf("explain") + 1]).toBe("help");
		expect(helpRow(el)?.textContent).toBe("Help for the search syntax⌃ tap");
	});

	it("records a tap: the modifier pressed and let go alone", async () => {
		const { plugin, tab } = await loaded();
		helpRow(goTo(tab, "open"))?.querySelector<HTMLElement>(".jet-set-kbd")?.click();
		press("keydown", "Alt", "AltLeft");
		press("keyup", "Alt", "AltLeft");
		expect(plugin.data.settings.keys.help).toEqual({ mods: [], key: "Alt" });
		expect(helpRow(goTo(tab, "open"))?.textContent).toContain("⌥ tap");
	});

	it("records a key with modifiers as other rows do", async () => {
		const { plugin, tab } = await loaded();
		helpRow(goTo(tab, "open"))?.querySelector<HTMLElement>(".jet-set-kbd")?.click();
		press("keydown", "Meta", "MetaLeft");
		window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", code: "Slash", metaKey: true }));
		expect(plugin.data.settings.keys.help).toEqual({ mods: ["Mod"], key: "/" });
	});

	it("another row waits for a key: a modifier tapped alone is not its key", async () => {
		const { plugin, tab } = await loaded();
		goTo(tab, "open").querySelector<HTMLElement>('tr[data-action="preview"] .jet-set-kbd')?.click();
		press("keydown", "Control", "ControlLeft");
		press("keyup", "Control", "ControlLeft");
		expect(plugin.data.settings.keys.preview).toBeUndefined();
		window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", code: "KeyP", metaKey: true }));
		expect(plugin.data.settings.keys.preview).toEqual({ mods: ["Mod"], key: "p" });
	});

	it("refuses the key whose double tap opens Jet, and says so when the two meet later", async () => {
		const { plugin, tab } = await loaded({ settings: { tapKey: "Shift" } });
		goTo(tab, "open");
		tab.setControlValue("key:help", { mods: [], key: "Shift" });
		expect(plugin.data.settings.keys.help).toBeUndefined();
		expect(tab.containerEl.querySelector(".jet-set-keymsg")?.textContent).toContain("double tap");
		plugin.data.settings.tapKey = "Control";
		const el = goTo(tab, "open");
		expect([...el.querySelectorAll(".jet-set-keymsg")].map((m) => m.textContent).join(" ")).toContain(
			"A tap of ⌃ is also your double tap",
		);
	});
});

describe("the tip setting", () => {
	it("is on by default, kept off once turned off", () => {
		expect(normalizeData(null).settings.syntaxTip).toBe(true);
		expect(normalizeData({ settings: { syntaxTip: false } }).settings.syntaxTip).toBe(false);
	});

	it("is a switch in Keys in Jet, next to the keys the hints show", async () => {
		const { plugin, tab } = await loaded();
		const row = rowNamed(goTo(tab, "open"), "Show a tip for the syntax at the caret");
		const sw = row?.querySelector<HTMLElement>('[data-key="syntaxTip"]');
		expect(sw?.classList.contains("is-enabled")).toBe(true);
		sw?.click();
		expect(plugin.data.settings.syntaxTip).toBe(false);
	});
});
