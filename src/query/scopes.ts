/**
 * Scope names in the box, pure. A table is made once from the scopes (when they or their modes change), so a
 * keystroke only looks words up. A name anywhere is a run of whole words, matched folded (case, accents, `-` `_`
 * `.` as spaces), longest first; `in:` and `@` name a scope quoted, by the longest run of words naming one, or by
 * the start of exactly one name. These agree with how the box reads scopes today (`scopes/parse.ts`).
 */
import type { OwnMode, Scope } from "../scopes/model";
import { compact, fold } from "../scopes/names";

/** What the reader needs of a scope: its mode already resolved from the Scopes page's default. */
export type ScopeName = Pick<Scope, "id" | "name" | "aliases" | "kind"> & { mode: OwnMode };

export type ScopeTable = {
	/** Folded name or alias → the scopes typing it can mean (not in-only scopes). */
	readonly byName: ReadonlyMap<string, readonly ScopeName[]>;
	/** Every folded name's starts at a word's end ("research", "research and"): a longer name may follow. */
	readonly starts: ReadonlySet<string>;
	/** Each of those starts → the folded names it starts ("cobalt" → "cobalt research"). */
	readonly longer: ReadonlyMap<string, readonly string[]>;
	/** Name, alias or "Name Kind" with no spaces → the scopes `in:` and `@` can name with it. */
	readonly explicit: ReadonlyMap<string, readonly ScopeName[]>;
	/**
	 * The keys of `explicit` a name typed after `in:` waits for while it may grow into one: names and aliases, and
	 * "Name Kind" only where several scopes share the name (elsewhere the kind is never needed).
	 */
	readonly grows: ReadonlySet<string>;
	/** The scopes whose own name another scope has too: one of them alone is told apart by its kind. */
	readonly shared: ReadonlySet<ScopeName>;
	readonly size: number;
};

/** The most words a name anywhere takes. */
const MAX_NAME_WORDS = 8;

/** A printable ASCII word with no Notion id at its end: its fold is only case and separators. */
const PLAIN = /^[\x21-\x7e]{0,31}$/u;

/** A word folded as `fold` folds a name, without its Unicode passes for a plain ASCII word. */
export const foldWord = (w: string): string =>
	PLAIN.test(w)
		? w
				.toLowerCase()
				.replace(/[-_.]+/gu, " ")
				.trim()
		: fold(w);

const add = (map: Map<string, ScopeName[]>, key: string, s: ScopeName): void => {
	const list = map.get(key);
	if (!list) map.set(key, [s]);
	else if (!list.includes(s)) list.push(s);
};

