/**
 * Filters: typed syntax and the filters bar are one
 * model. A filter is a piece of the text (`status:draft`, `#tag`, `path:5.Journal`, `edited:7d`,
 * `date>2026-01-01`, `links:[[X]]`, `has:link`, `[key:value]`) that keeps some notes; it becomes a chip
 * once finished (a space after it, a closing bracket or quote). `key:value` is a filter only for a key
 * your notes use, so `10:30` and `https://…` stay text. Pure: matching works on facts the Obsidian
 * side gathers from the metadata cache, with links already resolved.
 */
import type { NoteFacts } from "../scopes/members";
import { fold } from "../scopes/names";
import { type KindWant, parseExt, parseKind } from "../files/ui/kinds";
import { readWhen, type Span, spanOf, whenLabel } from "./dates";

export type Filter =
	| { kind: "prop"; key: string; value: string; target?: string }
	| { kind: "tag"; tag: string }
	| { kind: "path"; prefix: string }
	/** `edited:7d`: notes changed or made in the past 7 × 24 hours, as the box reads it. */
	| { kind: "edited" | "created"; days: number }
	/**
	 * `edited:last week`, `created:2026-01..2026-03`: notes changed or made then, by calendar day. `when` is the
	 * value as one word (`last-week`), read again on every search, so *today* and *last week* are never frozen.
	 */
	| { kind: "edited" | "created"; when: string }
	| { kind: "date"; op: "<" | ">"; date: string }
	| { kind: "links"; name: string; target?: string }
	| { kind: "haslink" }
	| { kind: "title" }
	/** `kind:pdf`, `kind:files`, `kind:note`: notes or files of one kind (the files index answers the files). */
	| { kind: "kind"; value: KindWant }
	/** `ext:docx`: files (or notes, `ext:md`) with one extension. */
	| { kind: "ext"; value: string }
	/**
	 * An either-or chip (`invoice or receipt`, `#home or budget`): notes with any of its choices. Made with ⇥
	 * from text with `or` between its terms; its words are searched as words, its filters keep their notes.
	 */
	| { kind: "either"; choices: Choice[] };

/**
 * One choice of an either-or chip: a word or a quoted phrase as typed (several words: all of them), a finished
 * filter, or several filters with words, all of which a note must have (`(#home tiles) or status:draft`).
 */
export type Choice = { text: string } | { filter: Filter } | { all: Filter[]; words?: string };

/**
 * Whether a saved value is a filter this version can draw and test: a kept filter from a
 * newer Jet on another device, or one missing its fields, is dropped at load instead of breaking the modal.
 */
export const validFilter = (x: unknown): x is Filter => {
	if (!x || typeof x !== "object") return false;
	const f = x as Record<string, unknown>;
	const str = (v: unknown): boolean => typeof v === "string" && v.length > 0;
	switch (f.kind) {
		case "prop":
			return (
				str(f.key) && typeof f.value === "string" && (f.target === undefined || typeof f.target === "string")
			);
		case "tag":
			return str(f.tag);
		case "path":
			return str(f.prefix);
		case "edited":
		case "created":
			if (f.when !== undefined) return typeof f.when === "string" && readWhen(f.when) !== null;
			return typeof f.days === "number" && Number.isFinite(f.days) && f.days > 0;
		case "date":
			return (f.op === "<" || f.op === ">") && typeof f.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(f.date);
		case "links":
			return str(f.name) && (f.target === undefined || typeof f.target === "string");
		case "haslink":
		case "title":
			return true;
		case "kind":
			return typeof f.value === "string" && parseKind(f.value) === f.value;
		case "ext":
			return typeof f.value === "string" && parseExt(f.value) === f.value;
		case "either":
			return (
				Array.isArray(f.choices) &&
				f.choices.length > 1 &&
				f.choices.every((c: unknown) => {
					if (!c || typeof c !== "object") return false;
					const x = c as Record<string, unknown>;
					if ("text" in x) return str(x.text);
					if ("all" in x)
						return (
							Array.isArray(x.all) &&
							x.all.length > 0 &&
							(x.words === undefined || str(x.words)) &&
							x.all.every((g: unknown) => {
								const h = g as Record<string, unknown> | null;
								return !!h && h.kind !== "either" && h.kind !== "title" && validFilter(h);
							})
						);
					const g = x.filter as Record<string, unknown> | undefined;
					return !!g && g.kind !== "either" && g.kind !== "title" && validFilter(g);
				})
			);
		default:
			return false;
	}
};

