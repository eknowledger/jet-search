import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, fieldsFromRaw, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { runPhrases } from "../src/engine/analyzer";
import { parseQuery } from "../src/engine/query";
import { ALL_LANGUAGES, languageBit } from "../src/engine/language";
import type { StemLanguage } from "../src/engine/stem";
import { buildSegment, mergeSegments, Segment } from "../src/engine/segment";
import { ByteWriter, readVarint } from "../src/engine/varint";

const note = (path: string, text: string, mtime = 0): NoteInput => ({ path, mtime, ...fieldsFromMarkdown(path, text) });
const paths = (e: JetEngine, q: string, now = 0): string[] => e.query(parseQuery(q), { now }).hits.map((h) => h.path);

const corpus = (): NoteInput[] => [
	note("Cobalt.md", "# Cobalt\nThe redesigned runtime with a light frame."),
	note("Pebble.md", "# Pebble\nThe runtime rebuild. Cobalt is related."),
	note("Notes/Lunch.md", "Sandwich and soup."),
	note("NebulaSDK.md", "# NebulaSDK\nThe SDK and its proxy."),
];
const engine = (notes = corpus()): JetEngine => {
	const e = new JetEngine();
	e.build(notes);
	return e;
};

describe("varint", () => {
	it("round-trips numbers of every size", () => {
		const w = new ByteWriter();
		const xs = [0, 1, 127, 128, 300, 16_383, 16_384, 2 ** 21, 2 ** 31 + 5, 2 ** 32 - 1];
		for (const x of xs) w.varint(x);
		const b = w.bytes();
		const at = { pos: 0 };
		expect(xs.map(() => readVarint(b, at))).toEqual(xs);
		expect(at.pos).toBe(b.length);
	});
});

describe("segment (index v4)", () => {
	it("stores sorted terms, postings and docs, and reads them back from one buffer", () => {
		const notes = corpus();
		const seg = new Segment(buildSegment(notes, () => 0));
		expect(seg.docCount).toBe(4);
		expect(seg.terms).toEqual([...seg.terms].sort());
		expect(seg.paths).toEqual(notes.map((n) => n.path));
		const t = seg.terms.indexOf("runtime");
		const docs: number[] = [];
		seg.forBody(t, (d) => docs.push(d));
		expect(docs).toEqual([0, 1]);
		// The name as whole words, for the exact-name boost (its compound parts are in the terms).
		expect(seg.names[3]).toBe("nebulasdk");
	});

	it("keeps each note's languages, through a merge", () => {
		const notes = [
			note("fr.md", "Nous avons déplacé la réunion à jeudi parce que la moitié de l'équipe était en voyage."),
			note("en.md", "We moved the meeting to Thursday because half of the team was away on a trip."),
			note("x.md", "Walnut kiosk"),
		];
		const seg = new Segment(buildSegment(notes, () => 0));
		const fr = languageBit("fr");
		const en = languageBit("en");
		expect([seg.langs[0]! & (fr | en), seg.langs[1]! & (fr | en), seg.langs[2]]).toEqual([fr, en, ALL_LANGUAGES]);
		const merged = new Segment(
			mergeSegments([{ seg, dead: Uint8Array.of(1, 0, 0), path: (d) => seg.paths[d] as string }]),
		);
		expect([...merged.langs]).toEqual([seg.langs[1], seg.langs[2]]);
	});

	it("refuses a buffer that is not an index", () => {
		expect(() => new Segment(new ArrayBuffer(256))).toThrow();
	});
});

