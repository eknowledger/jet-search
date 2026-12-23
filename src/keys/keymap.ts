/**
 * The keys inside Jet's window, yours to change. Each action has a
 * default; you keep only the ones you changed. Every hint in the window reads its key from here, so the
 * hints follow. Moving the list, Esc, ⌫ and the arrows stay as they are: they are not in the map. Pure.
 */
import type { Modifier } from "obsidian";

export type KeyAction =
	| "open"
	| "openOther"
	| "split"
	| "window"
	| "background"
	| "create"
	| "insertLink"
	| "copyLink"
	| "copyUrl"
	| "copyPath"
	| "preview"
	| "actions"
	| "meaning"
	| "filters"
	| "sort"
	| "explain"
	| "help"
	| "nextHit"
	| "prevHit"
	| "accept"
	| "back"
	| "jumpFiles"
	| "filesLayout";

/**
 * A key with its modifiers, as Obsidian's Scope takes it (`Mod` is ⌘ on macOS, Ctrl elsewhere). A modifier's
 * own name with no modifiers (`Control`) is a tap of that key alone: the plugin's key watch reads it, not the
 * Scope.
 */
export type Combo = { mods: Modifier[]; key: string };

/**
 * The actions in the order the settings list them, what each does, and its default. `desktop`: only in the
 * desktop app (a new window), not listed or checked for clashes on a phone or tablet.
 */
export const KEY_ACTIONS: ReadonlyArray<{ id: KeyAction; what: string; key: Combo; desktop?: true }> = [
	{ id: "open", what: "Open the selected note", key: { mods: [], key: "Enter" } },
	{ id: "openOther", what: "Open in a new tab (or the same, by your setting)", key: { mods: ["Mod"], key: "Enter" } },
	{ id: "split", what: "Open to the right", key: { mods: ["Mod", "Alt"], key: "Enter" } },
	{
		id: "window",
		what: "Open in a new window",
		key: { mods: ["Mod", "Alt", "Shift"], key: "Enter" },
		desktop: true,
	},
	{ id: "background", what: "Open in background", key: { mods: ["Mod", "Shift"], key: "Enter" } },
	{ id: "create", what: "Create a note named after the text", key: { mods: ["Shift"], key: "Enter" } },
	{ id: "insertLink", what: "Insert a link to the note", key: { mods: ["Alt"], key: "Enter" } },
	// Your defaults: ⌘C, ⌘⇧C, ⌘⌃C. ⌘C still copies text you selected (see `systemCopy`).
	{ id: "copyLink", what: "Copy a link to the note", key: { mods: ["Mod"], key: "c" } },
	{ id: "copyUrl", what: "Copy the note's obsidian:// URL", key: { mods: ["Mod", "Shift"], key: "c" } },
	{
		id: "copyPath",
		what: "Copy the note's full path on disk",
		// Off macOS, Ctrl is Mod, so ⌘⌃C would be Ctrl+C itself: Ctrl+Alt+C there.
		get key(): Combo {
			return mac ? { mods: ["Mod", "Ctrl"], key: "c" } : { mods: ["Mod", "Alt"], key: "c" };
		},
	},
	{ id: "preview", what: "Show or hide the preview", key: { mods: ["Mod"], key: "." } },
	{ id: "actions", what: "The note's actions", key: { mods: ["Mod"], key: "k" } },
	{ id: "meaning", what: "Words or meaning", key: { mods: ["Mod"], key: "j" } },
	{ id: "filters", what: "The filters bar", key: { mods: ["Mod"], key: "f" } },
	{ id: "sort", what: "Next sort order", key: { mods: ["Mod", "Shift"], key: "s" } },
	{ id: "explain", what: "Explain why the results are what they are", key: { mods: ["Mod", "Shift"], key: "e" } },
	{ id: "help", what: "Help for the search syntax", key: { mods: [], key: "Control" } },
	{ id: "nextHit", what: "Next hit in the preview", key: { mods: ["Mod"], key: "g" } },
	{ id: "prevHit", what: "Previous hit in the preview", key: { mods: ["Mod", "Shift"], key: "g" } },
	{
		id: "accept",
		what: "Take the suggestion (a scope, a value, a fix), or the next scope",
		key: { mods: [], key: "Tab" },
	},
	{
		id: "back",
		what: "The other choice for a suggested scope, or the previous scope",
		key: { mods: ["Shift"], key: "Tab" },
	},
	// Files: ⌥↓ already scrolls the preview.
	{
		id: "jumpFiles",
		what: "Jump to the files (the next file in one list)",
		key: { mods: ["Mod", "Shift"], key: "ArrowDown" },
	},
	{ id: "filesLayout", what: "Files in their own block or in one list", key: { mods: ["Mod"], key: "l" } },
];

