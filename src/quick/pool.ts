/**
 * The quick actions: the icons on the result row under the pointer, picked in four slots from a fixed
 * list. Each one is a ⌘K action of the row (by its id), so nothing is done twice. Pure.
 */

export type QuickId =
	| "background"
	| "other"
	| "split"
	| "window"
	| "pin"
	| "lower"
	| "bookmark"
	| "move"
	| "insert"
	| "copy-link"
	| "copy-url"
	| "copy-path"
	| "explain"
	| "backlinks"
	| "in-note"
	| "reveal";

export type QuickGroup = "Open" | "Organise" | "Copy and insert" | "Look";

/**
 * One choice: the ⌘K action it runs (`lower` is the Rank lower actions, as a menu), its name in the
 * settings, its icon. `notesOnly`: a file's row has no such action; `copies`: its tooltip says Copied after.
 */
export type QuickAction = {
	id: QuickId;
	label: string;
	icon: string;
	group: QuickGroup;
	notesOnly?: true;
	copies?: true;
};

/** Open is left out (a click on the row opens it), and so are Create and Never index (too easy to click by accident). */
export const QUICK_POOL: readonly QuickAction[] = [
	{ id: "background", label: "Open in background", icon: "square-arrow-down-right", group: "Open" },
	{ id: "other", label: "Open in new tab", icon: "app-window", group: "Open" },
	{ id: "split", label: "Open to the right", icon: "columns-2", group: "Open" },
	{ id: "window", label: "Open in a new window", icon: "picture-in-picture-2", group: "Open" },
	{ id: "pin", label: "Pin / Unpin", icon: "pin", group: "Organise" },
	{ id: "lower", label: "Rank lower", icon: "arrow-down-to-line", group: "Organise" },
	{ id: "bookmark", label: "Bookmark", icon: "bookmark", group: "Organise", notesOnly: true },
	{ id: "move", label: "Move to scope or folder…", icon: "folder-input", group: "Organise", notesOnly: true },
	{
		id: "insert",
		label: "Insert link at cursor",
		icon: "text-cursor-input",
		group: "Copy and insert",
		notesOnly: true,
	},
	{ id: "copy-link", label: "Copy wikilink", icon: "link", group: "Copy and insert", copies: true },
	{
		id: "copy-url",
		label: "Copy obsidian:// URL",
		icon: "link-2",
		group: "Copy and insert",
		notesOnly: true,
		copies: true,
	},
	{ id: "copy-path", label: "Copy file path", icon: "copy", group: "Copy and insert", copies: true },
	{ id: "explain", label: "Explain this result", icon: "circle-help", group: "Look" },
	{ id: "backlinks", label: "Show backlinks", icon: "links-coming-in", group: "Look", notesOnly: true },
	{ id: "in-note", label: "Search in this note", icon: "file-search", group: "Look", notesOnly: true },
	{ id: "reveal", label: "Reveal in file explorer", icon: "folder-open", group: "Look" },
];

const BY_ID = new Map(QUICK_POOL.map((a) => [a.id, a] as const));

export const quickOf = (id: string): QuickAction | undefined => BY_ID.get(id as QuickId);

/** How many slots the bar has. */
export const SLOTS = 4;

/** Jet's defaults, slot by slot. A slot never changed follows them, so a later default reaches it. */
export const QUICK_DEFAULTS: ReadonlyArray<QuickId | null> = ["background", "pin", null, null];

/** The actions ⋯ suggests when they are not on the bar, in this order (as in ⌘K). */
export const SUGGESTED: readonly QuickId[] = ["background", "window", "pin", "lower"];

/** Slots as saved: an action's id, "none" for an empty slot you chose, null for Jet's default. */
export const validSlots = (raw: unknown): Array<string | null> =>
	Array.from({ length: SLOTS }, (_, i) => {
		const v: unknown = Array.isArray(raw) ? raw[i] : null;
		return typeof v === "string" && (v === "none" || BY_ID.has(v as QuickId)) ? v : null;
	});

/**
 * The action in each slot: what you saved, else Jet's default. An action is in one slot only: a default
 * that repeats an action you put in another slot leaves its own slot empty.
 */
export const resolveSlots = (saved: ReadonlyArray<string | null>): Array<QuickId | null> => {
	const chosen = new Set(saved.filter((s): s is QuickId => s !== null && s !== "none"));
	return Array.from({ length: SLOTS }, (_, i) => {
		const s = saved[i] ?? null;
		if (s === "none") return null;
		if (s !== null) return BY_ID.has(s as QuickId) ? (s as QuickId) : null;
		const d = QUICK_DEFAULTS[i] ?? null;
		return d && !chosen.has(d) ? d : null;
	});
};

/** Slots as resolved, saved back: Jet's default where a slot holds it, "none" for an empty one. */
const saved = (slots: ReadonlyArray<QuickId | null>): Array<string | null> =>
	slots.map((x, i) => (x === (QUICK_DEFAULTS[i] ?? null) ? null : (x ?? "none")));

/**
 * `pick` (null: None) put in `slot`. An action is in one slot only: one already in another slot leaves
 * that slot empty (a slot's menu offers only the actions in no other slot). A slot set back to its
 * default follows Jet's defaults again.
 */
export const pickSlot = (
	slots: ReadonlyArray<string | null>,
	slot: number,
	pick: QuickId | null,
): Array<string | null> => {
	const next = resolveSlots(slots).map((x, i) => (i !== slot && x === pick ? null : x));
	next[slot] = pick;
	return saved(next);
};

/** The slot at `from` moved to `to`, the others closing up around it, as a drag, ↑ ↓ or the moves on its handle do. */
export const moveSlot = (slots: ReadonlyArray<string | null>, from: number, to: number): Array<string | null> => {
	if (from === to || from < 0 || to < 0 || from >= SLOTS || to >= SLOTS) return [...slots];
	const next = resolveSlots(slots);
	const [x] = next.splice(from, 1);
	next.splice(to, 0, x ?? null);
	return saved(next);
};

/** The actions a slot's menu offers: its own and those in no other slot. */
export const freeFor = (slots: ReadonlyArray<QuickId | null>, slot: number): QuickId[] =>
	QUICK_POOL.filter((a) => !slots.some((x, i) => i !== slot && x === a.id)).map((a) => a.id);

/** ⋯'s short menu: the suggested actions not on the bar, in their order (a new window only where there is one). */
export const shortMenu = (onBar: readonly QuickId[], window = true): QuickId[] =>
	SUGGESTED.filter((id) => !onBar.includes(id) && (window || id !== "window"));
