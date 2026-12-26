/**
 * Either-or chips, pure: an or-group the search's text reads as (`#home or budget`, `(invoice or receipt)`), as the
 * search runs it. Each choice is words, filters, or both; a note may have any of them.
 */
import { choiceFilters, choiceWords, type Filter } from "./filter";

/** An either-or chip. */
export type EitherChip = Extract<Filter, { kind: "either" }>;

/** Whether a chip narrows the search as a filter does: any filter, or an either-or chip of filters only. */
export const narrows = (f: Filter): boolean => f.kind !== "either" || f.choices.every((c) => !choiceWords(c));

/**
 * The filters as notes are kept by them: several `kind:` (or `ext:`) keep what any of them keeps, as the files
 * do, so for notes each group is one filter: the one that keeps notes (`note`, `md`) when there is one.
 */
export const oneKindEach = (filters: readonly Filter[]): Filter[] => {
	const kind = filters.find((f) => f.kind === "kind" && f.value === "note") ?? filters.find((f) => f.kind === "kind");
	const ext = filters.find((f) => f.kind === "ext" && f.value === "md") ?? filters.find((f) => f.kind === "ext");
	return filters.filter((f) => (f.kind !== "kind" || f === kind) && (f.kind !== "ext" || f === ext));
};

/** An either-or chip with a word among its choices: the index answers it, so it cannot narrow the search first. */
export const hasWords = (f: Filter): f is EitherChip => f.kind === "either" && f.choices.some((c) => !!choiceWords(c));

/** The notes in every set, the smallest walked. */
const allOf = (sets: ReadonlyArray<ReadonlySet<string>>): ReadonlySet<string> => {
	if (sets.length === 1) return sets[0] as ReadonlySet<string>;
	const [small, ...rest] = [...sets].sort((a, b) => a.size - b.size);
	const out = new Set<string>();
	for (const p of small ?? []) if (rest.every((r) => r.has(p))) out.add(p);
	return out;
};

/**
 * The either-or chips among the filters as the notes worker takes them: each choice as typed, or its filter's
 * notes (the worker keeps them to the scope and the other filters, as it does every note).
 */
export const wireChips = (
	filters: readonly Filter[],
	notes: (f: Filter) => ReadonlySet<string>,
): Array<Array<{ text?: string; paths?: string[] }>> =>
	filters.flatMap((f) =>
		f.kind === "either"
			? [
					f.choices.map((c) => {
						const words = choiceWords(c);
						const fs = choiceFilters(c);
						return {
							...(words ? { text: words } : {}),
							...(fs.length ? { paths: [...allOf(fs.map(notes))] } : {}),
						};
					}),
				]
			: [],
	);

/** The words of a chip's choices, as plain text (search by meaning reads them so). */
export const chipWords = (chips: readonly Filter[]): string =>
	chips.flatMap((f) => (f.kind === "either" ? f.choices.map(choiceWords).filter(Boolean) : [])).join(" ");
