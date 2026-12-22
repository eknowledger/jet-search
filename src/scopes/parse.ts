/**
 * Typing a scope, pure. A scope's name or alias anywhere
 * in the text, with other words around it, is a suggestion: the results stay unscoped until Tab. The
 * name alone is a normal search with a hint. `in:name` and `@name` anywhere apply the scope, whatever
 * its mode; so does the start of one scope's name or alias (`@cob`). Names match folded (case, accents, `-` `_` `.` as spaces), longest first; quoted words never.
 */
import type { Scope } from "./model";
import { compact, fold } from "./names";

export type Parsed = {
	/** The text to search for: the input, without an explicit `in:` / `@` form. */
	text: string;
	/** Applied by `in:name` or `@name`. */
	applied?: Scope;
	/** Every scope the explicit form names, when several share the name (the host picks the biggest). */
	appliedAll?: Scope[];
	/**
	 * The explicit form is finished: quoted, or a space follows it. While `@cob` is still being typed
	 * it may already name a scope by an alias; the modal waits for the space.
	 */
	complete?: boolean;
	/**
	 * The scopes whose name is in the text (whole words, anywhere outside quotes), the name as typed,
	 * where it starts, and the text without it.
	 */
	suggest?: { scopes: Scope[]; name: string; rest: string; at: number };
	/** The text is a scope's name alone. */
	hint?: Scope;
	/** Every scope of that name, when several share it. */
	hintAll?: Scope[];
	/**
	 * `and` or `or` right before the name (or `in:` form), at the start of the text: the search is to keep the
	 * notes in all the scopes, or in any of them. `from`, `to`: where the word is. The suggestion's rest and the
	 * applied form's text go without it.
	 */
	joined?: { op: Join; from: number; to: number };
	/**
	 * Two names with a joining word between them (`Health and Half Marathon`): both, joined so. `lead`: only a
	 * joining word is before them (`or Health and Half Marathon`); `rest` keeps it, as a word.
	 */
	pair?: {
		first: Scope[];
		second: Scope[];
		op: Join;
		from: number;
		to: number;
		opAt: [number, number];
		rest: string;
		lead?: true;
	};
};

/** How several scopes join: notes in all of them (`and`), or in any (`or`). */
export type Join = "and" | "or";

/** Only a joining word (and the spaces around it) before a name. */
const LEAD_OP = /^(\s*)(and|or)\s+$/iu;
const leadOp = (before: string): { op: Join; from: number; to: number } | null => {
	const m = LEAD_OP.exec(before);
	if (!m) return null;
	const from = m[1]?.length ?? 0;
	return { op: (m[2] ?? "").toLowerCase() as Join, from, to: from + (m[2]?.length ?? 0) };
};
/** A joining word alone after a name: the next name is still to come. */
const TRAIL_OP = /^\s+(?:and|or)\s*$/iu;

/** Words in a name: the longest name tried first is this long. */
const MAX_NAME_WORDS = 8;
/** `in:word`, `in:"two words"`, `@word`, `@"two words"` at the start of a word (every one in the text). */
const EXPLICIT_ALL = /(^|\s)(?:in:|@)(?:"([^"]+)"|(\S+))/giu;

const typed = (s: Scope): boolean => s.mode !== "in-only";

/**
 * Folded name → the typed scopes of that name. Kept while the names and modes stay the same (settings
 * edit scopes in place, so the list itself is no key); checking that costs a join, not 100 folds.
 */
let table: { key: string; byName: Map<string, Scope[]> } | null = null;
const namesOf = (scopes: readonly Scope[]): Map<string, Scope[]> => {
	const key = scopes
		.map((s) => `${s.id}\u0001${s.mode}\u0001${s.name}\u0001${s.aliases.join("\u0002")}`)
		.join("\u0003");
	if (table?.key === key) return table.byName;
	const byName = new Map<string, Scope[]>();
	for (const s of scopes)
		if (typed(s))
			// A numbers-only alias ("2" from "2.Projects") is for in:/@ only: anywhere, it is just a number.
			for (const n of new Set([s.name, ...s.aliases.filter((a) => !/^\d+$/.test(a.trim()))].map(fold)))
				if (n) byName.set(n, [...(byName.get(n) ?? []), s]);
	table = { key, byName };
	return byName;
};

