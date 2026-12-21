/**
 * The notes of the chips' choices, worked out on the main thread as the filters' are: a choice keeps the notes
 * every one of its filters and scopes keeps (a scope piece that names several scopes, any of them). A chip with
 * words goes to the worker beside the text, each choice as its words and those notes' paths; a chip of notes alone
 * never does: its notes are any of its choices', and they narrow the search here. Pure: the notes come from the
 * lookups given.
 */
import type { Filter } from "../filters/filter";
import { unionOf } from "../scopes/where";
import type { EitherWire } from "../worker/protocol";
import { type Chip, type HostChoice, notesOnly } from "./normal";

export type NoteLookups = {
	/** The notes a filter keeps (`FilterSets.notes`). */
	notes: (f: Filter) => ReadonlySet<string>;
	/** A scope's members, by its id. */
	members: (id: string) => ReadonlySet<string>;
};

/** The notes in all the sets, the smallest walked. */
const intersect = (sets: ReadonlyArray<ReadonlySet<string>>): ReadonlySet<string> => {
	if (sets.length === 1) return sets[0] as ReadonlySet<string>;
	const [small, ...rest] = [...sets].sort((a, b) => a.size - b.size);
	const out = new Set<string>();
	for (const p of small ?? []) if (rest.every((s) => s.has(p))) out.add(p);
	return out;
};

/** The notes a choice keeps to: every filter's and scope's; null when it has none (words alone). */
export const choiceNotes = (
	c: HostChoice,
	look: NoteLookups,
	filterNotes: (f: Filter) => ReadonlySet<string> = look.notes,
): ReadonlySet<string> | null => {
	if (!c.filters.length && !c.scopes.length) return null;
	return intersect([
		...c.filters.map(filterNotes),
		...c.scopes.map((s) =>
			unionOf(
				s.map((x) => x.id),
				look.members,
			),
		),
	]);
};

/**
 * The chips as the search takes them: `either`, the chips with words, as the worker takes them; `narrow`, for each
 * chip of notes alone, the notes it keeps. Each filter's notes are asked for once.
 */
export const chipWire = (
	chips: readonly Chip[],
	look: NoteLookups,
): { either: EitherWire; narrow: Array<ReadonlySet<string>> } => {
	const seen = new Map<Filter, ReadonlySet<string>>();
	const filterNotes = (f: Filter): ReadonlySet<string> => {
		let s = seen.get(f);
		if (!s) seen.set(f, (s = look.notes(f)));
		return s;
	};
	const either: EitherWire = [];
	const narrow: Array<ReadonlySet<string>> = [];
	for (const chip of chips) {
		if (notesOnly(chip)) {
			const any = new Set<string>();
			for (const c of chip) for (const p of choiceNotes(c, look, filterNotes) ?? []) any.add(p);
			narrow.push(any);
			continue;
		}
		either.push(
			chip.map((c) => {
				const notes = choiceNotes(c, look, filterNotes);
				return {
					...(c.words.length ? { text: c.words.join(" ") } : {}),
					...(notes ? { paths: [...notes] } : {}),
				};
			}),
		);
	}
	return { either, narrow };
};