export type KeyMap = Record<KeyAction, Combo>;

const ORDER: readonly Modifier[] = ["Mod", "Ctrl", "Meta", "Alt", "Shift"];
/** Off macOS, Ctrl is Mod (Obsidian maps Mod to Ctrl there): the same key, compared and shown once. */
const norm = (c: Combo): Combo => {
	const mods = mac ? c.mods : c.mods.map((m): Modifier => (m === "Ctrl" ? "Mod" : m));
	return { mods: ORDER.filter((m) => mods.includes(m)), key: c.key.length === 1 ? c.key.toLowerCase() : c.key };
};

/** Your keys over the defaults. */
export const keyMap = (custom: Partial<Record<string, Combo>> = {}): KeyMap => {
	const out = {} as KeyMap;
	for (const a of KEY_ACTIONS) {
		const c = custom[a.id];
		out[a.id] = c ? norm(c) : a.key;
	}
	return out;
};

export const sameCombo = (a: Combo, b: Combo): boolean => {
	const x = norm(a);
	const y = norm(b);
	return x.key === y.key && x.mods.join() === y.mods.join();
};

/** The keys Jet keeps for itself in the window (not in the map): no action may take them. */
const FIXED: ReadonlyArray<[Combo, string]> = [
	[{ mods: [], key: "Escape" }, "Esc (clear, then close)"],
	[{ mods: [], key: "ArrowUp" }, "↑ (move up)"],
	[{ mods: [], key: "ArrowDown" }, "↓ (move down)"],
	[{ mods: [], key: "ArrowLeft" }, "← (the chip's card)"],
	[{ mods: [], key: "Backspace" }, "⌫ (remove a chip)"],
	[{ mods: [], key: "PageUp" }, "Page Up"],
	[{ mods: [], key: "PageDown" }, "Page Down"],
	[{ mods: ["Ctrl"], key: "n" }, "Ctrl N (move down)"],
	[{ mods: ["Ctrl"], key: "p" }, "Ctrl P (move up)"],
	[{ mods: ["Alt"], key: "ArrowUp" }, "⌥↑ (scroll the preview)"],
	[{ mods: ["Alt"], key: "ArrowDown" }, "⌥↓ (scroll the preview)"],
];

/** Keys that alone (or with ⇧ only) type text: refused, or the box could not be typed in. */
const typesText = (c: Combo): boolean =>
	!c.mods.some((m) => m === "Mod" || m === "Ctrl" || m === "Meta" || m === "Alt") &&
	!["Enter", "Tab"].includes(c.key) &&
	!/^F\d{1,2}$/.test(c.key);

/** The modifiers a key event names (`KeyboardEvent.key`). */
const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Control", "Alt", "Shift", "Meta"]);
/** The modifiers that can be tapped for an action (⌘ is held for most keys in the window). */
const TAPPABLE: ReadonlySet<string> = new Set(["Control", "Alt", "Shift"]);

/** A tap of one modifier alone, not a key with modifiers. */
export const isTap = (c: Combo): boolean => !c.mods.length && MODIFIER_KEYS.has(c.key);

/** A modifier tapped alone (`KeyboardEvent.key`), as a key is kept; null for a key that is no modifier. */
export const tapOf = (key: string): Combo | null => (MODIFIER_KEYS.has(key) ? { mods: [], key } : null);

/** Help's key is a tap of the key whose double tap opens Jet (set later): the double tap wins. */
export const tapClash = (map: KeyMap, doubleTap: TapKey): boolean => isTap(map.help) && map.help.key === doubleTap;

