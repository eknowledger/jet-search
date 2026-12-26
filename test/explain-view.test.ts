import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { parseQuery } from "../src/engine/query";
import type { MeaningExplanation } from "../src/meaning/explain";
import {
	type Context,
	noteView,
	realNames,
	searchView,
	tagNames,
	titleOnlyView,
	viewLines,
	type NoteContext,
} from "../src/explain/view";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const note = (path: string, text: string, age = 100): NoteInput => ({
	path,
	mtime: NOW - age * DAY,
	...fieldsFromMarkdown(path, text),
});
const engine = (): JetEngine => {
	const e = new JetEngine();
	e.build([
		note(
			"Projects/Walnut kiosk pilot.md",
			"# Walnut kiosk pilot\nThe walnut panels arrive after the kiosk frame.",
			3,
		),
		note("Projects/Kiosk cabinet build.md", "Sand the walnut and oil the kiosk cabinet.", 14),
		note("Projects/Kiosk rollout.md", "The kiosk goes to six shops.", 20),
		note("Journal/Lunch.md", "Sandwich and soup."),
	]);
	return e;
};
const ctx = (over: Partial<Context> = {}): Context => ({
	text: "walnut kiosk",
	mode: "words",
	scoped: false,
	scopeNames: [],
	filters: 0,
	filterItems: [],
	titleOnly: false,
	sort: "Best match",
	byRelevance: true,
	limit: 50,
	building: null,
	...over,
});
const nc = (over: Partial<NoteContext> = {}): NoteContext => ({
	name: "Kiosk rollout",
	excluded: false,
	inScope: null,
	passesFilters: null,
	phrase: null,
	shown: null,
	...over,
});
const words = (text: string, path: string | null, allow?: (p: string) => boolean) =>
	engine().explain(parseQuery(text), path, { limit: 50, now: NOW, allow });

describe("explaining the search", () => {
	it("says the rule: notes with every word are listed, the others are not", () => {
		const v = searchView(ctx(), words("walnut kiosk", null));
		expect(v.head).toBe("2 notes hold every word, so only those are listed.");
		expect(v.detail).toMatch(/only some of the words/);
		expect(v.setup).toEqual([
			["Searched", "by words"],
			["Where", "everywhere"],
			["Filters", "none"],
			["Order", "best match, top 50 listed"],
		]);
		expect(v.tables[0]?.rows).toHaveLength(2);
		expect(v.tables[0]?.rows[1]?.[0]).toEqual({ text: "kiosk", note: "last word" });
		expect(v.tables[0]?.cards).toBe(true);
		// How the search was set is kept apart from the notes.
		expect(v.notes.join(" ")).not.toMatch(/no scope|everywhere/);
	});

	it("says when no note holds every word", () => {
		const v = searchView(ctx({ text: "walnut soup" }), words("walnut soup", null));
		expect(v.head).toBe("No note holds every word, so notes with some of them are listed.");
	});

	it("says a question goes by any of its words, its question words left out", () => {
		const v = searchView(
			ctx({ text: "where is the walnut soup?" }),
			engine().explain(parseQuery("walnut soup"), null, { limit: 50, now: NOW, anyWord: true }),
		);
		expect(v.head).toBe("A question: notes with any of its words are listed, more of them counting more.");
		expect(v.detail).toMatch(/what, how and the are left out/);
	});

	it("says when no note holds the words at all", () => {
		const v = searchView(ctx({ text: "qwertyz" }), words("qwertyz", null));
		expect(v.head).toBe("No note holds these words.");
		expect(v.tone).toBe("warn");
		expect(v.detail).toContain('"qwertyz"');
	});

	it("says the exclusions, and what the scope and filters are", () => {
		const v = searchView(
			ctx({ scoped: true, filters: 2, sort: "Newest first", byRelevance: false }),
			words("kiosk -cabinet", null),
		);
		expect(v.notes[0]).toBe("Notes with -cabinet are left out.");
		const set = Object.fromEntries(v.setup);
		expect(set.Where).toBe("in a scope");
		expect(set.Order).toBe("newest first, top 50 listed");
	});
});