describe("Jet engine ranking", () => {
	it("ranks the note named by the query first", () => {
		expect(paths(engine(), "cobalt")).toEqual(["Cobalt.md", "Pebble.md"]);
	});

	it("needs every word when some note has them all, else any", () => {
		expect(paths(engine(), "runtime frame ")).toEqual(["Cobalt.md"]);
		expect(paths(engine(), "soup frame ").sort()).toEqual(["Cobalt.md", "Notes/Lunch.md"]);
	});

	it("excludes words after a minus", () => {
		expect(paths(engine(), "runtime -pebble")).toEqual(["Cobalt.md"]);
	});

	it("finds prefixes, one-letter typos and swapped letters", () => {
		const e = engine();
		expect(paths(e, "nebu")[0]).toBe("NebulaSDK.md");
		expect(paths(e, "nebulasdj ")[0]).toBe("NebulaSDK.md");
		expect(paths(e, "sandwhich ")[0]).toBe("Notes/Lunch.md");
		expect(paths(e, "nebual ")[0]).toBe("NebulaSDK.md");
	});

	it("puts exact matches above typo matches", () => {
		const e = engine([note("a.md", "the speech model"), note("b.md", "the speach model")]);
		const hits = e.query(parseQuery("speech ")).hits;
		expect(hits.map((h) => [h.path, h.edits])).toEqual([
			["a.md", 0],
			["b.md", 1],
		]);
	});

	it("leaves typos out for a word the vault has: world never brings would or words", () => {
		const e = engine([
			...["a", "b", "c"].map((x) => note(`World ${x}.md`, `Notes on the garden plan ${x}.`)),
			...["d", "e", "f", "g"].map((x) => note(`Other ${x}.md`, `It would take more words, a workday ${x}.`)),
		]);
		const world = ["World a.md", "World b.md", "World c.md"];
		expect(paths(e, "world").sort()).toEqual(world);
		expect(paths(e, "world ").sort()).toEqual(world);
		// A misspelling the vault does not have still finds it.
		expect(paths(e, "wrold ").sort()).toEqual(world);
	});

	it("lets a strong name match one typo away beat a weak exact match", () => {
		const e = engine([
			note("Lantern Atlas.md", "# Lantern Atlas\nThe lantern atlas reference."),
			note("Daily.md", "Someone wrote lanern once in a long daily note about other things entirely."),
		]);
		expect(paths(e, "lanern ")[0]).toBe("Lantern Atlas.md");
		const old = e.query(parseQuery("lanern "), { editsFirst: true }).hits.map((h) => h.path);
		expect(old[0]).toBe("Daily.md");
	});

	it("puts a note named for the words above one that only mentions them often", () => {
		const chatty = Array.from({ length: 40 }, () => "cobalt runtime cobalt runtime").join("\n");
		const e = engine([note("Cobalt.md", "# Cobalt\nThe runtime."), note("Daily.md", chatty)]);
		expect(paths(e, "cobalt runtime")).toEqual(["Cobalt.md", "Daily.md"]);
	});

	it("puts the note titled just the word above a longer title with it", () => {
		const e = engine([
			note("Willow.md", "The Willow program."),
			note("Part 2 — Atlas Willow Runtime Before and Around Lantern.md", "Willow willow willow, runtime notes."),
		]);
		expect(paths(e, "willow")[0]).toBe("Willow.md");
	});

	it("ranks a title starting with the query above one that only contains it", () => {
		const e = engine([
			note("Alfred to Launcher Migration.md", "launcher launcher launcher"),
			note("Launcher Setup Plan.md", "setup"),
		]);
		expect(paths(e, "launcher")[0]).toBe("Launcher Setup Plan.md");
	});

	it("boosts recent notes over equal older ones", () => {
		const now = 100 * 86_400_000;
		const e = engine([note("old.md", "topic", 0), note("new.md", "topic", now)]);
		expect(paths(e, "topic", now)).toEqual(["new.md", "old.md"]);
	});

	it("finds a word's compound part: nebula finds NebulaSDK", () => {
		expect(paths(engine(), "nebula ")).toContain("NebulaSDK.md");
	});

	it("keeps results to the allowed notes", () => {
		const hits = engine().query(parseQuery("runtime"), { allow: (p) => p.startsWith("P") }).hits;
		expect(hits.map((h) => h.path)).toEqual(["Pebble.md"]);
	});
});

describe("Jet engine: a word the vault has in only a few notes", () => {
	const filler = (n: number): NoteInput[] =>
		Array.from({ length: n }, (_, i) =>
			note(`Daily/Day ${i}.md`, `# Day ${i}\nGroceries, laundry and a long walk.`),
		);

	it("puts the notes that hold the exact word above notes with a word form in their name", () => {
		const e = engine([
			...filler(40),
			note("Trip to the coast.md", "# Trip to the coast\nPacking list."),
			note("Trip budget.md", "# Trip budget\nFuel and food."),
			note("Day trip ideas.md", "# Day trip ideas\nBeaches and hills."),
			note("Trip notes.md", "# Trip notes\nWhat to see."),
			note("Lens guide.md", "# Lens guide\nA small prime is easy to carry on trips."),
		]);
		expect(paths(e, "trips").slice(0, 3)).toContain("Lens guide.md");
	});

	it("puts the exact word above words one letter off in headings and text", () => {
		const e = engine([
			...filler(40),
			note("Plan.md", "# Plan\n## Wait list\nWho is next. Wait for the call."),
			note("Bins.md", "# Bins\n## Waste sorting\nBags and bins."),
			note("Clinic.md", "# Clinic\n## Waiting room\nA chair and a table. Waits are short."),
			note("Supply ship.md", "# Supply ship\nThe rope reached his waist."),
		]);
		expect(paths(e, "waist")[0]).toBe("Supply ship.md");
	});

	it("keeps a note named after the word form first when the exact word is common", () => {
		const body = (i: number): NoteInput => note(`Log ${i}.md`, `# Log ${i}\nTwo trips this month.`);
		const e = engine([...filler(40), note("Trip.md", "# Trip\nWhere to go."), body(1), body(2), body(3), body(4)]);
		expect(paths(e, "trips")[0]).toBe("Trip.md");
	});
});

describe("Jet engine: a word typed with a typo, still being typed", () => {
	const filler = (n: number): NoteInput[] =>
		Array.from({ length: n }, (_, i) =>
			note(`Daily/Day ${i}.md`, `# Day ${i}\nGroceries, laundry and a long walk.`),
		);
	const vault = (): JetEngine =>
		engine([
			...filler(40),
			note("Server notes.md", "# Server notes\n## Commands\nA list of commands to restart it."),
			note("Backup notes.md", "# Backup notes\n## Commands\nThe commands for each job."),
			note("Outage.md", "# Outage\nRun the command again after a restart."),
		]);

	it("puts a whole word one edit away above longer words that start like it", () => {
		expect(paths(vault(), "comand")[0]).toBe("Outage.md");
	});

	it("still finds longer words by a typo in the part typed so far", () => {
		expect(paths(vault(), "comnan")).toEqual(expect.arrayContaining(["Server notes.md", "Backup notes.md"]));
	});

	it("still finds longer words by the start of the word", () => {
		expect(paths(vault(), "comman")).toEqual(
			expect.arrayContaining(["Server notes.md", "Backup notes.md", "Outage.md"]),
		);
	});
});

