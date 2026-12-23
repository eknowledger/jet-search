import { describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { Explainer, type ExplainRequest } from "../src/explain/explainer";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { parseQuery, withEitherPaths } from "../src/engine/query";
import type { EitherWire } from "../src/worker/protocol";
import type { JetClient } from "../src/worker/jet-client";
import { Ranks } from "../src/pins/ranks";

const NOW = Date.now();
const note = (path: string, text: string): NoteInput => ({
	path,
	mtime: NOW - 3 * 86_400_000,
	...fieldsFromMarkdown(path, text),
});

/** A client whose worker is a real engine, so the facts are real. */
const rig = (
	texts: Record<string, string>,
	over: {
		exclude?: string[];
		progress?: { done: number; total: number } | null;
		meaning?: () => Promise<boolean>;
		ranks?: Ranks | null;
	} = {},
) => {
	const engine = new JetEngine();
	engine.build(Object.entries(texts).map(([p, t]) => note(p, t)));
	const app = new App();
	for (const p of Object.keys(texts)) app.vault.files.set(p, new TFile(p));
	(app.vault as unknown as { cachedRead: (f: TFile) => Promise<string> }).cachedRead = (f) =>
		Promise.resolve(texts[f.path] ?? "");
	const asked: Array<Record<string, unknown>> = [];
	const client = {
		explain: (o: {
			text: string;
			path: string | null;
			limit: number;
			allow?: string[];
			scope?: unknown;
			either?: EitherWire;
		}) => {
			asked.push(o);
			const allow = o.allow ? new Set(o.allow) : undefined;
			const { q, sets } = withEitherPaths(parseQuery(o.text), o.either);
			return Promise.resolve(
				engine.explain(q, o.path, {
					limit: o.limit,
					now: NOW,
					allow: allow ? (p) => allow.has(p) : undefined,
					...(sets.length ? { sets } : {}),
				}),
			);
		},
	} as unknown as JetClient;
	let ensured = 0;
	const explainer = new Explainer({
		app,
		client,
		ensure: () => {
			ensured++;
			return Promise.resolve();
		},
		ensureMeaning: over.meaning,
		progress: () => over.progress ?? null,
		excluded: () => over.exclude ?? [],
		ranks: () => over.ranks ?? null,
	});
	return { explainer, asked, ensured: () => ensured, app };
};

const req = (over: Partial<ExplainRequest> = {}): ExplainRequest => ({
	text: "walnut kiosk",
	mode: "words",
	filters: [],
	sort: "Best match",
	byRelevance: true,
	path: null,
	name: "",
	shown: null,
	inScope: null,
	narrowed: null,
	...over,
});

const texts = {
	"Projects/Walnut kiosk pilot.md": "walnut kiosk pilot notes",
	"Projects/Kiosk rollout.md": "the kiosk goes to six shops",
	"Private/Kiosk secrets.md": "walnut kiosk codes",
};

describe("the explainer", () => {
	it("says a pinned note is pinned, and asks with a folder the search lies inside ranked normally", async () => {
		const ranks = Ranks.of({ pinned: ["Projects/Walnut kiosk pilot.md"], notes: [], folders: ["Private"] });
		const { explainer, asked } = rig(texts, { ranks });
		const x = await explainer.run(req({ path: "Projects/Walnut kiosk pilot.md", name: "Walnut kiosk pilot" }));
		expect(x.note?.notes[0]).toBe("Pinned: it comes first in its section.");
		expect(asked[0]?.normal).toBeUndefined();
		const inside = new Set(["Private/Kiosk secrets.md"]);
		const y = await explainer.run(
			req({ path: "Private/Kiosk secrets.md", name: "Kiosk secrets", inScope: inside, narrowed: inside }),
		);
		expect(asked[1]?.normal).toEqual(["Private"]);
		expect(y.note?.notes.join(" ")).not.toMatch(/ranked lower/);
	});

	it("in Best match only, sorted by date or name, explains the plain results: no pin, no lower rank", async () => {
		const ranks = Ranks.of({ pinned: ["Projects/Walnut kiosk pilot.md"], notes: [], folders: ["Private"] });
		const { explainer, asked } = rig(texts, { ranks });
		const x = await explainer.run(
			req({
				path: "Projects/Walnut kiosk pilot.md",
				name: "Walnut kiosk pilot",
				sort: "Last edited: newest first",
				byRelevance: false,
				plain: true,
			}),
		);
		expect(asked[0]?.plain).toBe(true);
		expect(x.note?.notes.join(" ")).not.toMatch(/Pinned|ranked lower/);
		const y = await explainer.run(req({ path: "Private/Kiosk secrets.md", name: "Kiosk secrets", plain: true }));
		expect(asked[1]?.plain).toBe(true);
		expect(y.note?.notes.join(" ")).not.toMatch(/ranked lower/);
	});

	it("opens the index first, then asks the worker once", async () => {
		const { explainer, asked, ensured } = rig(texts);
		const x = await explainer.run(req());
		expect(ensured()).toBe(1);
		expect(asked).toHaveLength(1);
		expect(x.note).toBeNull();
		expect(x.search.head).toMatch(/hold every word/);
	});

	it("loads the model before explaining by meaning, and never for words", async () => {
		let loaded = 0;
		const meaning = () => {
			loaded++;
			return Promise.resolve(true);
		};
		const words = rig(texts, { meaning });
		await words.explainer.run(req());
		expect(loaded).toBe(0);
		const m = rig(texts, { meaning });
		await m.explainer.run(req({ mode: "meaning" })).catch(() => undefined);
		expect(loaded).toBe(1);
	});

	it("explains a note left out for a missing word", async () => {
		const { explainer } = rig(texts);
		const x = await explainer.run(req({ path: "Projects/Kiosk rollout.md", name: "Kiosk rollout" }));
		expect(x.note?.head).toBe('Left out: it has "kiosk" but not "walnut".');
	});

	it("says a note in an exclude rule is left out by it", async () => {
		const { explainer } = rig(texts, { exclude: ["Private"] });
		const x = await explainer.run(req({ path: "Private/Kiosk secrets.md", name: "Kiosk secrets" }));
		expect(x.note?.head).toMatch(/exclude rule/);
	});

	it("passes the scope to the worker, or the notes the filters kept in its place", async () => {
		const a = rig(texts);
		await a.explainer.run(req({ scope: "s1" }));
		expect(a.asked[0]?.scope).toBe("s1");
		expect(a.asked[0]?.allow).toBeUndefined();
		const b = rig(texts);
		await b.explainer.run(req({ scope: "s1", narrowed: new Set(["Projects/Walnut kiosk pilot.md"]) }));
		expect(b.asked[0]?.scope).toBeUndefined();
		expect(b.asked[0]?.allow).toEqual(["Projects/Walnut kiosk pilot.md"]);
	});

	it("says a note outside the scope is outside it, and one the filters drop is dropped by them", async () => {
		const { explainer } = rig(texts);
		const inside = new Set(["Projects/Walnut kiosk pilot.md"]);
		const x = await explainer.run(
			req({ path: "Projects/Kiosk rollout.md", name: "Kiosk rollout", scope: "s1", inScope: inside }),
		);
		expect(x.note?.head).toMatch(/outside the scope/);
		const y = await explainer.run(
			req({ path: "Projects/Kiosk rollout.md", name: "Kiosk rollout", narrowed: inside }),
		);
		expect(y.note?.head).toMatch(/filters do not keep/);
	});

	it("says a note without the quoted phrase is left out for it", async () => {
		const { explainer } = rig({ "A.md": "walnut here and kiosk there", "B.md": "walnut kiosk together" });
		const x = await explainer.run(req({ text: '"walnut kiosk"', path: "A.md", name: "A" }));
		expect(x.note?.head).toBe("Left out: it does not hold the quoted phrase.");
		const y = await explainer.run(req({ text: '"walnut kiosk"', path: "B.md", name: "B" }));
		expect(y.note?.tone).toBe("ok");
	});

	it("says the index is still being built, for a note it does not have yet", async () => {
		const { explainer } = rig(texts, { progress: { done: 10, total: 100 } });
		const x = await explainer.run(req({ path: "Elsewhere/New.md", name: "New" }));
		expect(x.note?.head).toBe("Left out: Jet has not indexed this note yet.");
		expect(x.note?.detail).toMatch(/10 of 100/);
	});

	it("says a recent note of the scope, made since the index was read, is listed as one", async () => {
		const { explainer, app } = rig(texts);
		// In the vault, not yet in the index.
		app.vault.files.set("Health/New run.md", new TFile("Health/New run.md"));
		const x = await explainer.run(
			req({
				text: "",
				scope: "health",
				scopeNames: ["Health"],
				path: "Health/New run.md",
				name: "New run",
				shown: "Recent",
				recent: "opened",
				inScope: new Set(["Health/New run.md"]),
			}),
		);
		expect(x.note?.head).toBe("Listed as a recent note in Health: one you opened.");
		expect(x.note?.notes).toEqual([
			"Jet has not indexed it yet: a search for its words finds it once it is indexed.",
		]);
		expect(x.search.head).toBe("No word typed: the notes in Health are listed.");
	});

	it("says a pinned recent note of the scope keeps its place, and a lowered folder the scope lies in nothing", async () => {
		const ranks = Ranks.of({ pinned: ["Projects/Kiosk rollout.md"], notes: [], folders: ["Private"] });
		const { explainer } = rig(texts, { ranks });
		const recent = (path: string, inScope: string[]) =>
			explainer.run(
				req({
					text: "",
					scope: "work",
					scopeNames: ["Work"],
					path,
					name: "",
					shown: "Recent",
					recent: "opened",
					inScope: new Set(inScope),
				}),
			);
		const x = await recent("Projects/Kiosk rollout.md", ["Projects/Kiosk rollout.md"]);
		expect(x.note?.head).toBe("Listed as a recent note in Work: one you opened.");
		expect(x.note?.notes).toEqual([
			"Pinned: with nothing typed it keeps its place among the recent notes, and comes first in its section once you search.",
		]);
		// A scope inside the lowered folder ranks its notes normally, as a search in it would.
		const y = await recent("Private/Kiosk secrets.md", ["Private/Kiosk secrets.md"]);
		expect(y.note?.notes).toEqual([]);
		// The lowered folder seen from a wider scope: said so.
		const z = await recent("Private/Kiosk secrets.md", ["Private/Kiosk secrets.md", "Projects/Kiosk rollout.md"]);
		expect(z.note?.notes).toEqual([
			"In Private, ranked lower: with nothing typed it keeps its place among the recent notes, and is listed at the end once you search.",
		]);
	});

	it("says a note listed by a filter alone, nothing typed, is listed because the filter keeps it", async () => {
		const { explainer } = rig(texts);
		const x = await explainer.run(
			req({
				text: "",
				filters: [{ kind: "tag", tag: "#kiosk" }],
				path: "Projects/Kiosk rollout.md",
				name: "Kiosk rollout",
				shown: "Results",
				narrowed: new Set(["Projects/Kiosk rollout.md", "Projects/Walnut kiosk pilot.md"]),
			}),
		);
		expect([x.note?.tone, x.note?.head]).toEqual(["ok", "Listed: this filter keeps it."]);
		expect(x.note?.detail).toBe("No word typed: with no word to rank by, the ones edited last come first.");
		expect(x.lines(true).join("\n")).not.toMatch(/another way|answers to a question/);
		expect(x.search.head).toBe("No word typed: the notes this filter keeps are listed.");
	});

	it("says a note listed by a filter alone with Title only on is listed because the filter keeps it", async () => {
		const ranks = Ranks.of({ pinned: ["Projects/Kiosk rollout.md"], notes: [], folders: [] });
		const { explainer, asked } = rig(texts, { ranks });
		const x = await explainer.run(
			req({
				text: "",
				filters: [{ kind: "tag", tag: "#kiosk" }, { kind: "title" }],
				path: "Projects/Kiosk rollout.md",
				name: "Kiosk rollout",
				shown: "Results",
				narrowed: new Set(["Projects/Kiosk rollout.md", "Projects/Walnut kiosk pilot.md"]),
			}),
		);
		expect([x.note?.tone, x.note?.head]).toEqual(["ok", "Listed: this filter keeps it."]);
		expect(x.note?.notes).toEqual(["Pinned: it comes first in its section."]);
		expect(x.search.head).toBe("No word typed: the notes this filter keeps are listed.");
		// Names only: the worker is still not asked.
		expect(asked).toEqual([]);
	});

	it("says a recent note of scopes joined by and is in all of them, of scopes on together in any", async () => {
		const { explainer } = rig(texts);
		const ask = (scope: ExplainRequest["scope"]) =>
			explainer.run(
				req({
					text: "",
					scope,
					scopeNames: ["Health", "Half Marathon"],
					path: "Projects/Kiosk rollout.md",
					name: "Kiosk rollout",
					shown: "Recent",
					recent: "edited",
					inScope: new Set(["Projects/Kiosk rollout.md"]),
				}),
			);
		expect((await ask(["health", "hm"])).note?.head).toBe(
			"Listed as a recent note in Health or Half Marathon, by its last edit.",
		);
		expect((await ask({ all: ["health", "hm"] })).note?.head).toBe(
			"Listed as a recent note in Health and Half Marathon, by its last edit.",
		);
	});

	it("gives report lines with tags for the words and the note, and the words only when allowed", async () => {
		const { explainer } = rig(texts);
		const x = await explainer.run(req({ path: "Projects/Kiosk rollout.md", name: "Kiosk rollout" }));
		const tagged = x.lines(false).join("\n");
		expect(tagged).not.toMatch(/walnut|kiosk|rollout/i);
		expect(tagged).toContain("word#");
		expect(x.lines(true).join("\n")).toContain('search "walnut kiosk"');
		expect(x.lines(true).join("\n")).toContain('"walnut"');
	});

	it("puts the scope and each filter in the report, by their values only when names are allowed", async () => {
		const { explainer } = rig(texts);
		const x = await explainer.run(
			req({
				scope: "s1",
				scopeNames: ["Cobalt"],
				filters: [
					{ kind: "tag", tag: "#journal" },
					{ kind: "edited", days: 30 },
					{ kind: "prop", key: "status", value: "open" },
					{ kind: "path", prefix: "Projects" },
					{ kind: "links", name: "Atlas" },
					{ kind: "title" },
				],
				text: "walnut kiosk ",
			}),
		);
		const real = x.lines(true).join("\n");
		expect(real).toContain('search "walnut kiosk"');
		expect(real).toContain("Where: in Cobalt");
		expect(real).toContain(
			"Filters: tag #journal, edited past 30 days, status open, in folder Projects, links to Atlas",
		);
		expect(real).toContain("Searched: by words, note names only");
		expect(real).toContain("Order: best match, top 50 listed");
		const tagged = x.lines(false).join("\n");
		expect(tagged).not.toMatch(/Cobalt|journal|status|open|Projects|Atlas/);
		expect(tagged).toContain("Where: in scope#1");
		expect(tagged).toContain("Filters: tag, edited past 30 days, property, in folder, links to a note");
	});

	it("joins several scopes the way the list takes them: any of them, or all when joined by and", async () => {
		const { explainer } = rig(texts);
		const ask = (scope: ExplainRequest["scope"]) =>
			explainer.run(
				req({
					text: "",
					scope,
					scopeNames: ["Health", "Half Marathon"],
					inScope: new Set(["Projects/Kiosk rollout.md"]),
				}),
			);
		const any = await ask(["health", "hm"]);
		expect(any.search.head).toBe("No word typed: the notes in Health or Half Marathon are listed.");
		expect(any.lines(true).join("\n")).toContain("Where: in Health or Half Marathon");
		const all = await ask({ all: ["health", "hm"] });
		expect(all.search.head).toBe("No word typed: the notes in Health and Half Marathon are listed.");
		expect(all.lines(true).join("\n")).toContain("Where: in Health and Half Marathon");
	});

	it("says a scope that holds no note holds none", async () => {
		const { explainer } = rig(texts);
		const x = await explainer.run(
			req({ text: "", scope: "health", scopeNames: ["Health"], inScope: new Set<string>() }),
		);
		expect(x.search.tone).toBe("ok");
		expect(x.search.head).toBe("No word typed: Health holds no note, so nothing is listed.");
		// Title only on: the same, not the Title only warning.
		const title = await explainer.run(
			req({
				text: "",
				scope: "health",
				scopeNames: ["Health"],
				filters: [{ kind: "title" }],
				inScope: new Set<string>(),
			}),
		);
		expect(title.search.tone).toBe("ok");
		expect(title.search.head).toBe("No word typed: Health holds no note, so nothing is listed.");
		const both = await explainer.run(
			req({
				text: "",
				scope: { all: ["health", "hm"] },
				scopeNames: ["Health", "Half Marathon"],
				inScope: new Set<string>(),
			}),
		);
		expect(both.search.head).toBe(
			"No word typed: no note is in both Health and Half Marathon, so nothing is listed.",
		);
	});

	it("an and search with one of its scopes deleted: says the search as it now is, not that a scope left is empty", async () => {
		const { explainer } = rig(texts);
		const run = (text: string, scope: { all: string[] } | string[]) =>
			explainer.run(
				req({
					text,
					scope,
					scopeNames: ["Health"],
					...("all" in scope ? { scopesGone: 1 } : {}),
					inScope: new Set<string>(),
				}),
			);
		const none = await run("", { all: ["health", "gone"] });
		expect(none.search.head).toBe(
			"No word typed: no note is in both Health and a deleted scope, so nothing is listed.",
		);
		const typed = await run("walnut", { all: ["health", "gone"] });
		expect([typed.search.tone, typed.search.head]).toEqual([
			"ok",
			"No note is in both Health and a deleted scope, so nothing is listed.",
		]);
		expect(typed.lines(true).join("\n")).toContain("Where: in Health and a deleted scope");
		// Joined by "or": the scope left is said as today.
		const or = await run("", ["health", "gone"]);
		expect(or.search.head).toBe("No word typed: Health holds no note, so nothing is listed.");
		expect(or.lines(true).join("\n")).toContain("Where: in Health");
	});

	it("a scope whose last note was just deleted, before Jet catches up: it holds no note, words typed or not", async () => {
		const { explainer } = rig(texts);
		// The scope still names the note; the vault no longer has it.
		const run = (text: string) =>
			explainer.run(req({ text, scope: "hazel", scopeNames: ["Hazel"], inScope: new Set(["Hazel/Gone.md"]) }));
		expect((await run("")).search.head).toBe("No word typed: Hazel holds no note, so nothing is listed.");
		const typed = await run("walnut");
		expect([typed.search.tone, typed.search.head]).toEqual(["ok", "Hazel holds no note, so no note is listed."]);
	});

	it("says a scope that holds no note holds none, with words typed too", async () => {
		const { explainer } = rig(texts);
		const x = await explainer.run(
			req({ text: "walnut", scope: "health", scopeNames: ["Health"], inScope: new Set<string>() }),
		);
		expect([x.search.tone, x.search.head]).toEqual(["ok", "Health holds no note, so no note is listed."]);
		expect(x.lines(true).join("\n")).toContain("Where: in Health");
		// Title only on: the same, not the Title only warning.
		const title = await explainer.run(
			req({
				text: "walnut",
				scope: "health",
				scopeNames: ["Health"],
				filters: [{ kind: "title" }],
				inScope: new Set<string>(),
			}),
		);
		expect([title.search.tone, title.search.head]).toEqual(["ok", "Health holds no note, so no note is listed."]);
		const both = await explainer.run(
			req({
				text: "walnut",
				scope: { all: ["health", "hm"] },
				scopeNames: ["Health", "Half Marathon"],
				inScope: new Set<string>(),
			}),
		);
		expect(both.search.head).toBe("No note is in both Health and Half Marathon, so nothing is listed.");
	});

	it("says there is no scope and no filter in so many words", async () => {
		const { explainer } = rig(texts);
		const lines = (await explainer.run(req())).lines(false).join("\n");
		expect(lines).toContain("Where: everywhere");
		expect(lines).toContain("Filters: none");
	});
});

describe("explaining a search with either-or chips", () => {
	it("sends the chips, says each choice's notes, and keeps the words out of the report without names", async () => {
		const { explainer, asked } = rig(texts);
		const chip = { kind: "either" as const, choices: [{ text: "pilot" }, { text: "shops" }] };
		const x = await explainer.run(
			req({ text: "kiosk ", filters: [chip], either: [[{ text: "pilot" }, { text: "shops" }]] }),
		);
		expect(asked[0]?.either).toEqual([[{ text: "pilot" }, { text: "shops" }]]);
		expect(x.search.notes).toContain("Either word: pilot (1 note) · shops (1 note)");
		const report = x.lines(false).join("\n");
		expect(report).not.toContain("pilot");
		expect(report).not.toContain("shops");
		expect(report).toContain("a word or a word");
	});
});