describe("explaining a search with nothing typed", () => {
	const health = { text: "", scoped: true, scopeNames: ["Health"] };
	const tag = { text: "tag #walnut", hidden: "tag" };

	it("a scope alone: says its notes are listed, in the order the window lists them", () => {
		const v = searchView(ctx(health), words("", null));
		expect(v.tone).toBe("ok");
		expect(v.head).toBe("No word typed: the notes in Health are listed.");
		expect(v.detail).toBe("The ones you opened last come first, then the ones edited last.");
		// No word, so no table of how each word was read.
		expect(v.tables).toEqual([]);
		// The order is the recents', whatever sort is chosen.
		const set = Object.fromEntries(searchView(ctx({ ...health, sort: "Title: A → Z" }), words("", null)).setup);
		expect(set.Order).toBe("opened or edited last first, top 50 listed");
	});

	it("nothing at all, as when only an unfinished filter is typed: the recents' order, whatever the sort", () => {
		// The window lists the notes opened last with no word, scope or filter, so the order line says so.
		const set = Object.fromEntries(searchView(ctx({ text: "", sort: "Title: A → Z" }), words("", null)).setup);
		expect(set.Order).toBe("opened last first, top 50 listed");
	});

	it("names every scope searched in, joined the way the list takes them", () => {
		const two = { ...health, scopeNames: ["Health", "Half Marathon"] };
		// On together: the notes in any of them.
		const any = searchView(ctx(two), words("", null));
		expect(any.head).toBe("No word typed: the notes in Health or Half Marathon are listed.");
		expect(Object.fromEntries(any.setup).Where).toBe("in Health or Half Marathon");
		// Joined by and: the notes in all of them.
		const all = searchView(ctx({ ...two, all: true }), words("", null));
		expect(all.head).toBe("No word typed: the notes in Health and Half Marathon are listed.");
		expect(Object.fromEntries(all.setup).Where).toBe("in Health and Half Marathon");
		const three = ctx({ ...health, scopeNames: ["Health", "Half Marathon", "Walnut"] });
		expect(searchView(three, words("", null)).head).toBe(
			"No word typed: the notes in Health, Half Marathon or Walnut are listed.",
		);
		expect(searchView({ ...three, all: true }, words("", null)).head).toBe(
			"No word typed: the notes in Health, Half Marathon and Walnut are listed.",
		);
		// With a filter, and with words typed, the same join.
		const kept = searchView(ctx({ ...two, filters: 1, filterItems: [tag] }), words("", null));
		expect(kept.head).toBe(
			"No word typed: the notes in Health or Half Marathon that this filter keeps are listed.",
		);
		const typed = searchView(ctx({ ...two, text: "kiosk", all: true }), words("kiosk", null));
		expect(Object.fromEntries(typed.setup).Where).toBe("in Health and Half Marathon");
	});

	it("a scope that holds no note: says so, as the search it is, not a warning", () => {
		const v = searchView(ctx({ ...health, scopeEmpty: true }), words("", null));
		expect(v.tone).toBe("ok");
		expect(v.head).toBe("No word typed: Health holds no note, so nothing is listed.");
		expect(v.detail).toBeNull();
		expect(v.tables).toEqual([]);
		// Whatever the filters keep, the scope has nothing to keep.
		const kept = searchView(ctx({ ...health, scopeEmpty: true, filters: 1, filterItems: [tag] }), words("", null));
		expect(kept.tone).toBe("ok");
		expect(kept.head).toBe("No word typed: Health holds no note, so nothing is listed.");
		// Several scopes: none holds a note, or none is in all of them at once.
		const two = { ...health, scopeNames: ["Health", "Half Marathon"], scopeEmpty: true };
		expect(searchView(ctx(two), words("", null)).head).toBe(
			"No word typed: no note is in Health or Half Marathon, so nothing is listed.",
		);
		expect(searchView(ctx({ ...two, all: true }), words("", null)).head).toBe(
			"No word typed: no note is in both Health and Half Marathon, so nothing is listed.",
		);
		const three = ctx({ ...two, scopeNames: ["Health", "Half Marathon", "Walnut"], all: true });
		expect(searchView(three, words("", null)).head).toBe(
			"No word typed: no note is in all of Health, Half Marathon and Walnut, so nothing is listed.",
		);
		// Kept out of a report.
		const lines = viewLines(searchView(ctx({ ...health, scopeEmpty: true }), words("", null), tagNames()));
		expect(lines.join("\n")).toContain("No word typed: scope#1 holds no note, so nothing is listed.");
		expect(lines.join("\n")).not.toContain("Health");
	});

	it("a scope that holds no note, Title only on: says so too, not the Title only warning", () => {
		const empty = ctx({ ...health, scopeEmpty: true, titleOnly: true });
		const v = titleOnlyView(empty, null);
		expect(v.tone).toBe("ok");
		expect(v.head).toBe("No word typed: Health holds no note, so nothing is listed.");
		expect(v.detail).toBeNull();
		// Words typed, or a scope with notes: Title only is said as today.
		const asToday = titleOnlyView({ ...empty, scopeEmpty: false }, null);
		expect(asToday.tone).toBe("warn");
		expect(asToday.head).toBe("Title only is on: only note names are searched.");
		// Words typed in it: the scope still holds no note.
		const typed = titleOnlyView({ ...empty, text: "walnut" }, null);
		expect([typed.tone, typed.head]).toEqual(["ok", "Health holds no note, so no note is listed."]);
		// A scope with notes: Title only is said as today, with words or without.
		expect(titleOnlyView({ ...empty, text: "walnut", scopeEmpty: false }, null).head).toBe(asToday.head);
	});

	it("a scope that holds no note, with words typed: says so, not that no note holds the words", () => {
		const r = words("walnut", () => false);
		const v = searchView(ctx({ ...health, text: "walnut", scopeEmpty: true }), r);
		expect(v.tone).toBe("ok");
		expect(v.head).toBe("Health holds no note, so no note is listed.");
		expect(v.detail).toBeNull();
		// Nothing was searched in it, so no table of how each word was read.
		expect(v.tables).toEqual([]);
		expect(Object.fromEntries(v.setup).Where).toBe("in Health");
		// Several scopes: none holds a note, or none is in all of them at once (nothing else is listed then).
		const two = { ...health, text: "walnut", scopeNames: ["Health", "Half Marathon"], scopeEmpty: true };
		expect(searchView(ctx(two), r).head).toBe("No note is in Health or Half Marathon, so no note is listed.");
		const both = searchView(ctx({ ...two, all: true }), r);
		expect(both.head).toBe("No note is in both Health and Half Marathon, so nothing is listed.");
		expect(Object.fromEntries(both.setup).Where).toBe("in Health and Half Marathon");
		const three = ctx({ ...two, scopeNames: ["Health", "Half Marathon", "Walnut"], all: true });
		expect(searchView(three, r).head).toBe(
			"No note is in all of Health, Half Marathon and Walnut, so nothing is listed.",
		);
		// A chip with a word counts as words typed.
		const chip = ctx({ ...health, scopeEmpty: true, either: [[{ word: "walnut" }, { word: "kiosk" }]] });
		expect(searchView(chip, r).head).toBe("Health holds no note, so no note is listed.");
		// By meaning too: the scope has no note to be near the words.
		const near = searchView(ctx({ ...health, text: "walnut", mode: "meaning", scopeEmpty: true }), {
			kind: "meaning",
			on: true,
			model: "tiny",
			vectors: { have: 98, indexed: 100 },
			understood: true,
			list: { scored: 0, k: 50, best: null, cut: null },
			note: null,
		});
		expect([near.tone, near.head]).toEqual(["ok", "Health holds no note, so no note is listed."]);
		// Kept out of a report, the name as the namer gives it.
		const lines = viewLines(searchView(ctx({ ...health, text: "walnut", scopeEmpty: true }), r, tagNames()));
		expect(lines.join("\n")).toContain("scope#1 holds no note, so no note is listed.");
		expect(lines.join("\n")).not.toContain("Health");
		// A scope whose name starts in lower case keeps it.
		const low = searchView(ctx({ ...health, text: "walnut", scopeNames: ["inbox"], scopeEmpty: true }), r);
		expect(low.head).toBe("inbox holds no note, so no note is listed.");
	});

	it("a scope with notes, none of them with the words: as today", () => {
		const v = searchView(
			ctx({ ...health, text: "qwertyz" }),
			words("qwertyz", () => true),
		);
		expect([v.tone, v.head]).toEqual(["warn", "No note holds these words."]);
	});

	it("filters alone: the notes they keep, the last edited first, or in the order chosen", () => {
		const one = searchView(ctx({ text: "", filters: 1, filterItems: [tag] }), words("", null));
		expect(one.tone).toBe("ok");
		expect(one.head).toBe("No word typed: the notes this filter keeps are listed.");
		expect(one.detail).toBe("With no word to rank by, the ones edited last come first.");
		expect(Object.fromEntries(one.setup).Order).toBe("edited last first, top 50 listed");
		const two = searchView(
			ctx({
				text: "",
				filters: 2,
				filterItems: [tag, { text: "edited past 30 days", hidden: "edited past 30 days" }],
				sort: "Title: A → Z",
				byRelevance: false,
			}),
			words("", null),
		);
		expect(two.head).toBe("No word typed: the notes these filters keep are listed.");
		expect(two.detail).toBe("In the order you chose: Title: A → Z.");
		expect(Object.fromEntries(two.setup).Order).toBe("title: a → z, top 50 listed");
	});

	it("filters alone that keep nothing: says so, not that what they keep is listed", () => {
		const kind = { text: "kind slides", hidden: "kind slides" };
		const files = searchView(
			ctx({ text: "", filters: 1, filterItems: [kind], lists: { notes: false, files: true }, none: true }),
			words("", null),
		);
		expect(files.head).toBe("No word typed: this filter keeps no file, so nothing is listed.");
		expect(files.detail).toBeNull();
		const two = searchView(
			ctx({ ...health, filters: 2, filterItems: [kind, tag], lists: { notes: true, files: true }, none: true }),
			words("", null),
		);
		expect(two.head).toBe("No word typed: these filters keep no note or file in Health, so nothing is listed.");
		const notes = searchView(ctx({ text: "", filters: 1, filterItems: [tag], none: true }), words("", null));
		expect(notes.head).toBe("No word typed: this filter keeps no note, so nothing is listed.");
	});

	it("filters alone with files searched: says what is listed, the files, or the notes and files (#139)", () => {
		const kind = { text: "kind pdf", hidden: "kind pdf" };
		const files = searchView(
			ctx({ text: "", filters: 1, filterItems: [kind], lists: { notes: false, files: true } }),
			words("", null),
		);
		expect(files.head).toBe("No word typed: the files this filter keeps are listed.");
		const both = searchView(
			ctx({
				text: "",
				filters: 1,
				filterItems: [{ text: "edited past 30 days", hidden: "edited past 30 days" }],
				lists: { notes: true, files: true },
			}),
			words("", null),
		);
		expect(both.head).toBe("No word typed: the notes and files this filter keeps are listed.");
		const scoped = searchView(
			ctx({ ...health, filters: 1, filterItems: [kind], lists: { notes: false, files: true } }),
			words("", null),
		);
		expect(scoped.head).toBe("No word typed: the files in Health that this filter keeps are listed.");
		// Files not searched: the notes, as before.
		const notes = searchView(
			ctx({ text: "", filters: 1, filterItems: [tag], lists: { notes: true, files: false } }),
			words("", null),
		);
		expect(notes.head).toBe("No word typed: the notes this filter keeps are listed.");
	});

	it("Title only with files searched: the names of what is searched (#139)", () => {
		const both = titleOnlyView(ctx({ titleOnly: true, lists: { notes: true, files: true } }), null);
		expect(both.head).toBe("Title only is on: only the names of notes and files are searched.");
		expect(both.detail).toBe(
			"Jet looks at the names of notes and files, not their text, so there is no reading of the text to explain. Turn Title only off to see how the text is read.",
		);
		const files = titleOnlyView(ctx({ titleOnly: true, lists: { notes: false, files: true } }), null);
		expect(files.head).toBe("Title only is on: only file names are searched.");
		const notes = titleOnlyView(ctx({ titleOnly: true, lists: { notes: true, files: false } }), null);
		expect(notes.head).toBe("Title only is on: only note names are searched.");
		expect(notes.detail).toBe(
			"Jet looks at the names of notes, not their text, so there is no reading of the text to explain. Turn Title only off to see how the text is read.",
		);
	});

	it("a scope and filters: the scope's notes the filters keep", () => {
		const v = searchView(ctx({ ...health, filters: 1, filterItems: [tag] }), words("", null));
		expect(v.head).toBe("No word typed: the notes in Health that this filter keeps are listed.");
		expect(v.detail).toBe("With no word to rank by, the ones edited last come first.");
	});

	it("keeps the scope's name out of a report", () => {
		const lines = viewLines(searchView(ctx(health), words("", null), tagNames()));
		expect(lines.join("\n")).toContain("No word typed: the notes in scope#1 are listed.");
		expect(lines.join("\n")).not.toContain("Health");
	});

	it("still warns when there is truly nothing to go on", () => {
		const none = searchView(ctx({ text: "" }), words("", null));
		expect(none.tone).toBe("warn");
		expect(none.head).toBe("There is no word to look for in this search.");
		// Something typed that is no word (only an exclusion) is not the scope's list.
		const excluded = searchView(ctx({ ...health, text: "-walnut" }), words("-walnut", null));
		expect(excluded.tone).toBe("warn");
		expect(excluded.head).toBe("There is no word to look for in this search.");
	});
});