describe("Jet engine updates (base, delta, tombstones)", () => {
	it("follows replaced, deleted and renamed notes", () => {
		const e = engine();
		e.upsert(note("Notes/Lunch.md", "Pasta today."));
		expect(paths(e, "sandwich ")).toEqual([]);
		expect(paths(e, "pasta ")).toEqual(["Notes/Lunch.md"]);
		e.rename("Notes/Lunch.md", "Notes/Dinner.md");
		expect(paths(e, "pasta ")).toEqual(["Notes/Dinner.md"]);
		e.rename("Cobalt.md", "Projects/Cobalt.md");
		expect(paths(e, "frame ")).toEqual(["Projects/Cobalt.md"]);
		e.delete("Notes/Dinner.md");
		expect(paths(e, "pasta ")).toEqual([]);
		expect(e.size).toBe(3);
	});

	it("adds new notes and finds them with the others", () => {
		const e = engine();
		e.upsert(note("Late.md", "cobalt arrives late"));
		expect(paths(e, "cobalt")).toEqual(expect.arrayContaining(["Cobalt.md", "Pebble.md", "Late.md"]));
		expect(paths(e, "late ")).toEqual(["Late.md"]);
	});

	it("saves and loads, base and changes", () => {
		const e = engine();
		e.upsert(note("Late.md", "cobalt arrives late"));
		e.delete("Notes/Lunch.md");
		const { base, sidecar } = e.save();
		const back = new JetEngine();
		back.load(base.slice(0), sidecar);
		expect(back.size).toBe(4);
		expect(paths(back, "late ")).toEqual(["Late.md"]);
		expect(paths(back, "sandwich ")).toEqual([]);
		expect(paths(back, "cobalt")[0]).toBe("Cobalt.md");
	});
});

describe("query parsing", () => {
	it("splits words, exclusions and phrases, and knows when the last word is still being typed", () => {
		expect(parseQuery('cobalt "light frame" -pebble')).toEqual({
			words: ["cobalt", "light", "frame"],
			excluded: ["pebble"],
			phrases: ["light frame"],
			lastIsPrefix: false,
		});
		expect(parseQuery("cobalt ").lastIsPrefix).toBe(false);
		expect(parseQuery("tag:followup #important").words).toEqual(["followup", "important"]);
	});
});

describe("Jet engine segments (first build in batches, merge)", () => {
	const words = ["garden", "lantern", "orchard", "meadow", "harbor", "willow", "summit", "canyon", "river", "maple"];
	const gen = (n: number): NoteInput[] =>
		Array.from({ length: n }, (_, i) =>
			note(
				`notes/${words[i % 10]} ${i}.md`,
				`# ${words[(i * 3) % 10]} plan\n${words[(i * 7) % 10]} and ${words[(i * 5 + 1) % 10]} notes, entry ${i}. ${i % 4 ? "" : "rare quokka"}`,
				i * 1000,
			),
		);
	const queries = ["garden", "lantern plan", "quokka", "meadow notes", "harb", "summitt "];

	it("searches a batch as soon as it is added", () => {
		const e = new JetEngine();
		const notes = gen(40);
		e.addBatch(notes.slice(0, 20));
		expect(e.size).toBe(20);
		expect(e.query(parseQuery("quokka ")).hits.length).toBe(5);
		e.addBatch(notes.slice(20));
		expect(e.size).toBe(40);
		expect(e.query(parseQuery("quokka ")).hits.length).toBe(10);
	});

	it("merges batches into the same results as one build", () => {
		const notes = gen(60);
		const one = new JetEngine();
		one.build(notes);
		const many = new JetEngine();
		for (let i = 0; i < 60; i += 15) many.addBatch(notes.slice(i, i + 15));
		many.merge();
		expect(many.shape).toEqual({ segments: 1, pending: 0 });
		for (const q of queries) {
			const a = one.query(parseQuery(q), { now: 0 }).hits.map((h) => h.path);
			const b = many.query(parseQuery(q), { now: 0 }).hits.map((h) => h.path);
			expect(new Set(b)).toEqual(new Set(a));
		}
	});

	it("drops deleted and replaced notes when merging, and keeps renames and changes", () => {
		const notes = gen(30);
		const e = new JetEngine();
		e.addBatch(notes.slice(0, 15));
		e.addBatch(notes.slice(15));
		e.delete(notes[0]?.path as string);
		e.upsert(note(notes[1]?.path as string, "now about zebras"));
		e.rename(notes[2]?.path as string, "moved/renamed.md");
		e.merge();
		expect(e.size).toBe(29);
		expect(e.query(parseQuery("zebras ")).hits.map((h) => h.path)).toEqual([notes[1]?.path]);
		expect(e.mtimes().map(([p]) => p)).toContain("moved/renamed.md");
		expect(e.mtimes().map(([p]) => p)).not.toContain(notes[0]?.path);
		const { base, sidecar } = e.save();
		const back = new JetEngine();
		back.load(base.slice(0), sidecar);
		expect(back.size).toBe(29);
		expect(back.query(parseQuery("zebras ")).hits.map((h) => h.path)).toEqual([notes[1]?.path]);
	});

	it("asks for a merge with several segments or many changes", () => {
		const e = new JetEngine();
		e.addBatch(gen(10));
		expect(e.wantsMerge).toBe(false);
		e.addBatch(gen(20).slice(10));
		expect(e.wantsMerge).toBe(true);
		e.merge();
		expect(e.wantsMerge).toBe(false);
	});
});