/** A date filter read in plain words. */
export type WhenFilter = Extract<Filter, { when: string }>;

export const isWhen = (f: Filter): f is WhenFilter => (f.kind === "edited" || f.kind === "created") && "when" in f;

/** The times a date filter keeps now (a saved value no longer read keeps nothing). */
export const whenSpan = (f: WhenFilter, now: number, weekStart: number): Span => {
	const w = readWhen(f.when);
	return w ? spanOf(w, now, weekStart) : { lo: Infinity, hi: -Infinity };
};

/** What filters need to know about a note, beyond scope facts. */
export type FilterFacts = NoteFacts & {
	mtime: number;
	ctime: number;
	/** Notes this one links to (resolved). */
	outgoing: readonly string[];
};

const DAY = 86_400_000;
const UNITS: Record<string, number> = { d: 1, w: 7, m: 30, y: 365 };
/** Keys the syntax gives a meaning of its own (any property key counts too, when your notes use it). */
const BUILT_IN = new Set(["tag", "tags", "path", "edited", "created", "links", "has", "title"]);

export type Found = { filter: Filter; from: number; to: number; complete: boolean };

/** One piece of the text as a filter, or null (it stays text). */
const filterOf = (key: string, value: string, known: (key: string) => boolean): Filter | null => {
	const k = key.toLowerCase();
	// A quoted value is the text inside the quotes, for every key (`path:"Daily Notes"`).
	const v = value
		.trim()
		.replace(/^"(.*)"$/u, "$1")
		.trim();
	if (!v) return null;
	// `tags:work` is the tag, inline ones and nested ones too.
	if (k === "tag" || k === "tags") return { kind: "tag", tag: v.startsWith("#") ? v : `#${v}` };
	if (k === "path") return { kind: "path", prefix: v.replace(/\/+$/, "") };
	if (k === "edited" || k === "created") {
		const m = /^(\d+)\s*([dwmy])$/i.exec(v);
		// `edited:0d` would keep nothing: it stays text.
		if (!m || Number(m[1]) === 0) return null;
		return { kind: k, days: Number(m[1]) * (UNITS[(m[2] ?? "d").toLowerCase()] ?? 1) };
	}
	if (k === "links") {
		const name = /^\[\[([^\]|#]+)/.exec(v)?.[1]?.trim() ?? v.replace(/^\[\[|\]\]$/g, "").trim();
		return name ? { kind: "links", name } : null;
	}
	// Title only, as a remembered search writes it.
	if (k === "title" && v.toLowerCase() === "only") return { kind: "title" };
	if (k === "has") return v.toLowerCase() === "link" || v.toLowerCase() === "links" ? { kind: "haslink" } : null;
	// `kind:` and `ext:` are Jet's own words for files; a value that is not a kind stays a property (or text).
	if (k === "kind") {
		const want = parseKind(v);
		if (want) return { kind: "kind", value: want };
	}
	if (k === "ext") {
		const ext = parseExt(v);
		return ext ? { kind: "ext", value: ext } : null;
	}
	if (k === "in" || !known(key)) return null;
	return { kind: "prop", key, value: v.replace(/^"|"$/g, "") };
};

/** `key:value` as a filter: for a key the syntax gives a meaning of its own, or one your notes use. */
export const keyFilter = (key: string, value: string, known: (key: string) => boolean): Filter | null =>
	filterOf(key, value, (k) => BUILT_IN.has(k.toLowerCase()) || known(k));

/** `[key:value]` as a filter: any key, since the brackets say it is one. */
export const bracketFilter = (key: string, value: string): Filter | null => filterOf(key, value, () => true);

/** `key:value` (value quoted, or `[[a link]]`), `[key:value]`, `#tag`, `date>…` / `date<…`, at a word start. */
const PIECE =
	/(^|\s)(?:\[([^\]:\s][^\]:]*):([^\]]*)\]|#((?=[\p{L}\p{N}_\-/]*[\p{L}_\-/])[\p{L}\p{N}_\-/]+)[,;.!?)]*|date([<>])(\d{4}-\d{2}-\d{2})|([^\s:"[\]#@]+):("[^"]*"?|\[\[[^\]]*(?:\]\])?|[^\s]*))/gu;

/** The filters in the text, where each is, and whether it is finished. */
export const findFilters = (input: string, known: (key: string) => boolean): Found[] => {
	const out: Found[] = [];
	for (const m of input.matchAll(PIECE)) {
		const from = (m.index ?? 0) + (m[1]?.length ?? 0);
		const to = (m.index ?? 0) + m[0].length;
		const after = input[to];
		const spaced = after === undefined ? false : /\s/u.test(after);
		let filter: Filter | null = null;
		let complete = spaced;
		if (m[2] !== undefined) {
			filter = bracketFilter(m[2], m[3] ?? "");
			complete = true;
		} else if (m[4] !== undefined) filter = { kind: "tag", tag: `#${m[4]}` };
		else if (m[5] !== undefined && m[6] !== undefined) filter = { kind: "date", op: m[5] as "<" | ">", date: m[6] };
		else if (m[7] !== undefined) {
			const value = m[8] ?? "";
			if (!value) continue;
			if ((value.startsWith('"') && value.length > 1 && value.endsWith('"')) || value.endsWith("]]"))
				complete = true;
			filter = keyFilter(m[7], value, known);
		}
		if (filter) out.push({ filter, from, to, complete });
	}
	return out;
};

/**
 * The text without the given pieces, as it stays in the box: spaces collapsed but the one you typed
 * last kept, and the caret moved back by what was cut before it.
 */
export const cutPieces = (input: string, pieces: readonly Found[], caret: number): { text: string; caret: number } => {
	let out = "";
	let at = 0;
	let c = caret;
	for (const p of [...pieces].sort((a, b) => a.from - b.from)) {
		out += input.slice(at, p.from);
		if (caret >= p.to) c -= p.to - p.from;
		else if (caret > p.from) c = out.length;
		at = p.to;
	}
	out += input.slice(at);
	let text = "";
	let nc = c;
	for (let i = 0; i < out.length; i++) {
		const ch = out[i] ?? "";
		if (/\s/u.test(ch) && (text === "" || /\s/u.test(text.at(-1) ?? ""))) {
			if (i < c) nc--;
			continue;
		}
		text += /\s/u.test(ch) ? " " : ch;
	}
	return { text, caret: Math.max(0, Math.min(nc, text.length)) };
};

/** The text without the given filters' pieces (spaces collapsed). */
export const withoutPieces = (input: string, pieces: readonly Found[]): string => {
	let out = "";
	let at = 0;
	for (const p of [...pieces].sort((a, b) => a.from - b.from)) {
		out += input.slice(at, p.from);
		at = p.to;
	}
	return (out + input.slice(at)).replace(/\s+/g, " ").trim();
};

/** A filter as you would type it (a chip's ⌫ puts this back; remembered searches keep it). */
export const filterText = (f: Filter): string => {
	const q = (v: string): string => (/\s/.test(v) ? `"${v}"` : v);
	switch (f.kind) {
		case "prop":
			return `${f.key}:${q(f.value)}`;
		case "tag":
			return f.tag;
		case "path":
			return `path:${q(f.prefix)}`;
		case "edited":
		case "created":
			return "when" in f ? `${f.kind}:${f.when}` : `${f.kind}:${f.days}d`;
		case "date":
			return `date${f.op}${f.date}`;
		case "links":
			return `links:[[${f.name}]]`;
		case "haslink":
			return "has:link";
		case "title":
			return "title:only";
		case "kind":
			return `kind:${f.value}`;
		case "ext":
			return `ext:${f.value}`;
		case "either":
			return `(${f.choices.map(choiceText).join(" or ")})`;
	}
};

/** A choice as typed. */
export const choiceText = (c: Choice): string =>
	"text" in c
		? c.text
		: "all" in c
			? `(${[...c.all.map(filterText), ...(c.words ? [c.words] : [])].join(" ")})`
			: filterText(c.filter);

/** A choice's words (all of which it needs), or "" with none. */
export const choiceWords = (c: Choice): string => ("text" in c ? c.text : "all" in c ? (c.words ?? "") : "");

/** A choice's filters, all of which a note must pass. */
export const choiceFilters = (c: Choice): readonly Filter[] => ("text" in c ? [] : "all" in c ? c.all : [c.filter]);

/** A choice as its chip says it ("budget", "tag #home"). */
export const choiceLabel = (c: Choice): string =>
	[...choiceFilters(c).map((f) => filterLabel(f).join(" ").trim()), choiceWords(c)].filter(Boolean).join(" and ");

/** A chip's label: what it keeps. */
export const filterLabel = (f: Filter): [head: string, value: string] => {
	const days = (n: number): string => (n === 1 ? "today" : `past ${n} days`);
	switch (f.kind) {
		case "prop":
			return [f.key, f.value];
		case "tag":
			return ["tag", f.tag];
		case "path":
			return ["in folder", f.prefix];
		case "edited":
		case "created": {
			if (!("when" in f)) return [f.kind, days(f.days)];
			const w = readWhen(f.when);
			return [f.kind, w ? whenLabel(w) : f.when];
		}
		case "date":
			return ["date", `${f.op === ">" ? "after" : "before"} ${f.date}`];
		case "links":
			return ["links to", f.name];
		case "haslink":
			return ["has", "links"];
		case "title":
			return ["", "Title only"];
		case "kind":
			return ["kind", f.value];
		case "ext":
			return ["ext", f.value];
		case "either":
			return ["", f.choices.map(choiceLabel).join(" or ")];
	}
};

const lower = (s: string): string => s.toLowerCase();

const valuesOf = (props: Record<string, unknown>, key: string): unknown[] => {
	const k = lower(key);
	for (const [name, v] of Object.entries(props)) if (lower(name) === k) return Array.isArray(v) ? v : [v];
	return [];
};

/** A note's `date` property as a day (YYYY-MM-DD), else its creation day. */
const dayOf = (n: FilterFacts): string => {
	const d = valuesOf(n.props, "date")[0];
	if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
	return new Date(n.ctime).toISOString().slice(0, 10);
};

/**
 * When a note was made, for `created:`: its `date` property (local midnight) when it has one, else
 * the file's creation time. The badge uses the same.
 */
export const createdAt = (props: Record<string, unknown>, ctime: number): number => {
	const d = valuesOf(props, "date")[0];
	const m = typeof d === "string" ? /^(\d{4})-(\d{2})-(\d{2})/.exec(d) : null;
	return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : ctime;
};

/**
 * Whether the note passes the filter (`title` passes everything: it limits what is searched, not which notes).
 * `weekStart` (0 Sunday … 6 Saturday) places *this week* and *last week*. For one note: a pass over many works a
 * date's span out once (`whenSpan`).
 */
export const passes = (f: Filter, n: FilterFacts, now: number, weekStart = 0): boolean => {
	if (isWhen(f)) {
		const s = whenSpan(f, now, weekStart);
		const t = f.kind === "edited" ? n.mtime : createdAt(n.props, n.ctime);
		return t >= s.lo && t < s.hi;
	}
	switch (f.kind) {
		case "prop": {
			if (f.target && (n.links[lower(f.key)] ?? []).includes(f.target)) return true;
			const want = fold(f.value.replace(/^\[\[|\]\]$/g, ""));
			return valuesOf(n.props, f.key).some((v) => {
				if (typeof v === "string") return fold(v.replace(/^\[\[|\]\]$/g, "").split("|")[0] ?? v) === want;
				return (typeof v === "number" || typeof v === "boolean") && fold(String(v)) === want;
			});
		}
		case "tag": {
			const t = lower(f.tag);
			return n.tags.some((x) => {
				const y = lower(x);
				return y === t || y.startsWith(`${t}/`);
			});
		}
		case "path": {
			// The folder and what is inside it, not a sibling that starts the same.
			const p = lower(n.path);
			const pre = lower(f.prefix).replace(/\/+$/, "");
			return p === pre || p.startsWith(`${pre}/`) || (pre.endsWith(".md") && p === pre);
		}
		case "edited":
			return n.mtime >= now - f.days * DAY;
		case "created":
			return createdAt(n.props, n.ctime) >= now - f.days * DAY;
		case "date":
			return f.op === ">" ? dayOf(n) > f.date : dayOf(n) < f.date;
		case "links":
			return f.target ? n.outgoing.includes(f.target) : false;
		case "haslink":
			return n.outgoing.length > 0;
		case "title":
			return true;
		// Notes are kind `note` and extension `md`; the files index keeps the files.
		case "kind":
			return f.value === "note";
		case "ext":
			return f.value === "md";
		// By its filters only: whether a note has a word is the index's to say.
		case "either":
			return f.choices.some(
				(c) => !choiceWords(c) && choiceFilters(c).every((x) => passes(x, n, now, weekStart)),
			);
	}
};

/** The same filter twice is one chip. */
export const sameFilter = (a: Filter, b: Filter): boolean => JSON.stringify(a) === JSON.stringify(b);