describe("explaining a note", () => {
	it("says where a listed note ranks, and what moved it", () => {
		const v = noteView(
			ctx(),
			words("walnut kiosk", "Projects/Walnut kiosk pilot.md"),
			nc({ name: "Walnut kiosk pilot" }),
		);
		expect(v.tone).toBe("ok");
		expect(v.head).toBe("Ranked 1 of 2.");
		expect(v.detail).toBe("It holds every word.");
		const moved = v.tables.find((t) => t.title === "What moved it");
		expect(moved?.rows.map((r) => r[0]?.text)).toContain("The name starts with the search");
		expect(moved?.rows.map((r) => r[0]?.text)).toContain("Edited 3 days ago");
	});

	it("says why a listed note sits where it does: pinned, or ranked lower by its folder or by itself", () => {
		const r = words("walnut kiosk", "Projects/Walnut kiosk pilot.md");
		const pinned = noteView(ctx(), r, nc({ name: "Walnut kiosk pilot", rank: { pinned: true } }));
		expect(pinned.notes[0]).toBe("Pinned: it comes first in its section.");
		const low = noteView(ctx(), r, nc({ name: "Walnut kiosk pilot", rank: { lower: "Archive" } }));
		expect(low.notes[0]).toBe("In Archive, ranked lower: it is listed at the end, after every other result.");
		expect(viewLines(noteView(ctx(), r, nc({ rank: { lower: "Archive" } }), tagNames()))).toContain(
			"In folder#1, ranked lower: it is listed at the end, after every other result.",
		);
		expect(noteView(ctx(), r, nc({ rank: { lower: null } })).notes[0]).toBe(
			"Ranked lower: it is listed at the end, after every other result.",
		);
		// Listed by its name while the text ranks it under the cut (it is lowered): listed, and why it is low.
		const far = { ...r, note: r.note ? { ...r.note, rank: 64 } : null };
		const named = noteView(ctx(), far, nc({ shown: "Titles", rank: { lower: "Archive" } }));
		expect(named.head).toBe('Listed under "Titles", not by the text.');
		expect(named.notes[0]).toBe("In Archive, ranked lower: it is listed at the end, after every other result.");
		// Not listed: nothing said of the pin.
		const out = noteView(ctx(), words("walnut kiosk", "Journal/Lunch.md"), nc({ rank: { pinned: true } }));
		expect(out.notes.join(" ")).not.toMatch(/Pinned/);
	});

	it("says a note with only some of the words is left out because others hold them all", () => {
		const v = noteView(ctx(), words("walnut kiosk", "Projects/Kiosk rollout.md"), nc());
		expect(v.tone).toBe("warn");
		expect(v.head).toBe('Left out: it has "kiosk" but not "walnut".');
		expect(v.detail).toBe("2 notes hold every word, so notes with only some are dropped.");
		const rows = v.tables[0]?.rows ?? [];
		expect(rows[0]?.[1]).toEqual({ text: "not found", pill: "no" });
		expect(rows[1]?.[1]?.pill).toBe("ok");
		expect(v.notes).toContain("The note is indexed and not excluded.");
	});

	it("says a note with none of the words holds none", () => {
		const v = noteView(ctx(), words("walnut kiosk", "Journal/Lunch.md"), nc({ name: "Lunch" }));
		expect(v.head).toBe("Left out: it holds none of the words.");
	});

	it("says the first reason, in order: exclude rule, not indexed, scope, filters", () => {
		const r = words("walnut kiosk", "Projects/Kiosk rollout.md");
		expect(noteView(ctx(), r, nc({ excluded: true })).head).toMatch(/exclude rule/);
		const gone = words("walnut kiosk", "Elsewhere/New.md");
		expect(noteView(ctx(), gone, nc()).head).toBe("Left out: Jet has not indexed this note yet.");
		expect(noteView(ctx({ building: { done: 120, total: 1400 } }), gone, nc()).detail).toMatch(/120 of 1,400/);
		expect(noteView(ctx(), r, nc({ inScope: false })).head).toMatch(/outside the scope/);
		expect(noteView(ctx(), r, nc({ inScope: true, passesFilters: false })).head).toMatch(/filters do not keep/);
		const out = words("walnut kiosk", "Projects/Kiosk rollout.md", () => false);
		expect(noteView(ctx(), out, nc()).head).toMatch(/outside the scope or filters/);
	});

	it("says a note with an excluded word is dropped for it", () => {
		const v = noteView(
			ctx({ text: "kiosk -cabinet" }),
			words("kiosk -cabinet", "Projects/Kiosk cabinet build.md"),
			nc(),
		);
		expect(v.head).toBe('Left out: it has "cabinet", which the search excludes.');
	});

	it("says a note without the quoted phrase is left out for it", () => {
		const v = noteView(ctx(), words("walnut kiosk", "Projects/Walnut kiosk pilot.md"), nc({ phrase: false }));
		expect(v.head).toBe("Left out: it does not hold the quoted phrase.");
	});

	it("says the rank is by relevance when the window lists in another order", () => {
		const r = words("walnut kiosk", "Projects/Walnut kiosk pilot.md");
		const v = noteView(ctx({ sort: "Last edited: newest first", byRelevance: false }), r, nc());
		expect(v.notes.join(" ")).toContain("not its place in the list");
		expect(noteView(ctx(), r, nc()).notes.join(" ")).not.toContain("not its place");
	});

	it("says a note listed by its name, which the text search does not list, is listed by its name", () => {
		const r = words("walnut kiosk", "Projects/Kiosk rollout.md");
		const v = noteView(ctx(), r, nc({ shown: "Titles" }));
		expect(v.tone).toBe("ok");
		expect(v.head).toBe('Listed under "Titles", not by the text.');
		expect(noteView(ctx(), r, nc({ shown: "Answers" })).detail).toMatch(/another way/);
		// A note the text search does list is explained by its rank, wherever it is shown.
		const x = noteView(ctx(), words("walnut kiosk", "Projects/Walnut kiosk pilot.md"), nc({ shown: "Titles" }));
		expect(x.head).toMatch(/^Ranked 1 of/);
	});

	it("says a row listed under Recent is a recent note of its scope: opened, or edited last", () => {
		const health = { text: "", scoped: true, scopeNames: ["Health"] };
		const r = words("", "Projects/Kiosk rollout.md");
		const v = noteView(ctx(health), r, nc({ shown: "Recent", inScope: true, recent: "opened" }));
		expect(v.tone).toBe("ok");
		expect(v.head).toBe("Listed as a recent note in Health: one you opened.");
		expect(v.detail).toBe("No word typed: the ones you opened last come first, then the ones edited last.");
		expect(v.tables).toEqual([]);
		expect(viewLines(v).join(" ")).not.toMatch(/answers|question|not by the text/);
		const e = noteView(ctx(health), r, nc({ shown: "Recent", inScope: true, recent: "edited" }));
		expect(e.head).toBe("Listed as a recent note in Health, by its last edit.");
		// In any of several scopes, or in all of them.
		const two = ctx({ ...health, scopeNames: ["Health", "Half Marathon"] });
		expect(noteView(two, r, nc({ shown: "Recent", recent: "opened" })).head).toBe(
			"Listed as a recent note in Health or Half Marathon: one you opened.",
		);
		expect(noteView({ ...two, all: true }, r, nc({ shown: "Recent", recent: "opened" })).head).toBe(
			"Listed as a recent note in Health and Half Marathon: one you opened.",
		);
	});

	it("a pinned or lowered recent note keeps its place among the recents, and says so plainly", () => {
		const health = { text: "", scoped: true, scopeNames: ["Health"] };
		const r = words("", "Projects/Kiosk rollout.md");
		const recent = (over: Parameters<typeof nc>[0], n?: ReturnType<typeof tagNames>) =>
			noteView(ctx(health), r, nc({ shown: "Recent", inScope: true, recent: "opened", ...over }), n);
		const pinned = recent({ rank: { pinned: true } });
		expect(pinned.head).toBe("Listed as a recent note in Health: one you opened.");
		expect(pinned.notes).toEqual([
			"Pinned: with nothing typed it keeps its place among the recent notes, and comes first in its section once you search.",
		]);
		expect(recent({ rank: { lower: null } }).notes).toEqual([
			"Ranked lower: with nothing typed it keeps its place among the recent notes, and is listed at the end once you search.",
		]);
		expect(recent({ rank: { lower: "Archive" } }).notes).toEqual([
			"In Archive, ranked lower: with nothing typed it keeps its place among the recent notes, and is listed at the end once you search.",
		]);
		// Never the search's own sentence: the recents are not ranked by the pins.
		expect(viewLines(pinned).join(" ")).not.toMatch(/comes first in its section\.|after every other result/);
		// The folder's name stays out of a report; what the index says comes after the pin.
		expect(viewLines(recent({ rank: { lower: "Archive" } }, tagNames())).join(" ")).toContain(
			"In folder#1, ranked lower",
		);
		expect(recent({ rank: { pinned: true }, excluded: true }).notes).toEqual([
			"Pinned: with nothing typed it keeps its place among the recent notes, and comes first in its section once you search.",
			"An exclude rule in Jet's settings leaves it out of the index: a search for its words never finds it.",
		]);
	});

	it("says a note listed by filters alone, nothing typed, is listed because they keep it", () => {
		const tag = { text: "tag #walnut", hidden: "tag" };
		const one = { text: "", filters: 1, filterItems: [tag] };
		const r = words("", "Projects/Kiosk rollout.md");
		const v = noteView(ctx(one), r, nc({ shown: "Results", passesFilters: true }));
		expect(v.tone).toBe("ok");
		expect(v.head).toBe("Listed: this filter keeps it.");
		expect(v.detail).toBe("No word typed: with no word to rank by, the ones edited last come first.");
		// No word was searched, so no table of where each word is, and never the line about another way.
		expect(v.tables).toEqual([]);
		expect(viewLines(v).join(" ")).not.toMatch(/answers|question|not by the text|another way/);
		// Two filters, another sort, and a scope beside them: named as the search tab names it.
		const two = ctx({
			text: "",
			filters: 2,
			filterItems: [tag, { text: "edited past 30 days", hidden: "edited past 30 days" }],
		});
		expect(noteView(two, r, nc({ shown: "Results" })).head).toBe("Listed: these filters keep it.");
		const sorted = noteView(ctx({ ...one, sort: "Newest first", byRelevance: false }), r, nc({ shown: "Results" }));
		expect(sorted.detail).toBe("No word typed: listed in the order you chose, Newest first.");
		const scoped = ctx({ ...one, scoped: true, scopeNames: ["Health", "Half Marathon"], all: true });
		expect(noteView(scoped, r, nc({ shown: "Results", inScope: true })).head).toBe(
			"Listed: it is in Health and Half Marathon, and this filter keeps it.",
		);
		expect(viewLines(noteView(scoped, r, nc({ shown: "Results" }), tagNames())).join(" ")).toContain(
			"Listed: it is in scope#1 and scope#2, and this filter keeps it.",
		);
		// A pin: said as in a search, for the filters' list puts it first in its section too.
		expect(noteView(ctx(one), r, nc({ shown: "Results", rank: { pinned: true } })).notes).toEqual([
			"Pinned: it comes first in its section.",
		]);
		// An exclude rule's note, and a note not indexed yet, the filters list: listed, the index said beside it.
		const x = noteView(ctx(one), r, nc({ shown: "Results", excluded: true }));
		expect([x.tone, x.head]).toEqual(["ok", "Listed: this filter keeps it."]);
		expect(x.notes).toEqual([
			"An exclude rule in Jet's settings leaves it out of the index: a search for its words never finds it.",
		]);
		const fresh = noteView(ctx(one), words("", "Health/New run.md"), nc({ name: "New run", shown: "Results" }));
		expect(fresh.head).toBe("Listed: this filter keeps it.");
		expect(fresh.notes).toEqual([
			"Jet has not indexed it yet: a search for its words finds it once it is indexed.",
		]);
		// Words typed beside the filters, or a chip with a word: the words are explained, as before.
		const typed = noteView(
			ctx({ ...one, text: "kiosk" }),
			words("kiosk", "Projects/Kiosk rollout.md"),
			nc({ shown: "Results" }),
		);
		expect(typed.head).toMatch(/^Ranked \d+ of/);
		const chip = ctx({ ...one, either: [[{ word: "kiosk" }, { word: "walnut" }]] });
		expect(noteView(chip, r, nc({ shown: "Results" })).head).not.toBe("Listed: this filter keeps it.");
		// Not listed: the first reason, as before.
		expect(noteView(ctx(one), r, nc({ passesFilters: false })).head).toBe(
			"Left out: your filters do not keep this note.",
		);
	});

	it("filters alone with Title only on: the notes they keep are listed, as without it", () => {
		const tag = { text: "tag #walnut", hidden: "tag" };
		const c = ctx({ text: "", filters: 2, filterItems: [tag], titleOnly: true });
		const search = titleOnlyView(c, null);
		expect([search.tone, search.head]).toEqual(["ok", "No word typed: the notes this filter keeps are listed."]);
		expect(Object.fromEntries(search.setup).Searched).toBe("by words, note names only");
		const note = titleOnlyView(c, nc({ shown: "Results", passesFilters: true }));
		expect([note.tone, note.head]).toEqual(["ok", "Listed: this filter keeps it."]);
		expect(titleOnlyView(c, nc({ shown: "Results", rank: { pinned: true } })).notes).toEqual([
			"Pinned: it comes first in its section.",
		]);
		// Not listed: the first reason, as before; words typed: Title only is said as before.
		expect(titleOnlyView(c, nc({ passesFilters: false })).head).toBe(
			"Left out: your filters do not keep this note.",
		);
		const typed = titleOnlyView({ ...c, text: "walnut" }, nc({ shown: "Titles" }));
		expect([typed.tone, typed.head]).toEqual(["warn", "Title only is on: only note names are searched."]);
		expect(titleOnlyView({ ...c, text: "walnut" }, null).head).toBe(
			"Title only is on: only note names are searched.",
		);
	});

	it("a listed note Jet has not indexed yet is listed, and says why, not left out", () => {
		const r0 = () => words("", "Projects/Kiosk rollout.md");
		const health = { text: "", scoped: true, scopeNames: ["Health"] };
		const fresh = words("", "Health/New run.md");
		expect(fresh.kind === "words" && fresh.note?.indexed).toBe(false);
		const v = noteView(
			ctx(health),
			fresh,
			nc({ name: "New run", shown: "Recent", inScope: true, recent: "opened" }),
		);
		expect(v.tone).toBe("ok");
		expect(v.head).toBe("Listed as a recent note in Health: one you opened.");
		expect(v.notes).toEqual(["Jet has not indexed it yet: a search for its words finds it once it is indexed."]);
		// An exclude rule's note listed as recent: listed, the rule said beside it.
		const x = noteView(ctx(health), r0(), nc({ shown: "Recent", recent: "edited", excluded: true }));
		expect(x.head).toBe("Listed as a recent note in Health, by its last edit.");
		expect(x.notes).toEqual([
			"An exclude rule in Jet's settings leaves it out of the index: a search for its words never finds it.",
		]);
		// Listed by its name, with words typed: listed so, and not said to be indexed.
		const t = noteView(ctx(), words("walnut kiosk", "Health/New run.md"), nc({ shown: "Titles" }));
		expect(t.head).toBe('Listed under "Titles", not by the text.');
		// No table of where each word is: the index does not have its text to look in.
		expect(t.tables).toEqual([]);
		expect(t.notes).toEqual(["Jet has not indexed it yet: a search for its words finds it once it is indexed."]);
		// Not listed: still left out for it.
		expect(noteView(ctx(health), fresh, nc({ name: "New run" })).head).toBe(
			"Left out: Jet has not indexed this note yet.",
		);
	});

	it("says a note below the cut is below it", () => {
		const r = words("walnut kiosk", "Projects/Walnut kiosk pilot.md");
		const v = noteView(ctx({ limit: 0 }), { ...r, list: { ...r.list, limit: 0 } }, nc());
		expect(v.head).toMatch(/^Below the cut: ranked 1, and Jet lists the top 0/);
	});
});