describe("Jet engine word forms and compounds", () => {
	const notes = (): NoteInput[] => [
		note("run.md", "We run every morning."),
		note("running.md", "Running shoes and running water."),
		note("meeting.md", "The weekly meeting."),
		note("db.md", "Die Datenbankmigration der Datenbank lief gut."),
		note("other.md", "Something else entirely: the migrants."),
	];

	it("finds other forms of a word below the exact word, in the chosen languages only", () => {
		const e = engine(notes());
		const hits = e.query(parseQuery("running ")).hits.map((h) => h.path);
		expect(hits[0]).toBe("running.md");
		expect(hits).toContain("run.md");
		expect(paths(e, "meetings ")).toEqual(["meeting.md"]);
		// "run" is four edits from "running": only its word form finds it.
		e.configure({ stemming: [] });
		expect(paths(e, "running ")).not.toContain("run.md");
	});

	it("finds a compound by its part only when a compounding language is on", () => {
		const e = engine(notes());
		expect(paths(e, "migration ")).toEqual([]);
		e.configure({ stemming: ["en", "de"] });
		expect(paths(e, "migration ")).toEqual(["db.md"]);
		e.configure({ stemming: ["de"] });
		e.warm();
		expect(paths(e, "datenbank ")).toEqual(["db.md"]);
	});

	it("with English on, joins no short English word to another by another language's rules", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["en", "de", "es", "tr"] });
		e.build([note("A.md", "their list"), note("B.md", "listen within"), note("C.md", "ciudades grandes")]);
		expect(paths(e, "the ")).toEqual([]);
		expect(paths(e, "list ")).toEqual(["A.md"]);
		expect(paths(e, "with ")).toEqual([]);
		expect(paths(e, "ciudad ")).toEqual(["C.md"]);
	});

	it("takes no short word for a compound's part (cast is not in forecast)", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["en", "de"] });
		e.build([note("Weather.md", "the forecast for fore and aft"), note("Pan.md", "a cast iron pan")]);
		expect(paths(e, "cast ")).toEqual(["Pan.md"]);
	});
});

describe("an Excalidraw drawing", () => {
	// The drawing plugin keeps the scene as one long base64 line in a fenced block; it is data, not words.
	const blob = "N4KAkARALgngDg5QAuA9AigwvlqLJhGu8bVcA8BtAXQ".repeat(40);
	const drawing = (fence: string) =>
		`---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n## Text Elements\nLantern sketch ^a1b2\n\n%%\n## Drawing\n${fence}compressed-json\n${blob}\n${fence}\n%%\nafter the drawing`;

	it("indexes the text elements, not the compressed scene", () => {
		for (const fence of ["```", "````"]) {
			const { fields } = fieldsFromMarkdown("Ideas/Sketch.excalidraw.md", drawing(fence));
			expect(fields.body).toContain("lantern");
			expect(fields.body).toContain("after");
			expect(fields.body.some((t) => t.length > 40)).toBe(false);
		}
	});

	it("does the same for what Obsidian gathered", () => {
		const text = drawing("```");
		const raw = {
			path: "Sketch.excalidraw.md",
			mtime: 0,
			text,
			bodyStart: text.indexOf("# Excalidraw"),
			aliases: [],
			headings: [],
			tags: [],
			links: [],
			inLinks: 0,
		};
		const body = fieldsFromRaw(raw).fields.body;
		expect(body).toEqual([
			"excalidraw",
			"data",
			"text",
			"elements",
			"lantern",
			"sketch",
			"a1b2",
			"1",
			"2",
			"drawing",
			"after",
			"the",
			"drawing",
		]);
	});

	it("keeps a compressed block that never closes out too, and leaves other code blocks alone", () => {
		const open = fieldsFromMarkdown("a.md", `before\n\`\`\`compressed-json\n${blob}`).fields.body;
		expect(open).toEqual(["before"]);
		const code = fieldsFromMarkdown("b.md", '```json\n{"lantern": 1}\n```').fields.body;
		expect(code).toContain("lantern");
	});
});

describe("Jet engine spelling suggestion", () => {
	it("offers the spelling the vault uses for words it does not have, with how many notes it finds", () => {
		const e = engine([
			note("a.md", "The lantern room."),
			note("b.md", "A lantern and a lamp."),
			note("c.md", "Lanterns."),
		]);
		expect(e.suggest(parseQuery("lanterm room"))).toEqual({ text: "lantern room", notes: 1 });
		expect(e.suggest(parseQuery("lantern"))).toEqual({ text: null, notes: 0 });
		expect(e.suggest(parseQuery("zzzzqqq"))).toEqual({ text: null, notes: 0 });
	});
});