/** A name as the explicit forms match it: folded, no spaces, no quotes (`The "Big" Plan` → thebigplan). */
const key = (n: string): string => compact(n.replace(/"/g, ""));
/** What an explicit form may name: the name, an alias, or "Name Kind" for scopes that share a name. */
const explicitNames = (x: Scope): string[] => [x.name, ...x.aliases, `${x.name} ${x.kind}`].map(key);

/**
 * `in:` / `@` forms, every one in the text until one names a scope: quoted, or the
 * longest run of words naming one exactly (`@Amber Studio plugin`), or the start of exactly one name
 * or alias (`@cob`). A name several scopes share gives all of them (the host picks the biggest).
 */
const explicitForm = (input: string, scopes: readonly Scope[]): Parsed | null => {
	for (const m of input.matchAll(EXPLICIT_ALL)) {
		const at = m.index ?? 0;
		const firstEnd = at + m[0].length;
		const exact = (k: string): Scope[] => (k ? scopes.filter((x) => explicitNames(x).includes(k)) : []);
		let found: Scope[] = [];
		let end = firstEnd;
		if (m[2] !== undefined) found = exact(key(m[2]));
		else {
			// Unquoted: the longest run of the following words that names a scope exactly.
			const run: Array<{ text: string; end: number }> = [{ text: m[3] ?? "", end: firstEnd }];
			for (const w of input.slice(firstEnd).matchAll(/\s+(\S+)/gu)) {
				if (run.length >= MAX_NAME_WORDS) break;
				const last = run[run.length - 1] as { end: number };
				const word = w[1] ?? "";
				const wordAt = firstEnd + (w.index ?? 0) + w[0].length - word.length;
				if (input.slice(last.end, wordAt).trim()) break;
				run.push({ text: word, end: wordAt + word.length });
			}
			for (let k = run.length; k >= 1 && !found.length; k--) {
				const hit = exact(
					key(
						run
							.slice(0, k)
							.map((r) => r.text)
							.join(" "),
					),
				);
				if (hit.length) {
					found = hit;
					end = (run[k - 1] as { end: number }).end;
				}
			}
			if (!found.length) {
				const k = key(m[3] ?? "");
				const starts = k ? scopes.filter((x) => explicitNames(x).some((n) => n.startsWith(k))) : [];
				const named = new Set(starts.map((x) => compact(x.name)));
				// The start of one name (two scopes of one name count as one).
				if (named.size === 1) found = starts;
			}
		}
		if (!found.length) continue;
		const joined = leadOp(input.slice(0, at + (m[1]?.length ?? 0)));
		const text = joined ? input.slice(end) : `${input.slice(0, at)}${m[1] ?? ""}${input.slice(end)}`;
		const complete = m[2] !== undefined || /\s/u.test(input[end] ?? "");
		return {
			text: text.replace(/\s+/g, " ").trim(),
			applied: found[0],
			...(found.length > 1 ? { appliedAll: found } : {}),
			complete,
			...(joined ? { joined } : {}),
		};
	}
	return null;
};

export const parseScope = (input: string, scopes: readonly Scope[]): Parsed => {
	if (!scopes.length || !input.trim()) return { text: input };
	const explicit = explicitForm(input, scopes);
	if (explicit) return explicit;
	const byName = namesOf(scopes);
	// Words outside quotes, with where each starts and ends: a name is a run of whole words, anywhere.
	const words: Array<{ from: number; to: number }> = [];
	let quoted = false;
	for (const m of input.matchAll(/"|[^\s"]+/gu)) {
		if (m[0] === '"') quoted = !quoted;
		else if (!quoted) words.push({ from: m.index ?? 0, to: (m.index ?? 0) + m[0].length });
		// A quote ends the run: `"Cobalt" text` never joins `Cobalt` to what follows.
		else words.push({ from: -1, to: -1 });
	}
	/** The longest name starting at word `i`: how many words it takes, and its scopes. */
	const nameAt = (i: number): { k: number; from: number; to: number; scopes: Scope[] } | null => {
		for (let k = Math.min(words.length - i, MAX_NAME_WORDS); k >= 1; k--) {
			const a = words[i];
			const b = words[i + k - 1];
			if (!a || !b || a.from < 0 || words.slice(i, i + k).some((w) => w.from < 0)) continue;
			// Only whitespace between the words of a name.
			if (
				/[^\s]/u.test(
					words
						.slice(i, i + k - 1)
						.map((w, j) => input.slice(w.to, (words[i + j + 1] as { from: number }).from))
						.join(""),
				)
			)
				continue;
			const found = byName.get(fold(input.slice(a.from, b.to)));
			if (found) return { k, from: a.from, to: b.to, scopes: found };
		}
		return null;
	};
	const at = words.map((_, i) => nameAt(i));
	let best: { from: number; to: number; scopes: Scope[] } | null = null;
	// The longest name wins; between equals, the first.
	for (const x of at) if (x && (!best || x.to - x.from > best.to - best.from)) best = x;
	// Two names with one joining word between them, read left to right so a name that holds the word is whole.
	let pair: Parsed["pair"];
	for (let i = 0; i < words.length && !pair;) {
		const x = at[i];
		if (!x) {
			i++;
			continue;
		}
		const op = words[i + x.k];
		const y = at[i + x.k + 1];
		const opText = op && op.from >= 0 ? input.slice(op.from, op.to).toLowerCase() : "";
		if (
			op &&
			y &&
			(opText === "and" || opText === "or") &&
			!input.slice(x.to, op.from).trim() &&
			!input.slice(op.to, y.from).trim()
		) {
			const rest = `${input.slice(0, x.from)} ${input.slice(y.to)}`.replace(/\s+/g, " ").trim();
			pair = {
				first: x.scopes,
				second: y.scopes,
				op: opText,
				from: x.from,
				to: y.to,
				opAt: [op.from, op.to],
				rest,
				...(leadOp(input.slice(0, x.from)) ? { lead: true as const } : {}),
			};
		}
		i += x.k;
	}
	if (best) {
		// `Home and`: the name to join is still to come.
		if (TRAIL_OP.test(input.slice(best.to)) && !pair) return { text: input };
		const name = input.slice(best.from, best.to);
		const joined = leadOp(input.slice(0, best.from));
		const rest = (joined ? input.slice(best.to) : `${input.slice(0, best.from)} ${input.slice(best.to)}`)
			.replace(/\s+/g, " ")
			.trim();
		const extra = { ...(joined ? { joined } : {}), ...(pair ? { pair } : {}) };
		return rest || joined
			? { text: input, suggest: { scopes: best.scopes, name, rest, at: best.from }, ...extra }
			: {
					text: input,
					hint: best.scopes[0],
					...(best.scopes.length > 1 ? { hintAll: best.scopes } : {}),
					...extra,
				};
	}
	return { text: input };
};