describe("explaining by meaning", () => {
	const base = (over: Partial<MeaningExplanation> = {}): MeaningExplanation => ({
		kind: "meaning",
		on: true,
		model: "tiny",
		vectors: { have: 98, indexed: 100 },
		understood: true,
		list: { scored: 98, k: 50, best: 0.78, cut: 0.52 },
		note: { indexed: true, allowed: true, vector: "yes", rank: 2, score: 0.71 },
		...over,
	});
	const c = ctx({ mode: "meaning", text: "how do I finish the cabinet" });

	it("says where a note is, and how close", () => {
		const v = noteView(c, base(), nc());
		expect(v.tone).toBe("ok");
		expect(v.head).toBe("Ranked 2 of 50, close in meaning.");
		expect(v.detail).toBe("Its closeness is 0.71; the last listed is at 0.52.");
	});

	it("says a far note is too far, and a note without its meaning is waiting", () => {
		const far = noteView(
			c,
			base({ note: { indexed: true, allowed: true, vector: "yes", rank: 212, score: 0.31 } }),
			nc(),
		);
		expect(far.head).toBe("Not listed: it is too far from the question.");
		expect(far.detail).toContain("Ranked 212");
		const wait = noteView(
			c,
			base({ note: { indexed: true, allowed: true, vector: "waiting", rank: null, score: null } }),
			nc(),
		);
		expect(wait.head).toBe("Not listed: its meaning has not been read yet.");
		expect(wait.detail).toBe("2 notes still wait for it. Jet reads them in the background.");
		const none = noteView(
			c,
			base({ note: { indexed: true, allowed: true, vector: "none", rank: null, score: null } }),
			nc(),
		);
		expect(none.head).toBe("Not listed: the model knows no word of this note.");
	});

	it("says meaning is not ready, or that the question is not understood", () => {
		expect(noteView(c, base({ on: false }), nc()).head).toBe("Search by meaning is not ready.");
		expect(searchView(c, base({ on: false })).head).toBe("Search by meaning is not ready.");
		const v = searchView(c, base({ understood: false }));
		expect(v.head).toBe("The model knows none of the words of this search.");
	});

	it("says what the search lists, and the model", () => {
		const v = searchView(c, base());
		expect(v.head).toBe("50 notes listed, the closest first.");
		expect(v.tables[0]?.rows[1]?.[1]?.text).toBe("98 of 100");
	});
});