describe("mentions of a name", () => {
	it("counts notes with every word exactly: no prefixes, typos or word forms", () => {
		const e = engine([
			note("a.md", "Cobalt plans for the spring."),
			note("b.md", "The cobalt mine report."),
			note("c.md", "Cobalts and cobolt are not the word."),
			note("Cobalt/d.md", "Inside the folder, never naming it."),
			note("e.md", "Cobalt runtime notes."),
		]);
		expect(e.mentions(["cobalt"]).sort()).toEqual(["Cobalt/d.md", "a.md", "b.md", "e.md"]);
		expect(e.mentions(["cobalt", "runtime"])).toEqual(["e.md"]);
		expect(e.mentions(["missing"])).toEqual([]);
		expect(e.mentions([])).toEqual([]);
	});

	it("follows updates: a replaced note counts once, a deleted one not at all", () => {
		const e = engine([note("a.md", "Cobalt plans."), note("b.md", "Cobalt again.")]);
		e.upsert(note("a.md", "Still Cobalt, edited."));
		e.delete("b.md");
		expect(e.mentions(["cobalt"])).toEqual(["a.md"]);
	});
});

describe("for the answers re-rank (experiment)", () => {
	it("counts in how many live notes a word occurs, its forms once per note", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["en"] });
		e.build([
			note("A.md", "Two devices and one device."),
			note("B.md", "A device."),
			note("C.md", "Nothing here."),
		]);
		expect(e.docFreq(["devices", "nothing", "absent"])).toEqual([2, 1, 0]);
		e.delete("B.md");
		expect(e.docFreq(["device"])).toEqual([1]);
		e.upsert(note("D.md", "Devices again."));
		expect(e.docFreq(["device"])).toEqual([2]);
	});

	it("lists notes with some of the words too when asked, even when one has them all", () => {
		const e = engine();
		expect(paths(e, "runtime frame")).toEqual(["Cobalt.md"]);
		const any = e.query(parseQuery("runtime frame"), { now: 0, any: true }).hits.map((h) => h.path);
		expect(any[0]).toBe("Cobalt.md");
		expect(any).toContain("Pebble.md");
	});
});

describe("words held as typed", () => {
	it("counts a note's words spelled as typed, apart from word forms and prefixes", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["en", "ar"] });
		e.build([
			note("Soup.md", "حبة واحدة من الليمون"),
			note("Love.md", "ومن الحب يشرق نور"),
			note("Bare.md", "حب الوطن"),
			note("Runs.md", "She runs every morning."),
			note("Run.md", "A run in the park."),
		]);
		const exact = (q: string) =>
			Object.fromEntries(e.query(parseQuery(q), { now: 0 }).hits.map((h) => [h.path, h.exact]));
		// Typed with the article: the word with it, or the bare word, as typed; "حبة" is another word, and
		// not a form of it either (two letters and ة).
		expect(exact("الحب ")).toEqual({ "Love.md": 1, "Bare.md": 1 });
		expect(exact("run")).toMatchObject({ "Run.md": 1, "Runs.md": 0 });
		expect(exact("run park")["Run.md"]).toBe(2);
	});
});

describe("Persian and Urdu words", () => {
	it("take only Persian and Urdu word forms, not Arabic ones (ثانیه is not الثاني)", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["ar"] });
		e.build([
			note("Clock.md", "یک ثانیه صبر کن"),
			note("Arabic.md", "الفصل الثاني"),
			note("Many.md", "ثانیه‌ها گذشت"),
		]);
		// Found without guessing (a near spelling, which the list leaves out here, may still add الثاني).
		const sure = e.query(parseQuery("ثانیه "), { now: 0 }).hits.filter((h) => h.edits === 0);
		expect(sure.map((h) => h.path).sort()).toEqual(["Clock.md", "Many.md"]);
		expect(paths(e, "جامعه ")).toEqual([]);
	});

	it("join an Urdu singular with its plural and oblique forms", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["ar"] });
		e.build([note("Letters.md", "خلفاء کے مراسلوں میں"), note("One.md", "یہ مراسلہ")]);
		expect(paths(e, "مراسلہ ").sort()).toEqual(["Letters.md", "One.md"]);
	});

	it("read Pashto ګ as گ and ې as ی", () => {
		const e = new JetEngine();
		e.build([note("Jirga.md", "د جرګې غونډه"), note("Arg.md", "ارګ")]);
		expect(paths(e, "ارگ ")).toEqual(["Arg.md"]);
		expect(paths(e, "جرگی ")).toEqual(["Jirga.md"]);
	});
});

describe("Vietnamese tones", () => {
	it("put the word with the tones as typed first, and still find it typed without them", () => {
		const e = new JetEngine();
		e.build([note("Me.md", "tell me about it"), note("Mother.md", "mẹ của tôi"), note("Fund.md", "quỹ đầu tư")]);
		expect(paths(e, "mẹ ")[0]).toBe("Mother.md");
		const asTyped = e
			.query(parseQuery("mẹ "), { now: 0 })
			.hits.filter((h) => h.exact > 0)
			.map((h) => h.path);
		expect(asTyped).toEqual(["Mother.md"]);
		expect(paths(e, "quy ")).toEqual(["Fund.md"]);
	});
});

