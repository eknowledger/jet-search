import { afterEach, describe, expect, it } from "vitest";
import { normalizeData } from "../src/data";
import { clashes, comboLabel, isTap, KEY_ACTIONS, keyMap, refusal, setMac, tapClash, tapOf } from "../src/keys/keymap";
import { OneTap } from "../src/keys/tap";

describe("the help key", () => {
	afterEach(() => setMac(true));

	it("is a tap of ⌃ by default, listed under Explain", () => {
		const ids = KEY_ACTIONS.map((a) => a.id);
		expect(ids.indexOf("help")).toBe(ids.indexOf("explain") + 1);
		const m = keyMap();
		expect(m.help).toEqual({ mods: [], key: "Control" });
		expect(isTap(m.help)).toBe(true);
		expect(isTap(m.explain)).toBe(false);
		expect(comboLabel(m.help)).toBe("⌃");
		setMac(false);
		expect(comboLabel(m.help)).toBe("Ctrl");
	});

	it("takes a tap of ⌃, ⌥ or ⇧, or a key with modifiers such as ⌘/", () => {
		const m = keyMap();
		expect(refusal(m, "help", { mods: [], key: "Alt" })).toBeNull();
		expect(refusal(m, "help", { mods: [], key: "Shift" }, "off")).toBeNull();
		expect(refusal(m, "help", { mods: ["Mod"], key: "/" })).toBeNull();
		expect(comboLabel({ mods: [], key: "Alt" })).toBe("⌥");
		expect(comboLabel({ mods: [], key: "Shift" })).toBe("⇧");
	});

	it("refuses a tap of ⌘, and a tap for any other action", () => {
		const m = keyMap();
		expect(refusal(m, "help", { mods: [], key: "Meta" })).toContain("⌃, ⌥ or ⇧");
		expect(refusal(m, "preview", { mods: [], key: "Control" })).toContain("Only Help for the search syntax");
	});

	it("follows the same clash rules: a key another action has, one Jet keeps, one that types", () => {
		const m = keyMap();
		expect(refusal(m, "help", { mods: ["Mod", "Shift"], key: "e" })).toContain("Explain why");
		expect(refusal(m, "help", { mods: [], key: "ArrowUp" })).toContain("kept for ↑");
		expect(refusal(m, "help", { mods: [], key: "/" })).toContain("for typing");
		// Another action may not take the help key either.
		const slash = keyMap({ help: { mods: ["Mod"], key: "/" } });
		expect(refusal(slash, "preview", { mods: ["Mod"], key: "/" })).toContain("Help for the search syntax");
		expect(clashes(keyMap({ help: { mods: ["Mod"], key: "." } }))).toEqual([["preview", "help"]]);
	});

	it("refuses the key whose double tap opens Jet, and says so when they meet later", () => {
		const m = keyMap();
		expect(refusal(m, "help", { mods: [], key: "Shift" }, "Shift")).toContain("double tap");
		expect(refusal(m, "help", { mods: [], key: "Alt" }, "Shift")).toBeNull();
		expect(tapClash(m, "Control")).toBe(true);
		expect(tapClash(m, "Shift")).toBe(false);
		expect(tapClash(keyMap({ help: { mods: ["Mod"], key: "/" } }), "Control")).toBe(false);
	});

	it("reads the key a tap names, as the window's keys are kept", () => {
		expect(tapOf("Control")).toEqual({ mods: [], key: "Control" });
		expect(tapOf("a")).toBeNull();
	});

	it("keeps a saved tap through a load", () => {
		const s = normalizeData({ settings: { keys: { help: { mods: [], key: "Alt" } } } }).settings;
		expect(keyMap(s.keys).help).toEqual({ mods: [], key: "Alt" });
	});
});

describe("a tap of one modifier", () => {
	const at = (t: OneTap, steps: Array<[string, "down" | "up" | "repeat"]>): Array<string | null> => {
		let now = 0;
		const out: Array<string | null> = [];
		for (const [key, what] of steps) {
			now += 40;
			if (what === "up") out.push(t.keyup(key, now));
			else t.keydown(key, what === "repeat", now);
		}
		return out;
	};

	it("is the key down and up with nothing between", () => {
		const t = new OneTap(() => 350);
		expect(
			at(t, [
				["Control", "down"],
				["Control", "up"],
			]),
		).toEqual(["Control"]);
	});

	it("is no tap with another key between: ⌃1, ⌃N", () => {
		const t = new OneTap(() => 350);
		expect(
			at(t, [
				["Control", "down"],
				["1", "down"],
				["1", "up"],
				["Control", "up"],
			]),
		).toEqual([null, null]);
	});

	it("is no tap with another modifier held with it, or with key repeat", () => {
		const t = new OneTap(() => 350);
		expect(
			at(t, [
				["Control", "down"],
				["Shift", "down"],
				["Shift", "up"],
				["Control", "up"],
			]),
		).toEqual([null, null]);
		expect(
			at(t, [
				["Control", "down"],
				["Control", "repeat"],
				["Control", "up"],
			]),
		).toEqual([null]);
	});

	it("is no tap after a click (⌃-click), or when held longer than a tap", () => {
		const t = new OneTap(() => 350);
		t.keydown("Control", false, 0);
		t.cancel();
		expect(t.keyup("Control", 50)).toBeNull();
		t.keydown("Control", false, 100);
		expect(t.keyup("Control", 600)).toBeNull();
		// The next clean tap counts again.
		t.keydown("Control", false, 700);
		expect(t.keyup("Control", 760)).toBe("Control");
	});

	it("forgets a half tap when the window loses focus", () => {
		const t = new OneTap(() => 350);
		t.keydown("Alt", false, 0);
		t.reset();
		expect(t.keyup("Alt", 50)).toBeNull();
	});

	it("is no tap for a key that is not a modifier", () => {
		const t = new OneTap(() => 350);
		t.keydown("a", false, 0);
		expect(t.keyup("a", 50)).toBeNull();
	});
});