describe("what a report may hold", () => {
	it("shows tags instead of the words and the note's name", () => {
		const n = tagNames();
		const r = words("walnut kiosk", "Projects/Kiosk rollout.md");
		const lines = viewLines(noteView(ctx(), r, nc(), n)).join("\n");
		expect(lines).not.toMatch(/walnut|kiosk|rollout/i);
		expect(lines).toContain('Left out: it has "word#2" but not "word#1".');
	});

	it("shows the words when the names are allowed", () => {
		const r = words("walnut kiosk", "Projects/Kiosk rollout.md");
		expect(viewLines(noteView(ctx(), r, nc(), realNames)).join("\n")).toContain('"walnut"');
	});

	it("keeps the last-word mark and how the search was set in the report's lines", () => {
		const r = words("walnut kiosk", null);
		const lines = viewLines(searchView(ctx(), r));
		expect(lines.some((l) => l.includes("kiosk (last word)"))).toBe(true);
		expect(lines.slice(-4)).toEqual([
			"Searched: by words",
			"Where: everywhere",
			"Filters: none",
			"Order: best match, top 50 listed",
		]);
	});

	it("never uses a dash as punctuation in what it says", () => {
		const r = words("walnut kiosk", "Projects/Kiosk rollout.md");
		const all = [searchView(ctx(), r), noteView(ctx(), r, nc())].flatMap(viewLines).join("\n");
		expect(all).not.toMatch(/—| – /);
	});
});