describe("checksums", () => {
	it("are no word's prefix or near spelling, but a typed hash finds its own", () => {
		const e = new JetEngine();
		e.build([
			note("Lock.md", "integrity zimt3e8a9c0d1f2b4a6c8e0d2f4a6b8c0d2e4f6a8b"),
			note("Spice.md", "zimtstern recipe"),
		]);
		expect(paths(e, "zimt")).toEqual(["Spice.md"]);
		expect(paths(e, "zimt3e8a")).toEqual(["Lock.md"]);
	});
});

describe("word forms by a note's language", () => {
	const EN = "Make a list of the things we need for the trip, and put the list on the fridge so everyone sees it.";
	const DE = "Wir schreiben die Listen für die Reise am Sonntag, und jeder bringt seine eigene Liste mit.";
	const built = (): JetEngine => {
		const e = new JetEngine();
		e.configure({ stemming: ["en", "de"] });
		e.build([note("Trip.md", EN), note("Reise.md", DE), note("Kiosk.md", "Kiosk list")]);
		return e;
	};

	it("count a language's forms only in notes in that language, or in notes too short to tell", () => {
		const e = built();
		// German rules make "listen" and "list" one word: not in an English note.
		expect(paths(e, "listen ").sort()).toEqual(["Kiosk.md", "Reise.md"]);
		expect(paths(e, "liste ")).toEqual(expect.arrayContaining(["Reise.md"]));
		expect(paths(e, "lists ")).toEqual(expect.arrayContaining(["Trip.md", "Kiosk.md"]));
	});

	it("still find a word being typed in every note, as its start", () => {
		expect(paths(built(), "list").sort()).toEqual(["Kiosk.md", "Reise.md", "Trip.md"]);
	});

	it("are explained as the search counts them", () => {
		const x = built().explain(parseQuery("listen "), "Trip.md", { limit: 50, now: 0 });
		expect(x.words[0]?.inNote).toBeNull();
		expect(x.words[0]?.notes.form).toBe(2);
	});

	it("leave out a note for an excluded word's forms only in its language", () => {
		expect(paths(built(), "the -listen")).toEqual(["Trip.md"]);
	});

	it("count in every note with one language of their letters on, as without languages told", () => {
		const FR = "Nous faisons du cooking le dimanche pour la semaine et nous mettons les plats dans le frigo.";
		const found = (stemming: StemLanguage[]): string[] => {
			const e = new JetEngine();
			e.configure({ stemming });
			e.build([note("Cuisine.md", FR), note("Kitchen.md", "We cooked a stew for the week and kept it cold.")]);
			return paths(e, "cooked ").sort();
		};
		expect(found(["en", "fr"])).toEqual(["Kitchen.md"]);
		expect(found(["en"])).toEqual(["Cuisine.md", "Kitchen.md"]);
		// Arabic's forms are all in its own letters: on beside English, they tell English notes from no other.
		expect(found(["en", "ar"])).toEqual(["Cuisine.md", "Kitchen.md"]);
	});
});

describe("excluded words", () => {
	it("leave out the notes with the word's forms too, and say which notes went", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["en"] });
		e.build([
			note("Backups with restic.md", "restic backups run every night"),
			note("Restic tips.md", "restic snapshots and prune"),
		]);
		const r = e.query(parseQuery("restic -backup"), { now: 0 });
		expect(r.hits.map((h) => h.path)).toEqual(["Restic tips.md"]);
		expect(r.left).toEqual(["Backups with restic.md"]);
	});
});

describe("English word forms", () => {
	it("are the word's inflections, not words Porter2 gives the same stem", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["en"] });
		e.build([
			note("Lab.md", "the experiment failed"),
			note("Life.md", "experience matters"),
			note("Meet.md", "two meetings today"),
		]);
		expect(paths(e, "experience ")).toEqual(["Life.md"]);
		expect(paths(e, "meeting ")).toEqual(["Meet.md"]);
	});
});

describe("British and American spellings", () => {
	it("find each other, as the word typed", () => {
		const e = new JetEngine();
		e.build([note("Paint.md", "my favourite colour is grey"), note("City.md", "the town center")]);
		expect(paths(e, "favorite color ")).toEqual(["Paint.md"]);
		expect(paths(e, "gray ")).toEqual(["Paint.md"]);
		expect(paths(e, "centre ")).toEqual(["City.md"]);
		expect(e.query(parseQuery("color "), { now: 0 }).hits[0]?.exact).toBe(1);
	});
});

describe("Hebrew words with letters joined before them", () => {
	it("finds the word typed with and, from the, or several, and puts the word as typed first", () => {
		const e = new JetEngine();
		e.build([
			note("Book.md", "מבוא למדעי המחשב"),
			note("Library.md", "קראתי את הספר"),
			note("Cows.md", "פרות רועות בשדה"),
			note("Law.md", "הפרות של החוזה"),
		]);
		expect(paths(e, "ומחשב ")[0]).toBe("Book.md");
		expect(paths(e, "וכשהמחשב ")[0]).toBe("Book.md");
		expect(paths(e, "מהספר ")[0]).toBe("Library.md");
		// הפרות (violations) as typed before פרות (cows), which is ה and another word.
		expect(paths(e, "הפרות ")[0]).toBe("Law.md");
	});
});