export const scopeTable = (scopes: readonly ScopeName[]): ScopeTable => {
	const byName = new Map<string, ScopeName[]>();
	const starts = new Set<string>();
	const longer = new Map<string, string[]>();
	const explicit = new Map<string, ScopeName[]>();
	const grows = new Set<string>();
	// "Name Kind" for each scope, kept for a name several scopes share once all are read.
	const kinds = new Map<string, string[]>();
	for (const s of scopes) {
		const names = [s.name, ...s.aliases];
		for (const n of names) {
			const k = compact(n.replace(/"/g, ""));
			if (!k) continue;
			add(explicit, k, s);
			grows.add(k);
		}
		const kind = compact(`${s.name} ${s.kind}`.replace(/"/g, ""));
		if (kind) add(explicit, kind, s);
		if (s.kind) {
			const name = compact(s.name.replace(/"/g, ""));
			const list = kinds.get(name);
			if (list) list.push(kind);
			else kinds.set(name, [kind]);
		}
		if (s.mode === "in-only") continue;
		// A numbers-only alias ("2" from "2.Projects") is for in: and @ only: anywhere, it is just a number.
		for (const n of [s.name, ...s.aliases.filter((a) => !/^\d+$/u.test(a.trim()))]) {
			const f = fold(n);
			if (!f) continue;
			add(byName, f, s);
			const words = f.split(" ");
			for (let k = 1; k < words.length; k++) {
				const start = words.slice(0, k).join(" ");
				starts.add(start);
				const list = longer.get(start);
				if (!list) longer.set(start, [f]);
				else if (!list.includes(f)) list.push(f);
			}
		}
	}
	const shared = new Set<ScopeName>();
	for (const [name, list] of kinds) {
		const own = explicit.get(name)?.filter((x) => compact(x.name.replace(/"/g, "")) === name) ?? [];
		if (own.length < 2) continue;
		for (const k of list) grows.add(k);
		for (const x of own) shared.add(x);
	}
	return { byName, starts, longer, explicit, grows, shared, size: scopes.length };
};

/**
 * The longest name starting at `words[i]` (each folded; "" for a word no name can take, as a quoted one), within
 * `words[i, end)`: how many words it takes, and its scopes.
 */
export const nameAt = (
	table: ScopeTable,
	words: readonly string[],
	i: number,
	end: number,
): { n: number; scopes: readonly ScopeName[] } | null => {
	let phrase = words[i];
	if (!phrase) return null;
	let best: { n: number; scopes: readonly ScopeName[] } | null = null;
	const last = Math.min(end, i + MAX_NAME_WORDS);
	for (let k = i; ;) {
		const hit = table.byName.get(phrase);
		if (hit) best = { n: k - i + 1, scopes: hit };
		k++;
		const next = words[k];
		if (k >= last || !next || !table.starts.has(phrase)) break;
		phrase = `${phrase} ${next}`;
	}
	return best;
};

/**
 * The scope `in:value` or `@value` names, and how many of the words after it the name took. `follow`: the words
 * after it, as typed.
 */
export const explicitAt = (
	table: ScopeTable,
	value: string,
	follow: readonly string[],
): { n: number; scopes: readonly ScopeName[] } | null => {
	if (value.startsWith('"')) {
		const hit = table.explicit.get(compact(value.replace(/"/g, "")));
		return hit ? { n: 0, scopes: hit } : null;
	}
	const first = compact(value);
	if (!first) return null;
	// The longest run of words that names a scope exactly (`@Amber Studio plugin`).
	const keys = [first];
	for (const w of follow) {
		if (keys.length >= MAX_NAME_WORDS || w.startsWith('"')) break;
		keys.push(`${keys[keys.length - 1] as string}${compact(w)}`);
	}
	for (let k = keys.length - 1; k >= 0; k--) {
		const hit = table.explicit.get(keys[k] as string);
		if (hit) return { n: k, scopes: hit };
	}
	// The start of one name (scopes that share a name count as one).
	const found: ScopeName[] = [];
	let named: string | null = null;
	for (const [key, scopes] of table.explicit) {
		if (!key.startsWith(first)) continue;
		for (const s of scopes) {
			const n = compact(s.name);
			if (named !== null && n !== named) return null;
			named = n;
			if (!found.includes(s)) found.push(s);
		}
	}
	return found.length ? { n: 0, scopes: found } : null;
};

/**
 * Whether a name read anywhere (`name`, folded) may still be the start of a longer one while `more` is typed after
 * it: the words after it up to the caret, folded, the last maybe cut short; `done`: a space follows the last (none:
 * only spaces follow the name).
 */
export const nameGrows = (table: ScopeTable, name: string, more: readonly string[], done: boolean): boolean => {
	const longer = table.longer.get(name);
	if (!longer) return false;
	const typed = more.length ? `${name} ${more.join(" ")}${done ? " " : ""}` : `${name} `;
	return longer.some((n) => n.startsWith(typed));
};

/**
 * Whether the scope `in:` or `@` named by `key` (the value and the words it took, compact) may still be the start of
 * a longer name or alias, or of "Name Kind" for a name several scopes share, while `more` is typed after it (none:
 * only spaces follow it). Only a name matched whole can grow with nothing typed after it: the start of one name is
 * that name already.
 */
export const explicitGrows = (table: ScopeTable, key: string, more: readonly string[]): boolean => {
	if (!more.length && !table.explicit.has(key)) return false;
	const typed = key + more.map(compact).join("");
	for (const k of table.grows) if (k.length > typed.length && k.startsWith(typed)) return true;
	return false;
};