/** A tap's refusal, or null when it can be given to `action`. */
const tapRefusal = (map: KeyMap, action: KeyAction | null, combo: Combo, doubleTap?: TapKey): string | null => {
	const label = comboLabel(combo);
	if (action !== "help") return "Only Help for the search syntax can be a tap of a key. Use a key with ⌘, Ctrl or ⌥.";
	if (!TAPPABLE.has(combo.key))
		return mac
			? `A tap of ${label} is not offered: use a tap of ⌃, ⌥ or ⇧, or a key with modifiers.`
			: `A tap of ${label} is not offered: use a tap of Ctrl, Alt or Shift, or a key with modifiers.`;
	if (doubleTap === combo.key)
		return `A tap of ${label} is your double tap (${tapLabel(doubleTap) ?? label}), which opens Jet and searches everywhere.`;
	for (const a of KEY_ACTIONS)
		if (a.id !== action && sameCombo(map[a.id], combo)) return `A tap of ${label} already does: ${a.what}.`;
	return null;
};

/**
 * Why `combo` cannot be given to `action`, or null when it can: another action has it (named), Jet keeps
 * it, or it would type text. A key for no action in the map (null) is held to the same rules. A tap is
 * for Help only, of ⌃, ⌥ or ⇧, and not of the key whose double tap (`doubleTap`) opens Jet.
 */
export const refusal = (map: KeyMap, action: KeyAction | null, combo: Combo, doubleTap?: TapKey): string | null => {
	if (isTap(combo)) return tapRefusal(map, action, combo, doubleTap);
	for (const [c, what] of FIXED) if (sameCombo(c, combo)) return `${comboLabel(combo)} is kept for ${what}.`;
	if (typesText(combo)) return "That key is for typing in the search box. Use it with ⌘, Ctrl or ⌥.";
	// macOS types a character for ⌥ and a letter (⌥L is ¬), and the window sees that character: it never fires.
	if (mac && combo.mods.includes("Alt") && /^[a-z]$/.test(norm(combo).key))
		return "⌥ with a letter types a character on macOS (⌥L is ¬). Use ⌘ or ⌃ with it.";
	// ↵ and ⇥ alone also run the lists in the window (a value, the ⌘K panel): only Open and Accept take them.
	if (!combo.mods.length && combo.key === "Enter" && action !== "open")
		return "↵ alone is kept for opening and for the lists in the window.";
	if (!combo.mods.length && combo.key === "Tab" && action !== "accept")
		return "⇥ alone is kept for taking a suggestion.";
	for (const a of keyActions())
		if (a.id !== action && sameCombo(map[a.id], combo)) return `${comboLabel(combo)} already does: ${a.what}.`;
	return null;
};

/** macOS shows ⌘ ⌥ ⌃ ⇧; elsewhere Ctrl+Alt+Shift+. Set once by the plugin from Obsidian's Platform. */
let mac = true;

/** ⌘C (Ctrl+C), the system's copy: an action on it lets the copy through while text is selected. */
export const systemCopy = (c: Combo): boolean => sameCombo(c, { mods: ["Mod"], key: "c" });

/** Actions on the same key (an older saved key on a new default): the settings say so. */
export const clashes = (map: KeyMap): Array<[KeyAction, KeyAction]> => {
	const out: Array<[KeyAction, KeyAction]> = [];
	const all = keyActions();
	for (const [i, a] of all.entries())
		for (const b of all.slice(i + 1)) if (sameCombo(map[a.id], map[b.id])) out.push([a.id, b.id]);
	return out;
};

/**
 * Actions Jet registers after all the others, as they became defaults later: on a key you had saved for
 * another action, that action runs, and no hint or key label offers these there.
 */
const LATE: ReadonlySet<KeyAction> = new Set<KeyAction>(["window", "background"]);

/** The action's key runs it: false only for a late action on a key another action has too. */
export const keyRuns = (map: KeyMap, a: KeyAction): boolean =>
	!LATE.has(a) || !keyActions().some((x) => x.id !== a && sameCombo(map[x.id], map[a]));

export const setMac = (on: boolean): void => {
	mac = on;
};
export const onMac = (): boolean => mac;

/** The desktop app (it has windows); set once by the plugin from Obsidian's Platform. */
let desktop = true;

