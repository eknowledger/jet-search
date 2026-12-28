/**
 * The notes each filter keeps, from Obsidian's metadata cache, kept until the
 * vault changes. Filters are worked out here, on the main thread, like scope members:
 * the index format is unchanged, and the worker gets the result as the query's allowed paths.
 * One pass over the notes per new filter (a few ms at 1,500 notes), then a lookup.
 */
import { type App, getAllTags, moment, type TFile } from "obsidian";
import {
	choiceFilters,
	choiceWords,
	createdAt,
	type Filter,
	type FilterFacts,
	isWhen,
	passes,
	type WhenFilter,
	whenSpan,
} from "./filter";
import { type Clock, dayOf, type Span } from "./dates";
import { fold } from "../scopes/names";
import { unionOf } from "../scopes/where";
import type { SearchedNotes } from "../index/searched";

/** Now, and the first day of the week in Obsidian's language setting. */
export const obsidianClock: Clock = {
	now: () => Date.now(),
	weekStart: () => moment.localeData().firstDayOfWeek(),
};

export type PropertyKey = { name: string; notes: number };

export class FilterSets {
	private readonly sets = new Map<string, Set<string>>();
	private keys: Map<string, PropertyKey> | null = null;
	/**
	 * Each date filter's span, and its set's key, for the day and first day of the week it was worked out with: a
	 * search later that day reuses it.
	 */
	private spans = new WeakMap<Filter, { day: Span; weekStart: number; span: Span; key: string }>();

	constructor(
		private readonly app: App,
		/** The notes filters keep from: the folders left out and Obsidian's excluded files are not. */
		private readonly searched: SearchedNotes,
		readonly clock: Clock = obsidianClock,
		/** A scope's members (the scopes keeper's), for a scope that is one choice of an either-or chip. */
		private readonly scopes?: { ensure(): void; membersOf(id: string): ReadonlySet<string> },
	) {}

	/** The rules of the notes searched the sets and keys were worked out under. */
	private rules = "";

	/** The vault changed: sets and keys are worked out again when next asked. */
	invalidate(): void {
		this.sets.clear();
		this.keys = null;
	}

	/** A folder left out or searched again since the sets were worked out: they are worked out again. */
	private fresh(): void {
		const rules = this.searched.rules;
		if (rules === this.rules) return;
		this.rules = rules;
		this.invalidate();
	}

	/** Property keys your notes use (lower case → the most used spelling and its note count). */
	propertyKeys(): Map<string, PropertyKey> {
		this.fresh();
		if (this.keys) return this.keys;
		const keys = new Map<string, PropertyKey>();
		const spellings = new Map<string, Map<string, number>>();
		for (const f of this.searched.notes()) {
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
			if (!fm) continue;
			for (const k of Object.keys(fm)) {
				if (k === "position") continue;
				const low = k.toLowerCase();
				const s = spellings.get(low) ?? new Map<string, number>();
				s.set(k, (s.get(k) ?? 0) + 1);
				spellings.set(low, s);
			}
		}
		for (const [low, s] of spellings) {
			const [name] = [...s].sort((a, b) => b[1] - a[1])[0] ?? [low];
			keys.set(low, { name, notes: [...s.values()].reduce((a, b) => a + b, 0) });
		}
		this.keys = keys;
		return keys;
	}

	/** The property keys as last worked out, without working them out (null: not held now). */
	held(): ReadonlyMap<string, PropertyKey> | null {
		return this.keys;
	}

	known(key: string): boolean {
		return this.propertyKeys().has(key.toLowerCase());
	}

	/** Links in a filter resolved to the notes they open (`project:Cobalt`, `links:[[X]]`). */
	resolve(f: Filter): Filter {
		if (f.kind === "links") {
			const t = this.app.metadataCache.getFirstLinkpathDest(f.name, "");
			return t ? { ...f, target: t.path } : f;
		}
		if (f.kind === "prop") {
			const name = f.value.replace(/^\[\[|\]\]$/g, "").split("|")[0] ?? f.value;
			const t = this.app.metadataCache.getFirstLinkpathDest(name, "");
			return t ? { ...f, target: t.path } : f;
		}
		return f;
	}

	/**
	 * The notes the filter keeps (every note for `title`). An either-or chip: the notes any of its filters keeps
	 * (whether a note has one of its words is the index's to say).
	 */
	notes(f: Filter, now = this.clock.now()): ReadonlySet<string> {
		this.fresh();
		if (f.kind === "either") {
			const out = new Set<string>();
			for (const c of f.choices) {
				const fs = choiceFilters(c);
				if (!fs.length || choiceWords(c)) continue;
				const [first, ...rest] = fs.map((x) => this.notes(x, now));
				for (const p of first ?? []) if (rest.every((r) => r.has(p))) out.add(p);
			}
			return out;
		}
		// A scope's notes: any of its scopes', kept up to date by the scopes keeper (not kept here).
		if (f.kind === "scope") {
			const sc = this.scopes;
			if (!sc) return new Set();
			sc.ensure();
			return unionOf(f.ids, (id) => sc.membersOf(id));
		}
		if (isWhen(f)) return this.dated(f, now);
		// A window's notes change with the clock too: its key holds the hour.
		const timed = f.kind === "edited" || f.kind === "created";
		const key = timed ? `${JSON.stringify(f)}@${Math.floor(now / 3_600_000)}` : JSON.stringify(f);
		const hit = this.sets.get(key);
		if (hit) return hit;
		const set = new Set<string>();
		for (const file of this.searched.notes()) if (passes(f, this.facts(file, f), now)) set.add(file.path);
		this.sets.set(key, set);
		return set;
	}

