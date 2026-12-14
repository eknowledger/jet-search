/**
 * The number keys: a modifier with 1 to 9 opens the result at that place among the rows in view. Not set
 * until you choose the modifier in Keys in Jet; kept with your keys as that modifier with 1. Choosing it
 * is held to the rules of every Jet key, for each of the nine. Pure.
 */
import type { Modifier } from "obsidian";
import { type Combo, comboLabel, comboOf, type KeyMap, onMac, refusal, sameCombo } from "./keymap";

/** The modifier the nine share. */
export type NthMod = Modifier;

/** Where your keys keep it. */
export const NTH = "openNth";
export const NTH_WHAT = "Open the first nine results";

/** ⌃, ⌘ or ⌥ on macOS; Ctrl (Mod there) or Alt elsewhere. ⇧ with a digit types a character. */
const mods = (): readonly Modifier[] => (onMac() ? ["Ctrl", "Mod", "Alt"] : ["Mod", "Alt"]);
/** Off macOS, Ctrl is Mod. */
const plain = (m: Modifier): Modifier => (!onMac() && m === "Ctrl" ? "Mod" : m);
const DIGIT = /^[1-9]$/;

/** The modifier of the number keys in your keys, or null: not set (the default), or not one Jet makes. */
export const nthMod = (keys: Partial<Record<string, Combo>>): Modifier | null => {
	const c = keys[NTH];
	const m = c?.mods.length === 1 ? plain(c.mods[0] as Modifier) : null;
	return m && mods().includes(m) ? m : null;
};

/** One of the keys as the hints write it: ⌃3, or ⌃1–9 for them all (Ctrl+3, Ctrl+1–9 off macOS). */
export const nthLabel = (mod: Modifier, n: number | string): string => comboLabel({ mods: [mod], key: String(n) });

/** With ⌘ (Ctrl off macOS) the keys are Obsidian's tab keys: the setting says Jet's window has them. */
export const nthNote = (mod: Modifier): string | null =>
	mod === "Mod"
		? `While Jet's window is open, ${nthLabel(mod, "1–9")} open Jet's results, not Obsidian's tabs.`
		: null;

/** A key pressed to choose the modifier: a modifier alone stands for it with 1; a digit by its place. */
export const nthPress = (e: {
	key: string;
	code?: string;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
}): Combo | null => {
	if (!["Control", "Meta", "Alt", "Shift"].includes(e.key)) return comboOf(e);
	// Field by field: a key event's fields are getters, which a spread leaves behind.
	const { metaKey, ctrlKey, altKey, shiftKey } = e;
	return comboOf({ key: "1", code: "Digit1", metaKey, ctrlKey, altKey, shiftKey });
};

/**
 * Why the number keys cannot take this press's modifier, or null when they can: not one modifier of
 * theirs, or one of the nine is a key Jet keeps or another action has (named).
 */
export const nthRefusal = (map: KeyMap, c: Combo): string | null => {
	const m = c.mods.length === 1 ? plain(c.mods[0] as Modifier) : null;
	if (!m || !mods().includes(m) || !DIGIT.test(c.key))
		return onMac() ? "Press ⌃, ⌘ or ⌥, alone or with a digit." : "Press Ctrl or Alt, alone or with a digit.";
	for (let d = 1; d <= 9; d++) {
		const why = refusal(map, null, { mods: [m], key: String(d) });
		if (why) return why;
	}
	return null;
};

/** While the number keys are set, another key on one of the nine is refused, naming them. */
export const nthTaken = (keys: Partial<Record<string, Combo>>, c: Combo): string | null => {
	const m = nthMod(keys);
	return m && DIGIT.test(c.key) && sameCombo(c, { mods: [m], key: c.key })
		? `${comboLabel(c)} already does: ${NTH_WHAT}.`
		: null;
};

/** The keys as Keys in Jet shows them: ⌃1 … ⌃9, or Off. */
export const nthKeys = (mod: Modifier | null): string => (mod ? `${nthLabel(mod, 1)} … ${nthLabel(mod, 9)}` : "Off");

/** What Keys in Jet asks for while it waits for the modifier. */
export const nthAsk = (): string => (onMac() ? "Press ⌃, ⌘ or ⌥…" : "Press Ctrl or Alt…");
