/**
 * The pieces among the words, pure: filters, dates and scopes, read longest first over each run of words between
 * brackets (a piece never takes a bracket). A word is read whole: `#home#x` is a word, not a tag and text. What is
 * no piece is a word, or an `and`/`or` whose part is settled once every piece is known.
 */
import { bracketFilter, type Filter, keyFilter } from "../filters/filter";
import { whenText } from "../filters/dates";
import { datey, MAX_WORDS, readDateWords } from "./dates";
import { compact } from "../scopes/names";
import { explicitAt, explicitGrows, foldWord, nameAt, nameGrows, type ScopeName, type ScopeTable } from "./scopes";
import type { Raw } from "./tokens";
import type { Miss, Reading, Span, Suggestion, Token } from "./types";

export type PieceContext = { readonly known: (key: string) => boolean; readonly table: ScopeTable };

/** A tag as the box reads one: a letter in it, and the marks after it that end a sentence left out. */
const TAG = /^#((?=[\p{L}\p{N}_\-/]*[\p{L}_\-/])[\p{L}\p{N}_\-/]+)[,;.!?)]*$/u;
const BRACKETED = /^\[([^\]:\s][^\]:]*):([^\]]*)\]$/u;
const KEY_VALUE = /^([^\s:"[\]#@]+):("[^"]*"?|\[\[[^\]]*(?:\]\])?|\S*)$/u;
const DATE_KEY = /^(edited|created):/iu;
const DATE_GLUED = /^date[<>]/iu;
const EXPLICIT = /^(?:in:|@)/iu;
/** A key and its colon, nothing after it. */
const BARE_KEY = /^([^\s:"[\]#@()]+):$/u;
/** `date:` and the word after it, glued. */
const DATE_COLON = /^date:(\S+)$/iu;

/** The words after `date` that make it a date filter, whatever follows them. */
const DATE_LEADS = new Set(["before", "after", "over", "since", "past", "between"]);
/** The words after `date` that make it a near miss, when what follows reads once fixed. */
const NEAR_LEADS = new Set(["from", "until", "till", "older", "newer"]);
/** A date takes its key's word and at most this many more. */
const DATE_WORDS = MAX_WORDS;
/** A scope's name waits for at most this many words typed after it. */
const MAX_GROW = 8;

/** A piece starting at a word: how many words it takes, and what it reads as. */
type Found = {
	n: number;
	read: Reading | Miss;
	head?: { n: number; read: Reading };
	/** A date's value words, as read. */
	date?: readonly string[];
	/**
	 * A scope's name: whether it may still be the start of a longer name while these words are typed after it (the
	 * last done once a space follows it).
	 */
	grows?: (more: readonly string[], done: boolean) => boolean;
};

const filter = (f: Filter): Reading => ({ t: "filter", filter: f });

/** A word a scope's name may take: not quoted, not left out. */
const nameable = (w: string): boolean => !w.startsWith('"') && !(w.length > 1 && w.startsWith("-"));

export const readPieces = (
	text: string,
	raws: readonly Raw[],
	ctx: PieceContext,
	open?: Span,
): { tokens: Token[]; suggest: Suggestion[] } => {
	const n = raws.length;
	const words: string[] = [];
	for (const r of raws) words.push(r.t === "word" ? text.slice(r.from, r.to) : "");
	const table = ctx.table;
	const folded = table.byName.size ? words.map((w) => (w && nameable(w) ? foldWord(w) : "")) : null;
	const tokens: Token[] = [];
	const suggest: Suggestion[] = [];
	const end = (k: number): number => (raws[k] as Raw).to;
	const scopeRead = (scopes: readonly ScopeName[], how: "in" | "name"): Reading => {
		const one = scopes.length === 1 && table.shared.has(scopes[0] as ScopeName);
		return one ? { t: "scope", scopes, how, shared: true } : { t: "scope", scopes, how };
	};
	/** The words up to here are a Suggest scope's name offered: words, not pieces or joiners of their own. */
	let named = 0;

	/** A date's value from the word at `at` (its first word `first`, what follows the key), up to `stop`. */
	const date = (kind: "edited" | "created", lead: number, at: number, first: string, stop: number): Found => {
		const quoted = first.startsWith('"');
		const ws = quoted
			? [first.replace(/^"|"$/gu, "")]
			: [first, ...upToOwn(words, at + 1, Math.min(stop, at + DATE_WORDS))];
		const r = readDateWords(ws);
		const taken = at - lead + r.n;
		if (r.ok) {
			const head = r.shorter && {
				n: at - lead + r.shorter.n,
				read: filter({ kind, when: whenText(r.shorter.when) }),
			};
			return { n: taken, read: filter({ kind, when: whenText(r.when) }), ...(head ? { head } : {}), date: ws };
		}
		const valueFrom = end(at) - first.length;
		const fix = r.fix && { from: valueFrom, to: end(at + r.fix.n - 1), text: r.fix.text };
		return {
			n: taken,
			read: { t: "miss", of: "date", ...(fix ? { fix } : {}) },
			date: ws.slice(0, Math.max(1, r.n)),
		};
	};

	/**
	 * Whether the scope `in:value` or `@value` names, with the `n` words from `at` it took, may grow into a longer
	 * name as more is typed. A quoted value is closed: it never does.
	 */
	const explicitly =
		(value: string, at: number, n: number): Found["grows"] =>
		(more) => {
			if (value.startsWith('"')) return false;
			let key = compact(value);
			for (let k = at; k < at + n; k++) key += compact(words[k] as string);
			return explicitGrows(table, key, more);
		};

	/**
	 * A key and its colon alone (`edited:`, `status:`, `date:`), with a word after it: the spaces between are
	 * nothing, and the value is that word and what follows it, as if typed against the colon.
	 */
	const spaced = (i: number, stop: number): Found | null => {
		const bare = BARE_KEY.exec(words[i] as string);
		if (!bare || i + 1 >= stop) return null;
		const key = (bare[1] as string).toLowerCase();
		const next = words[i + 1] as string;
		if (!valueWord(next, ctx.known)) return null;
		if (key === "edited" || key === "created") return date(key, i, i + 1, next, stop);
		if (key === "date" && datedBy(next, words[i + 2], true)) return date("created", i, i + 1, next, stop);
		if (key === "in" && table.size) {
			const hit = explicitAt(table, next, words.slice(i + 2, stop));
			return hit
				? {
						n: 2 + hit.n,
						read: scopeRead(hit.scopes, "in"),
						grows: explicitly(next, i + 2, hit.n),
					}
				: { n: 2, read: { t: "miss", of: "scope" } };
		}
		const f = keyFilter(bare[1] as string, next, ctx.known);
		return f ? { n: 2, read: filter(f) } : null;
	};

	/** The piece starting at word `i`, in the run of words up to `stop`; null when it is a word. */
	const pieceAt = (i: number, stop: number): Found | null => {
		const w = words[i] as string;
		if (w.startsWith('"') || (w.length > 1 && w.startsWith("-"))) return null;
		const sp = spaced(i, stop);
		if (sp) return sp;
		const explicit = table.size ? EXPLICIT.exec(w) : null;
		if (explicit) {
			const value = w.slice(explicit[0].length);
			const hit = explicitAt(table, value, words.slice(i + 1, stop));
			return hit
				? {
						n: 1 + hit.n,
						read: scopeRead(hit.scopes, "in"),
						grows: explicitly(value, i + 1, hit.n),
					}
				: { n: 1, read: { t: "miss", of: "scope" } };
		}
		if (folded) {
			const hit = nameAt(table, folded, i, stop);
			const autos = hit?.scopes.filter((s) => s.mode === "auto");
			if (hit && autos?.length) {
				const name = folded.slice(i, i + hit.n).join(" ");
				return {
					n: hit.n,
					read: scopeRead(autos, "name"),
					grows: (more, done) => nameGrows(table, name, more.map(foldWord), done),
				};
			}
			const offered = hit?.scopes.filter((s) => s.mode === "suggest");
			// The longest name starting here wins, as it does for an Auto scope's: its words are the name's.
			if (hit && offered?.length) {
				suggest.push({ from: (raws[i] as Raw).from, to: end(i + hit.n - 1), scopes: offered });
				named = i + hit.n;
				return null;
			}
		}
		const key = DATE_KEY.exec(w);
		if (key)
			return date((key[1] as string).toLowerCase() as "edited" | "created", i, i, w.slice(key[0].length), stop);
		if (DATE_GLUED.test(w)) return date("created", i, i, w.slice(4), stop);
		// `date:past 3 weeks`: a date's words after `date:` make it a date, as after `date`; any other value is the
		// property's.
		const dated = DATE_COLON.exec(w);
		if (dated && datedBy(dated[1] as string, i + 1 < stop ? words[i + 1] : undefined, true))
			return date("created", i, i, w.slice(5), stop);
		if (w.toLowerCase() === "date" && i + 1 < stop) {
			const by = datedBy(words[i + 1] as string, i + 2 < stop ? words[i + 2] : undefined, false);
			if (by === "date") return date("created", i, i + 1, words[i + 1] as string, stop);
			if (by === "near") {
				const d = date("created", i, i + 1, words[i + 1] as string, stop);
				return d.read.t !== "miss" || d.read.fix ? d : null;
			}
		}
		const b = BRACKETED.exec(w);
		if (b) {
			const f = bracketFilter(b[1] as string, b[2] as string);
			return f ? { n: 1, read: filter(f) } : null;
		}
		const tag = TAG.exec(w);
		if (tag) return { n: 1, read: filter({ kind: "tag", tag: `#${tag[1] as string}` }) };
		const kv = KEY_VALUE.exec(w);
		if (kv && kv[2]) {
			const f = keyFilter(kv[1] as string, kv[2], ctx.known);
			return f ? { n: 1, read: filter(f) } : null;
		}
		return null;
	};

	let stop = 0;
	for (let i = 0; i < n;) {
		const r = raws[i] as Raw;
		if (r.t !== "word") {
			tokens.push({ t: r.t, from: r.from, to: r.to, depth: 0 });
			i++;
			continue;
		}
		if (stop <= i) for (stop = i; stop < n && (raws[stop] as Raw).t === "word";) stop++;
		const p = i < named ? null : pieceAt(i, stop);
		if (!p) {
			const w = words[i] as string;
			const op = w.length <= 3 && i >= named ? w.toLowerCase() : "";
			if (op === "and" || op === "or")
				tokens.push({ t: "join", op, state: "dangling", from: r.from, to: r.to, depth: 0 });
			else tokens.push({ t: "word", text: w, from: r.from, to: r.to, depth: 0 });
			i++;
			continue;
		}
		let last = i + p.n - 1;
		let finished = !touches(open, r.from, end(last));
		// A date that does not read yet is still being typed while each of its words and each word typed after it,
		// up to the caret, may still be part of a date (`past`, then `3 weeks`; `14 Jan`, then `2026`; `from 3
		// weeks`, then `ago`): those words are its own. A near miss's fix is offered while it waits.
		if (open && p.date && p.read.t === "miss" && p.date.every(mayDate)) {
			let j = last;
			while (
				j + 1 < stop &&
				j + 1 <= i + DATE_WORDS &&
				(raws[j + 1] as Raw).from < open.to &&
				mayDate(words[j + 1] as string)
			)
				j++;
			if (touches(open, r.from, end(j)) || onlySpaces(text, end(j), open.from)) {
				last = j;
				finished = false;
			}
		}
		// A scope's name waits while the words typed after it, up to the caret, may still make a longer name
		// (`cobalt re` for Cobalt Research, `@cobalt res`): those words are its own until they cannot.
		if (open && finished && p.grows) {
			let j = last;
			while (j + 1 < stop && j < last + MAX_GROW && (raws[j + 1] as Raw).from < open.to) j++;
			const more = words.slice(last + 1, j + 1);
			const done = onlySpaces(text, end(j), open.from);
			const at = j > last ? touches(open, (raws[last + 1] as Raw).from, end(j)) || done : done;
			if (at && more.every(nameable) && p.grows(more, done)) {
				last = j;
				finished = false;
			}
		}
		const head = !finished && p.head ? { to: end(i + p.head.n - 1), read: p.head.read } : undefined;
		tokens.push({
			t: "piece",
			read: p.read,
			finished,
			...(head ? { head } : {}),
			from: r.from,
			to: end(last),
			depth: 0,
		});
		i = last + 1;
	}
	return { tokens, suggest };
};

/** A word that starts a piece of its own: a key and its colon, a tag, a scope, a bracketed filter, a link, a phrase. */
const OWN = /^(?:[#@"[]|-\p{L}|[^\s:"[\]#@()]+:)/u;

/** The words from `from` up to `to`, cut at the first that starts a piece of its own: a date never takes one. */
const upToOwn = (words: readonly string[], from: number, to: number): string[] => {
	const out: string[] = [];
	for (let k = from; k < to && !OWN.test(words[k] as string); k++) out.push(words[k] as string);
	return out;
};

/** A word that may still be part of a date as it is typed, a `<` or `>` before it or not. */
const mayDate = (w: string): boolean => !w || datey(w.replace(/^[<>]/u, ""));

/**
 * Whether the word after `date` makes it a date, and the word after that: a date's first words always do (`past`,
 * `after`…), and `up` before `to`. After `date:`, with its colon, so do `up` alone and the near misses' words
 * (`from`, `until`, `in`…), which then read as a date or a miss, never as the property's value; after the plain
 * word `date`, a near miss's words are only offered (`in` not at all: `date in Lisbon` is words).
 */
const datedBy = (lead: string, after: string | undefined, colon: boolean): "date" | "near" | null => {
	const l = lead.toLowerCase();
	if (DATE_LEADS.has(l)) return "date";
	if (l === "up") return colon || after?.toLowerCase() === "to" ? "date" : null;
	if (NEAR_LEADS.has(l)) return colon ? "date" : "near";
	if (l === "in" && colon) return "date";
	return null;
};

/** Whether the span being typed is in a piece or at its end (not just before it). */
const touches = (open: Span | undefined, from: number, to: number): boolean =>
	!!open && open.to > from && open.from <= to;

/** A word that may be a key's value after its colon and spaces: not a filter, tag, scope or joiner itself. */
const valueWord = (w: string, known: (key: string) => boolean): boolean => {
	if (w.startsWith('"')) return true;
	if (/^(?:[#@]|-\p{L})/u.test(w)) return false;
	const key = /^([^\s:"[\]#@()]+):/u.exec(w);
	if (key && (FILTER_KEYS.has((key[1] as string).toLowerCase()) || known(key[1] as string))) return false;
	const l = w.toLowerCase();
	return l !== "and" && l !== "or";
};

/** The keys the box reads besides your notes' property keys. */
const FILTER_KEYS = new Set(["edited", "created", "date", "in"]);

/** Whether the text from `from` to `to` is spaces only (and not empty of them: the caret is past the piece). */
const onlySpaces = (text: string, from: number, to: number): boolean => {
	if (to <= from) return false;
	for (let i = from; i < to; i++) if (!/\s/u.test(text[i] as string)) return false;
	return true;
};
