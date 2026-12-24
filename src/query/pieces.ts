/**
 * The pieces among the words, pure: filters, dates and scopes, read longest first over each run of words between
 * brackets (a piece never takes a bracket). A word is read whole: `#home#x` is a word, not a tag and text. What is
 * no piece is a word, or an `and`/`or` whose part is settled once every piece is known.
 */
import { bracketFilter, type Filter, keyFilter } from "../filters/filter";
import { whenText } from "../filters/dates";
import { datey, MAX_WORDS, readDateWords } from "./dates";
import { explicitAt, foldWord, nameAt, type ScopeTable } from "./scopes";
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

/** A piece starting at a word: how many words it takes, and what it reads as. */
type Found = {
	n: number;
	read: Reading | Miss;
	head?: { n: number; read: Reading };
	/** A date's value words, as read. */
	date?: readonly string[];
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

	/** A date's value from the word at `at` (its first word `first`, what follows the key), up to `stop`. */
	const date = (kind: "edited" | "created", lead: number, at: number, first: string, stop: number): Found => {
		const quoted = first.startsWith('"');
		const ws = quoted
			? [first.replace(/^"|"$/gu, "")]
			: [first, ...words.slice(at + 1, Math.min(stop, at + DATE_WORDS))];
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
		if (key === "date" && dateLead(i + 1, stop)) return date("created", i, i + 1, next, stop);
		if (key === "in" && table.size) {
			const hit = explicitAt(table, next, words.slice(i + 2, stop));
			return hit
				? { n: 2 + hit.n, read: { t: "scope", scopes: hit.scopes, how: "in" } }
				: { n: 2, read: { t: "miss", of: "scope" } };
		}
		const f = keyFilter(bare[1] as string, next, ctx.known);
		return f ? { n: 2, read: filter(f) } : null;
	};

	/** Whether the word at `at` starts a date's words after `date` (`past`, `after`, `up to`…). */
	const dateLead = (at: number, stop: number): boolean => {
		if (at >= stop) return false;
		const lead = (words[at] as string).toLowerCase();
		return DATE_LEADS.has(lead) || (lead === "up" && at + 1 < stop && words[at + 1]?.toLowerCase() === "to");
	};

	/** The piece starting at word `i`, in the run of words up to `stop`; null when it is a word. */
	const pieceAt = (i: number, stop: number): Found | null => {
		const w = words[i] as string;
		if (w.startsWith('"') || (w.length > 1 && w.startsWith("-"))) return null;
		const sp = spaced(i, stop);
		if (sp) return sp;
		const explicit = table.size ? EXPLICIT.exec(w) : null;
		if (explicit) {
			const hit = explicitAt(table, w.slice(explicit[0].length), words.slice(i + 1, stop));
			return hit
				? { n: 1 + hit.n, read: { t: "scope", scopes: hit.scopes, how: "in" } }
				: { n: 1, read: { t: "miss", of: "scope" } };
		}
		if (folded) {
			const hit = nameAt(table, folded, i, stop);
			const autos = hit?.scopes.filter((s) => s.mode === "auto");
			if (hit && autos?.length) return { n: hit.n, read: { t: "scope", scopes: autos, how: "name" } };
			const offered = hit?.scopes.filter((s) => s.mode === "suggest");
			const last = suggest.at(-1);
			if (hit && offered?.length && (!last || last.to <= (raws[i] as Raw).from))
				suggest.push({ from: (raws[i] as Raw).from, to: end(i + hit.n - 1), scopes: offered });
		}
		const key = DATE_KEY.exec(w);
		if (key)
			return date((key[1] as string).toLowerCase() as "edited" | "created", i, i, w.slice(key[0].length), stop);
		if (DATE_GLUED.test(w)) return date("created", i, i, w.slice(4), stop);
		// `date:past 3 weeks`: a date's words after `date:` make it a date, as after `date`; any other value is the
		// property's.
		const dated = DATE_COLON.exec(w);
		const lead = dated ? (dated[1] as string).toLowerCase() : "";
		if (dated && (DATE_LEADS.has(lead) || (lead === "up" && words[i + 1]?.toLowerCase() === "to")))
			return date("created", i, i, w.slice(5), stop);
		if (w.toLowerCase() === "date" && i + 1 < stop) {
			const next = (words[i + 1] as string).toLowerCase();
			const up = next === "up" && words[i + 2]?.toLowerCase() === "to";
			if (DATE_LEADS.has(next) || up) return date("created", i, i + 1, words[i + 1] as string, stop);
			if (NEAR_LEADS.has(next)) {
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
		const p = pieceAt(i, stop);
		if (!p) {
			const w = words[i] as string;
			const op = w.length <= 3 ? w.toLowerCase() : "";
			if (op === "and" || op === "or")
				tokens.push({ t: "join", op, state: "dangling", from: r.from, to: r.to, depth: 0 });
			else tokens.push({ t: "word", text: w, from: r.from, to: r.to, depth: 0 });
			i++;
			continue;
		}
		let last = i + p.n - 1;
		let finished = !touches(open, r.from, end(last));
		// A date miss with the caret just after it, past spaces only: its words may go on (`past`, then `3 weeks`).
		if (
			open &&
			p.date &&
			p.read.t === "miss" &&
			!p.read.fix &&
			finished &&
			onlySpaces(text, end(last), open.from) &&
			p.date.every((x) => !x || datey(x.replace(/^[<>]/u, "")))
		)
			finished = false;
		// A date miss being typed: the words typed after it that may still make it a date are part of it.
		if (open && p.date && p.read.t === "miss") {
			let j = last;
			while (
				j + 1 < stop &&
				j + 1 <= i + DATE_WORDS &&
				(raws[j + 1] as Raw).from < open.to &&
				datey(words[j + 1] as string)
			)
				j++;
			if (touches(open, r.from, end(j))) {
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