export const setDesktop = (on: boolean): void => {
	desktop = on;
};

/** The actions this device has, in the settings' order: a phone or tablet has no new window. */
export const keyActions = (): typeof KEY_ACTIONS => (desktop ? KEY_ACTIONS : KEY_ACTIONS.filter((a) => !a.desktop));

const KEY_NAMES: Record<string, string> = {
	Enter: "↵",
	Tab: "⇥",
	Escape: "Esc",
	Backspace: "⌫",
	ArrowUp: "↑",
	ArrowDown: "↓",
	ArrowLeft: "←",
	ArrowRight: "→",
	" ": "Space",
};
/** A tapped modifier, as the hints write it. */
const TAP_NAMES: Record<string, [mac: string, other: string]> = {
	Control: ["⌃", "Ctrl"],
	Alt: ["⌥", "Alt"],
	Shift: ["⇧", "Shift"],
	Meta: ["⌘", "Win"],
};

/** As the hints write it: ⌘L, ⇧↵, ⌘⇧S (macOS); Ctrl+L, Shift+↵ elsewhere. */
export const comboLabel = (c: Combo): string => {
	const tap = isTap(c) ? TAP_NAMES[c.key] : undefined;
	if (tap) return mac ? tap[0] : tap[1];
	const key = KEY_NAMES[c.key] ?? (c.key.length === 1 ? c.key.toUpperCase() : c.key);
	const n = norm(c);
	if (mac) {
		const sym: Record<Modifier, string> = { Mod: "⌘", Meta: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧" };
		return `${n.mods.map((m) => sym[m]).join("")}${key}`;
	}
	const word: Record<Modifier, string> = { Mod: "Ctrl", Ctrl: "Ctrl", Meta: "Win", Alt: "Alt", Shift: "Shift" };
	return [...new Set(n.mods.map((m) => word[m])), key].join("+");
};

/** The key a keyboard event names, as a combo (null for a modifier alone). Letters and digits by their place, so ⌥L is L. */
export const comboOf = (e: {
	key: string;
	code?: string;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
}): Combo | null => {
	if (["Shift", "Control", "Alt", "Meta", "OS", "CapsLock", "Fn"].includes(e.key)) return null;
	const mods: Modifier[] = [];
	if (mac ? e.metaKey : e.ctrlKey) mods.push("Mod");
	if (mac && e.ctrlKey) mods.push("Ctrl");
	if (!mac && e.metaKey) mods.push("Meta");
	if (e.altKey) mods.push("Alt");
	if (e.shiftKey) mods.push("Shift");
	const code = e.code ?? "";
	const key = /^Key[A-Z]$/.test(code)
		? code.slice(3).toLowerCase()
		: /^Digit\d$/.test(code)
			? code.slice(5)
			: code === "Period"
				? "."
				: code === "Comma"
					? ","
					: code === "Slash"
						? "/"
						: e.key;
	return norm({ mods, key });
};

/** The double tap that opens Jet: a modifier tapped twice alone, or none. */
export type TapKey = "Shift" | "Control" | "Alt" | "Meta" | "off";

export const TAP_KEYS: readonly TapKey[] = ["Shift", "Control", "Alt", "Meta", "off"];

/** The choices of double tap, as this platform names the keys. */
export const tapKeyNames = (): ReadonlyArray<readonly [TapKey, string]> =>
	mac
		? [
				["Shift", "⇧ Shift"],
				["Control", "⌃ Control"],
				["Alt", "⌥ Option"],
				["Meta", "⌘ Command"],
				["off", "Off"],
			]
		: [
				["Shift", "Shift"],
				["Control", "Ctrl"],
				["Alt", "Alt"],
				["Meta", "Windows key"],
				["off", "Off"],
			];

/** The double tap as the hints write it (⇧⇧), or null when it is off. */
export const tapLabel = (k: TapKey): string | null => {
	if (k === "off") return null;
	if (mac) return { Shift: "⇧⇧", Control: "⌃⌃", Alt: "⌥⌥", Meta: "⌘⌘" }[k];
	return { Shift: "Shift Shift", Control: "Ctrl Ctrl", Alt: "Alt Alt", Meta: "Win Win" }[k];
};