describe("Arabic words that start like the article", () => {
	const arabic = (): JetEngine => {
		const e = new JetEngine();
		e.build([
			note("Pain.md", "شعرت بألم شديد ثم زال الألم"),
			note("Nations.md", "الأمم المتحدة والمجلس"),
			note("Him.md", "قال له صديقه"),
			note("Prayer.md", "بسم الله"),
			note("Book.md", "قرأت الكتاب"),
		]);
		return e;
	};

	it("finds ألم typed whole without standing for every word with ال and a م", () => {
		expect(paths(arabic(), "ألم")).toEqual(["Pain.md"]);
	});

	it("does not take الله for the article on له", () => {
		expect(paths(arabic(), "الله ")).toEqual(["Prayer.md"]);
	});

	it("finds a word in its other common spelling (شئ, شيئا, شيء; امرأة, المرأة; الرحمان, الرحمن)", () => {
		const e = new JetEngine();
		e.build([
			note("Thing.md", "لا شيء هنا"),
			note("Some.md", "رأيت شيئا"),
			note("Woman.md", "حقوق المرأة"),
			note("Basmala.md", "بسم الله الرحمن الرحيم"),
		]);
		expect(paths(e, "شئ ").sort()).toEqual(["Some.md", "Thing.md"]);
		// Persian and Pashto شی ("becomes") is not شيء.
		const p = new JetEngine();
		p.build([note("Pashto.md", "ډېره لوړه شي"), note("Thing.md", "لا شيء هنا")]);
		expect(paths(p, "شيء ")).toEqual(["Thing.md"]);
		expect(paths(e, "شيء ").sort()).toEqual(["Some.md", "Thing.md"]);
		expect(paths(e, "امرأة ")).toEqual(["Woman.md"]);
		expect(paths(e, "الرحمان ")).toEqual(["Basmala.md"]);
	});

	it("finds Allah's name after a preposition or و (لله, بالله, والله), and the name finds them", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["ar"] });
		e.build([
			note("Praise.md", "الحمد لله رب العالمين"),
			note("Oath.md", "أقسم بالله"),
			note("Lam.md", "حرف اللام"),
		]);
		expect(paths(e, "الله ").sort()).toEqual(["Oath.md", "Praise.md"]);
		expect(paths(e, "لله ").sort()).toEqual(["Oath.md", "Praise.md"]);
		expect(paths(e, "الله")).not.toContain("Lam.md");
	});

	it("still finds a word typed with the article in notes that have it without", () => {
		expect(paths(arabic(), "الكتاب ")).toEqual(["Book.md"]);
		expect(paths(arabic(), "كتاب ")).toEqual(["Book.md"]);
	});

	it("while typing, finds the words that begin with the article and a letter, and counts two bare letters little", () => {
		const e = new JetEngine();
		e.build([note("Arab.md", "اللغة العربية جميلة"), note("Scrap.md", "الع الع"), note("Count.md", "عد الى عشرة")]);
		expect(paths(e, "الع")).toContain("Arab.md");
		expect(paths(e, "الع")).not.toContain("Scrap.md");
		expect(parseQuery("العد").forms?.get("العد")?.faint).toBe(true);
	});

	it("keeps a preposition with a pronoun apart from a name (عليكم is not علي)", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["ar"] });
		e.build([note("Peace.md", "السلام عليكم"), note("Ali.md", "جبل علي")]);
		expect(paths(e, "عليكم ")).toEqual(["Peace.md"]);
	});

	it("takes no word before a minus word for one still being typed", () => {
		expect(parseQuery("tarte -pommes").lastIsPrefix).toBe(false);
		expect(parseQuery("tarte").lastIsPrefix).toBe(true);
	});

	it("searches the other words while only the article of the last one is typed (مجلس ال)", () => {
		expect(parseQuery("مجلس ال").words).toEqual(["مجلس"]);
		expect(parseQuery("شوربة الع").words).toEqual(["شوربه"]);
		expect(parseQuery("مجلس الأ").words).toEqual(["مجلس", "الا"]);
		expect(parseQuery("مجلس ال ").words).toEqual(["مجلس", "ال"]);
	});

	it("finds a word typed with the article while typing where the text has it with و or ل", () => {
		const e = new JetEngine();
		e.build([note("Edu.md", "مؤسسة للتعليم والثقافة"), note("Other.md", "كتاب")]);
		expect(paths(e, "التعلي")).toEqual(["Edu.md"]);
	});

	it("takes a word with the article being typed for the start of a word, not its two letters bare", () => {
		const e = new JetEngine();
		e.build([note("UN.md", "حقوق الإنسان"), note("Law.md", "إلا أن"), note("Soup.md", "قواماً أنعم")]);
		expect(paths(e, "الإن")).toEqual(["UN.md"]);
		expect(paths(e, "حقوق الإ")).toEqual(["UN.md"]);
	});

	it("does not take a word with one root letter changed for a typo of it", () => {
		const e = new JetEngine();
		e.configure({ stemming: ["ar"] });
		e.build([
			note("Soup.md", "أضف عصير الحامض قبل التقديم"),
			note("Muse.md", "جاء الإلهام فجأة"),
			note("Place.md", "بقعة هامة من الأرض"),
		]);
		// الهام and الحامض: ال, then three letters, one of them changed. Another word, not a near spelling.
		// And إلهام has no article: its word forms are not those of هام (هامة, "important").
		expect(paths(e, "إلهام")).toEqual(["Muse.md"]);
		expect(paths(e, "إلهام ")).toEqual(["Muse.md"]);
	});
});

