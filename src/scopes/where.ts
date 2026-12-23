/**
 * Where a search runs: one scope's id, or several when you added a second scope beside the first; the notes in
 * any of them, or (`{ all }`) only the notes in every one of them. Pure.
 */
export type Where = string | readonly string[] | { readonly all: readonly string[] };

/** The scope ids, first added first (none: everywhere). */
export const whereIds = (w: Where | undefined): string[] =>
	w === undefined ? [] : typeof w === "string" ? [w] : "all" in w ? [...w.all] : [...w];

/** Whether a note must be in every scope (several scopes joined by "and"). */
export const whereAll = (w: Where | undefined): boolean =>
	w !== undefined && typeof w !== "string" && "all" in w && w.all.length > 1;

/** The notes in any of the scopes (one scope: its own set, not copied). */
export const unionOf = (
	ids: readonly string[],
	membersOf: (id: string) => ReadonlySet<string>,
): ReadonlySet<string> => {
	if (ids.length === 1) return membersOf(ids[0] as string);
	const out = new Set<string>();
	for (const id of ids) for (const p of membersOf(id)) out.add(p);
	return out;
};

/** The notes a search in `w` covers: any of its scopes, or every one of them. */
export const notesIn = (w: Where, membersOf: (id: string) => ReadonlySet<string>): ReadonlySet<string> => {
	const ids = whereIds(w);
	if (!whereAll(w)) return unionOf(ids, membersOf);
	const [first, ...rest] = ids.map(membersOf);
	return new Set([...(first ?? [])].filter((p) => rest.every((r) => r.has(p))));
};

/** Whether a scope's notes hold one the vault still has (stops at the first): its last note may just be deleted. */
export const holdsNote = (notes: ReadonlySet<string>, exists: (path: string) => boolean): boolean => {
	for (const p of notes) if (exists(p)) return true;
	return false;
};

/** Several names as the window says them: "A or B", "A, B or C"; "A and B" for notes in all of them. */
export const joinNames = (names: readonly string[], all = false): string =>
	names.length < 2
		? (names[0] ?? "")
		: `${names.slice(0, -1).join(", ")} ${all ? "and" : "or"} ${names.at(-1) ?? ""}`;

/** A sentence in pieces: Jet's own words, and the names it holds, kept apart so the window can mark the names. */
export type Said = Array<string | { name: string }>;

/**
 * The scopes of an "and" join deleted since the search was set (no longer `named`), each counted once. None for
 * a join by "or" or a single scope, where a scope gone is left out, nor when none is left to name.
 */
export const goneFrom = (w: Where | undefined, named: (id: string) => boolean): number => {
	if (!whereAll(w)) return 0;
	const ids = new Set(whereIds(w));
	const gone = [...ids].filter((id) => !named(id)).length;
	return gone < ids.size ? gone : 0;
};

/** Scopes deleted since the search was set, as Jet says them after the names: "a deleted scope". */
export const deletedSaid = (gone: number): string => (gone === 1 ? "a deleted scope" : `${gone} deleted scopes`);

/**
 * A search in scopes that hold no note, said as the window names them: "Woodworking holds no note", "no note is in
 * Woodworking or Pottery", "no note is in both Atlas and Cobalt" for notes in all of them. With `start`, first in a
 * sentence: Jet's own words take a capital, a scope's name is kept as it is written. No name: the chosen scope.
 * Scopes joined by "and" that were deleted meanwhile (`gone`, from `goneFrom`) are said after the names, as no
 * note is in them: "no note is in both Atlas and a deleted scope".
 */
export const noneHeldSaid = (names: readonly string[], all = false, start = false, gone = 0): Said => {
	const items: Said = [...names.map((name) => ({ name })), ...(gone ? [deletedSaid(gone)] : [])];
	const first = items[0];
	if (items.length < 2) return [first ?? `${start ? "T" : "t"}he chosen scope`, " holds no note"];
	const out: Said = [
		`${start ? "N" : "n"}o note is in ${all ? (names.length + gone === 2 ? "both " : "all of ") : ""}`,
	];
	items.forEach((p, i) => {
		if (i) out.push(i === items.length - 1 ? ` ${all ? "and" : "or"} ` : ", ");
		out.push(p);
	});
	return out;
};

/** The same, as one string. */
export const noneHeld = (names: readonly string[], all = false, start = false, gone = 0): string =>
	noneHeldSaid(names, all, start, gone)
		.map((p) => (typeof p === "string" ? p : p.name))
		.join("");

/** As the worker takes it: the scope or scopes (a message, so no read-only array), and the join. */
export const wireScope = (w: Where | undefined): { scope?: string | string[]; scopeAll?: true } => {
	if (w === undefined) return {};
	if (typeof w === "string") return { scope: w };
	const ids = whereIds(w);
	return whereAll(w) ? { scope: ids, scopeAll: true } : { scope: ids };
};
