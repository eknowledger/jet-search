import { afterEach, describe, expect, it } from "vitest";
import { normalizeData } from "../src/data";
import { keyMap, refusal, setMac } from "../src/keys/keymap";
import { NTH, nthLabel, nthMod, nthNote, nthPress, nthRefusal, nthTaken } from "../src/keys/nth";

afterEach(() => setMac(true));

const press = (
	key: string,
	code: string,
	mods: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean },
) => ({
	key,
	code,
	metaKey: !!mods.meta,
	ctrlKey: !!mods.ctrl,
	altKey: !!mods.alt,
	shiftKey: !!mods.shift,
});

describe("the number keys' setting", () => {
	it("is not set by default; a saved modifier with 1 stands for it with 1 to 9", () => {
		expect(nthMod({})).toBeNull();
		expect(nthMod({ [NTH]: { mods: ["Ctrl"], key: "1" } })).toBe("Ctrl");
		expect(nthMod({ [NTH]: { mods: ["Mod"], key: "1" } })).toBe("Mod");
		expect(nthMod({ [NTH]: { mods: ["Alt"], key: "1" } })).toBe("Alt");
		// Two modifiers, ⇧ or none: not a setting Jet makes.
		expect(nthMod({ [NTH]: { mods: ["Mod", "Alt"], key: "1" } })).toBeNull();
		expect(nthMod({ [NTH]: { mods: ["Shift"], key: "1" } })).toBeNull();
		expect(nthMod({ [NTH]: { mods: [], key: "1" } })).toBeNull();
	});

	it("off macOS takes Ctrl or Alt (Ctrl is Mod there)", () => {
		setMac(false);
		expect(nthMod({ [NTH]: { mods: ["Ctrl"], key: "1" } })).toBe("Mod");
		expect(nthMod({ [NTH]: { mods: ["Meta"], key: "1" } })).toBeNull();
	});

	it("is kept in data.json with your keys, and dropped when it is not sound", () => {
		const keys = (raw: unknown) => normalizeData({ settings: { keys: { [NTH]: raw } } }).settings.keys;
		expect(keys({ mods: ["Ctrl"], key: "1" })).toEqual({ [NTH]: { mods: ["Ctrl"], key: "1" } });
		expect(keys({ mods: ["Hyper"], key: "1" })).toEqual({});
		expect(keys("ctrl")).toEqual({});
	});

	it("writes its keys as the hints do", () => {
		expect(nthLabel("Ctrl", 3)).toBe("⌃3");
		expect(nthLabel("Mod", "1–9")).toBe("⌘1–9");
		expect(nthLabel("Alt", 1)).toBe("⌥1");
		setMac(false);
		expect(nthLabel("Mod", "1–9")).toBe("Ctrl+1–9");
		expect(nthLabel("Alt", 9)).toBe("Alt+9");
	});

	it("says ⌘1–9 open Jet's results while its window is open, only for ⌘", () => {
		expect(nthNote("Mod")).toBe("While Jet's window is open, ⌘1–9 open Jet's results, not Obsidian's tabs.");
		expect(nthNote("Ctrl")).toBeNull();
		expect(nthNote("Alt")).toBeNull();
		setMac(false);
		expect(nthNote("Mod")).toBe("While Jet's window is open, Ctrl+1–9 open Jet's results, not Obsidian's tabs.");
	});
});

describe("choosing the number keys' modifier", () => {
	it("takes the modifier pressed alone or with a digit, by the digit's place (⌥1 types ¡ on macOS)", () => {
		expect(nthPress(press("Control", "ControlLeft", { ctrl: true }))).toEqual({ mods: ["Ctrl"], key: "1" });
		expect(nthPress(press("Meta", "MetaLeft", { meta: true }))).toEqual({ mods: ["Mod"], key: "1" });
		expect(nthPress(press("¡", "Digit1", { alt: true }))).toEqual({ mods: ["Alt"], key: "1" });
		expect(nthPress(press("5", "Digit5", { ctrl: true }))).toEqual({ mods: ["Ctrl"], key: "5" });
		expect(nthPress(press("CapsLock", "CapsLock", {}))).toBeNull();
	});

	it("reads the modifiers of a real key event, whose fields are its prototype's getters", () => {
		class Press {
			get key() {
				return "Control";
			}
			get code() {
				return "ControlLeft";
			}
			get ctrlKey() {
				return true;
			}
			get metaKey() {
				return false;
			}
			get altKey() {
				return false;
			}
			get shiftKey() {
				return false;
			}
		}
		expect(nthPress(new Press())).toEqual({ mods: ["Ctrl"], key: "1" });
	});

	it("refuses ⇧, two modifiers, or a key that is not a modifier, saying which to press", () => {
		const m = keyMap();
		const ask = "Press ⌃, ⌘ or ⌥, alone or with a digit.";
		expect(nthRefusal(m, { mods: ["Shift"], key: "1" })).toBe(ask);
		expect(nthRefusal(m, { mods: ["Mod", "Alt"], key: "1" })).toBe(ask);
		expect(nthRefusal(m, { mods: [], key: "a" })).toBe(ask);
		expect(nthRefusal(m, { mods: ["Ctrl"], key: "a" })).toBe(ask);
		expect(nthRefusal(m, { mods: ["Ctrl"], key: "1" })).toBeNull();
		expect(nthRefusal(m, { mods: ["Mod"], key: "7" })).toBeNull();
		setMac(false);
		expect(nthRefusal(m, { mods: ["Meta"], key: "1" })).toBe("Press Ctrl or Alt, alone or with a digit.");
		expect(nthRefusal(m, { mods: ["Mod"], key: "1" })).toBeNull();
	});

	it("refuses a modifier another Jet key uses with a digit, naming that key", () => {
		const m = keyMap({ copyLink: { mods: ["Alt"], key: "1" } });
		expect(nthRefusal(m, { mods: ["Alt"], key: "1" })).toBe("⌥1 already does: Copy a link to the note.");
		const n = keyMap({ preview: { mods: ["Ctrl"], key: "8" } });
		expect(nthRefusal(n, { mods: ["Ctrl"], key: "1" })).toBe("⌃8 already does: Show or hide the preview.");
		expect(nthRefusal(n, { mods: ["Mod"], key: "1" })).toBeNull();
	});

	it("while set, another Jet key on one of its nine is refused, naming it", () => {
		const keys = { [NTH]: { mods: ["Ctrl" as const], key: "1" } };
		expect(nthTaken(keys, { mods: ["Ctrl"], key: "3" })).toBe("⌃3 already does: Open the first nine results.");
		expect(nthTaken(keys, { mods: ["Ctrl"], key: "0" })).toBeNull();
		expect(nthTaken(keys, { mods: ["Mod"], key: "3" })).toBeNull();
		expect(nthTaken(keys, { mods: ["Ctrl", "Shift"], key: "3" })).toBeNull();
		expect(nthTaken({}, { mods: ["Ctrl"], key: "3" })).toBeNull();
	});

	it("a key for no action is held to the same rules as any Jet key", () => {
		expect(refusal(keyMap(), null, { mods: ["Mod"], key: "k" })).toContain("The note's actions");
	});
});