	/**
	 * A date filter's notes: its span is worked out from now (spans are whole days, so once a day: *today* moves at
	 * midnight), and its notes are kept by that span; checking a note is then two comparisons.
	 */
	private dated(f: WhenFilter, now: number): ReadonlySet<string> {
		let s = this.spans.get(f);
		const weekStart = this.clock.weekStart();
		if (!s || now < s.day.lo || now >= s.day.hi || s.weekStart !== weekStart) {
			const span = whenSpan(f, now, weekStart);
			s = { day: dayOf(now), weekStart, span, key: `${f.kind}@${span.lo}:${span.hi}` };
			this.spans.set(f, s);
		}
		const hit = this.sets.get(s.key);
		if (hit) return hit;
		const { lo, hi } = s.span;
		const set = new Set<string>();
		const edited = f.kind === "edited";
		for (const file of this.searched.notes()) {
			const t = edited
				? file.stat.mtime
				: createdAt(this.app.metadataCache.getFileCache(file)?.frontmatter ?? {}, file.stat.ctime);
			if (t >= lo && t < hi) set.add(file.path);
		}
		this.sets.set(s.key, set);
		return set;
	}

	/** What the note has that the filter asked for, for the row's badge (an either-or chip: its first filter that has one). */
	reason(f: Filter, path: string): string | null {
		if (f.kind === "either") {
			for (const c of f.choices) {
				for (const x of choiceFilters(c)) {
					const r = this.notes(x).has(path) ? this.reason(x, path) : null;
					if (r) return r;
				}
			}
			return null;
		}
		const file = this.app.vault.getFileByPath(path);
		if (!file) return null;
		const cache = this.app.metadataCache.getFileCache(file);
		const day = (t: number): string =>
			new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
		switch (f.kind) {
			case "prop": {
				const fm = cache?.frontmatter ?? {};
				const k = Object.keys(fm).find((x) => x.toLowerCase() === f.key.toLowerCase());
				if (k === undefined) return null;
				const raw: unknown = fm[k];
				const vals = (Array.isArray(raw) ? raw : [raw]).map((v) =>
					typeof v === "string" ? (v.replace(/^\[\[|\]\]$/g, "").split("|")[0] ?? v) : String(v),
				);
				// Compared as `passes` compares, accents and case folded.
				const want = fold(f.value.replace(/^\[\[|\]\]$/g, ""));
				const hit = vals.find((v) => fold(v) === want) ?? vals[0];
				return hit === undefined ? null : `${k} = ${hit}`;
			}
			case "tag": {
				const t = f.tag.toLowerCase();
				return (
					(cache ? (getAllTags(cache) ?? []) : []).find(
						(x) => x.toLowerCase() === t || x.toLowerCase().startsWith(`${t}/`),
					) ?? null
				);
			}
			case "edited":
				return `edited ${day(file.stat.mtime)}`;
			case "created":
				return `created ${day(createdAt(cache?.frontmatter ?? {}, file.stat.ctime))}`;
			case "links":
				return `links to ${f.name}`;
			default:
				return null;
		}
	}

	/** Only what the filter looks at (a tag filter never resolves links). */
	private facts(file: TFile, f: Filter): FilterFacts {
		const cache = this.app.metadataCache.getFileCache(file);
		const needsLinks = f.kind === "prop" && f.target !== undefined;
		const links: Record<string, string[]> = {};
		if (needsLinks)
			for (const l of cache?.frontmatterLinks ?? []) {
				const k = l.key.replace(/\.\d+$/, "").toLowerCase();
				if (k !== f.key.toLowerCase()) continue;
				const dest = this.app.metadataCache.getFirstLinkpathDest(l.link.split("#")[0] ?? l.link, file.path);
				if (dest) (links[k] ??= []).push(dest.path);
			}
		const resolved = this.app.metadataCache.resolvedLinks?.[file.path];
		return {
			path: file.path,
			props: cache?.frontmatter ?? {},
			links,
			tags: f.kind === "tag" && cache ? (getAllTags(cache) ?? []) : [],
			mtime: file.stat.mtime,
			ctime: file.stat.ctime,
			outgoing: f.kind === "links" || f.kind === "haslink" ? Object.keys(resolved ?? {}) : [],
		};
	}
}