describe("Persian words joined by a zero-width non-joiner", () => {
	it("finds the word typed with a space, with the joiner, or run together", () => {
		const e = new JetEngine();
		e.build([note("Law.md", "این کار انجام می‌پذیرد"), note("Other.md", "پذیرش دانشجو")]);
		expect(paths(e, "می پذیرد ")).toEqual(["Law.md"]);
		expect(paths(e, "می‌پذیرد ")).toEqual(["Law.md"]);
		expect(paths(e, "میپذیرد ")).toEqual(["Law.md"]);
	});
});

describe("umlauts", () => {
	it("finds a word spelled with ä or ae, typed either way", () => {
		const e = new JetEngine();
		e.build([
			note("Umlaut.md", "Die Pflegebeiträge für Selbstständige, Herr Müller"),
			note("Spelled.md", "Abrechnung Pflegebeitraege Selbststaendige"),
		]);
		expect(paths(e, "Pflegebeiträge ").sort()).toEqual(["Spelled.md", "Umlaut.md"]);
		expect(paths(e, "Pflegebeitraege ").sort()).toEqual(["Spelled.md", "Umlaut.md"]);
		expect(paths(e, "Selbstständige ").sort()).toEqual(["Spelled.md", "Umlaut.md"]);
		expect(paths(e, "Mueller ")).toEqual(["Umlaut.md"]);
	});
});

describe("words of scripts written without spaces", () => {
	it("finds a Japanese verb typed in its dictionary form, and a Korean word typed with a particle", () => {
		const e = new JetEngine();
		e.build([
			note("Aozora.md", "その時分の心持に戻つたとは"),
			note("Aids.md", "에이즈가 확산되었다"),
			note("Place.md", "모즈도크 에이 이즈"),
		]);
		expect(paths(e, "戻る ")).toEqual(["Aozora.md"]);
		expect(paths(e, "에이즈도 ")[0]).toBe("Aids.md");
	});

	it("finds a Japanese verb or adjective by its kanji with kana after it, not words that only hold the kanji", () => {
		const e = new JetEngine();
		e.build([
			note("Cut.md", "野菜を切って炒める"),
			note("All.md", "一切関係ない"),
			note("Big.md", "大きな家と大きく育つ木"),
			note("Minister.md", "大臣が来た"),
		]);
		expect(paths(e, "切る ")).toEqual(["Cut.md"]);
		expect(paths(e, "大きい ")).toEqual(["Big.md"]);
		// A verb's past and polite forms change its first kana: the kanji with kana after it, not a noun.
		const v = new JetEngine();
		v.build([note("Write.md", "手紙を書きます"), note("Report.md", "報告書の書は"), note("Go.md", "学校へ行った")]);
		expect(paths(v, "書いた ")).toEqual(["Write.md"]);
		expect(paths(v, "行きます ")).toEqual(["Go.md"]);
		// An ichidan verb keeps its first kana in every form: 食べた is 食べ, not 食す or 飲食.
		const t = new JetEngine();
		t.build([note("Ate.md", "ご飯を食べました"), note("Food.md", "飲食する店で食す")]);
		expect(paths(t, "食べた ")).toEqual(["Ate.md"]);
	});

	it("gives a Chinese character typed alone as the term to mark, not its pairs", () => {
		const e = new JetEngine();
		e.build([note("A.md", "我们收到的信"), note("B.md", "其中的问题")]);
		expect(e.query(parseQuery("的"), { now: 0 }).terms).toEqual(["的"]);
	});

	it("finds a Chinese word of three characters or more only where they stand together", async () => {
		const e = new JetEngine();
		e.build([note("Dev.md", "发展中国家的经济"), note("Apart.md", "发展中心。中国家庭")]);
		// The engine matches the pairs; the list keeps the notes whose text has the stretch as written.
		expect(paths(e, "发展中国家 ").sort()).toEqual(["Apart.md", "Dev.md"]);
		const { filterPhrases } = await import("../src/rank");
		const text: Record<string, string> = { "Dev.md": "发展中国家的经济", "Apart.md": "发展中心。中国家庭" };
		const kept = await filterPhrases(
			e.query(parseQuery("发展中国家 "), { now: 0 }).hits,
			runPhrases("发展中国家 "),
			(p) => Promise.resolve(text[p] ?? null),
		);
		expect(kept.map((h) => h.path)).toEqual(["Dev.md"]);
	});

	it("finds Thai compounds ending with a word only when the word is rare alone", () => {
		const e = new JetEngine();
		e.build([
			note("A.md", "ดู ภาพ นี้"),
			note("B.md", "ภาพ สวย"),
			note("C.md", "ภาพ เก่า"),
			note("Quality.md", "คุณภาพ ดี"),
		]);
		expect(paths(e, "ภาพ ").sort()).toEqual(["A.md", "B.md", "C.md"]);
	});

	it("finds a Thai word at the end of a compound the segmenter keeps whole", () => {
		const e = new JetEngine();
		e.build([note("Bangkok.md", "จังหวัดกรุงเทพมหานคร ประเทศไทย"), note("Other.md", "สวัสดีครับ")]);
		expect(paths(e, "ไทย ")).toEqual(["Bangkok.md"]);
		expect(paths(e, "มหานคร ")).toEqual(["Bangkok.md"]);
	});
});
