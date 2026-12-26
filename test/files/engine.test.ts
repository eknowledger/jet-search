import { describe, expect, it } from "vitest";
import { tokenize } from "../../src/engine/analyzer";
import { fieldsFromMarkdown, type NoteInput } from "../../src/engine/fields";
import { JetEngine } from "../../src/engine/jet-engine";
import { parseQuery } from "../../src/engine/query";
import { K1 } from "../../src/engine/segment";
import { ALL_LANGUAGES, languageBit } from "../../src/engine/language";
import { type DocHit, type DocHitUnit, DocEngine } from "../../src/files/engine/engine";
import { dehyphenate, docInput, MAX_FILE_TERMS } from "../../src/files/engine/input";
import { filePostings, memoryPostings, ReadBuffer, readView } from "../../src/files/engine/source";
import { bytes } from "./segment-bytes";
import { corpus } from "./corpus";
import { countingFile } from "./postings-file";
import {
	buildDocSegment,
	buildSteps,
	type DocFileInput,
	DocSegment,
	mergeDocSegments,
	mergeSteps,
	UnitKind,
} from "../../src/files/engine/segment";

/** A seeded random generator (mulberry32), so failures repeat. */
const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Invented words from syllables, drawn with a Zipf-like skew so some are common and most are rare. */
const SYL = ["ka", "lo", "mi", "ren", "tu", "sa", "vel", "no", "dri", "pa", "zo", "quin", "ber", "ta", "lu"];
const vocabulary = (size: number, r: () => number): string[] => {
	const out = new Set<string>();
	while (out.size < size) {
		let w = "";
		const n = 2 + Math.floor(r() * 3);
		for (let i = 0; i < n; i++) w += SYL[Math.floor(r() * SYL.length)];
		out.add(w);
	}
	return [...out];
};
const zipf = (vocab: readonly string[], r: () => number): string =>
	vocab[Math.min(vocab.length - 1, Math.floor(vocab.length * r() ** 3))] as string;
const page = (vocab: readonly string[], r: () => number, words: number): string =>
	Array.from({ length: words }, () => zipf(vocab, r)).join(" ");

/** Files of random pages: each a list of page texts. */
const randomFiles = (seed: number, count: number, maxPages = 6): Array<{ id: number; pages: string[] }> => {
	const r = rng(seed);
	const vocab = vocabulary(600, r);
	return Array.from({ length: count }, (_, i) => ({
		id: 100 + i,
		pages: Array.from({ length: 1 + Math.floor(r() * maxPages) }, () => page(vocab, r, 5 + Math.floor(r() * 60))),
	}));
};

const input = (id: number, pages: readonly string[], name = `file${id}`, kind = 1): DocFileInput =>
	docInput(
		{ fileId: id, path: `Docs/${name}.pdf`, kind, mtime: id, size: 1000 + id },
		{
			kind: "pdf",
			meta: {},
			flags: [],
			units: pages.map((text, i) => ({ n: i + 1, label: `page ${i + 1}`, text })),
		},
	);

/** A segment's terms, in order. */
const termsOf = (seg: DocSegment): string[] => Array.from({ length: seg.termCount }, (_, t) => seg.table.term(t));

const search = (e: DocEngine, text: string, opts = {}) => e.query(parseQuery(text), opts).hits;
const ids = (e: DocEngine, text: string, opts = {}) => search(e, text, opts).map((h) => h.fileId);

describe("files segment", () => {
	it("keeps units, files and counts, with a count of one in the gap's low bit", () => {
		const files: DocFileInput[] = [
			{
				fileId: 7,
				kind: 3,
				mtime: 1234.5,
				size: 99,
				count: 9,
				units: [
					{ n: 0, kind: UnitKind.meta, terms: ["lantern", "guide"] },
					{ n: 2, kind: UnitKind.body, terms: ["alpha", "beta", "alpha"] },
					{ n: 5, kind: UnitKind.ocr, terms: Array.from({ length: 300 }, () => "gamma") },
				],
			},
			{
				fileId: 9,
				kind: 1,
				mtime: 1,
				size: 2,
				count: 1,
				units: [{ n: 1, kind: UnitKind.body, terms: ["beta"] }],
			},
		];
		const seg = DocSegment.of(buildDocSegment(files));
		expect([seg.fileCount, seg.unitCount]).toEqual([2, 4]);
		expect(termsOf(seg)).toEqual(["alpha", "beta", "gamma", "guide", "lantern"]);
		expect(termsOf(seg).map((_, t) => seg.table.df(t))).toEqual([1, 2, 1, 1, 1]);
		const post = (t: string): Array<[number, number]> => {
			const out: Array<[number, number]> = [];
			seg.forPostings(termsOf(seg).indexOf(t), (u, tf) => out.push([u, tf]));
			return out;
		};
		expect(post("alpha")).toEqual([[1, 2]]);
		expect(post("beta")).toEqual([
			[1, 1],
			[3, 1],
		]);
		expect(post("gamma")).toEqual([[2, 300]]);
		expect([...seg.unitNo]).toEqual([0, 2, 5, 1]);
		expect([...seg.unitKind]).toEqual([UnitKind.meta, UnitKind.body, UnitKind.ocr, UnitKind.body]);
		expect([...seg.unitFile]).toEqual([0, 0, 0, 1]);
		expect([...seg.fileFirst]).toEqual([0, 3, 4]);
		expect([...seg.fileId, ...seg.fileKind, ...seg.pages]).toEqual([7, 9, 3, 1, 9, 1]);
		expect([...seg.fileMtime]).toEqual([1234.5, 1]);
		expect([...seg.fileLen]).toEqual([305, 1]);
		expect([...seg.stats]).toEqual([304, 3, 2, 1, 306, 2]);
		expect(() => new DocSegment(new ArrayBuffer(256), memoryPostings(new Uint8Array(0)))).toThrow(
			/not a Jet files index/,
		);
	});

	it("is the same when built in small steps", () => {
		const files = randomFiles(3, 30).map((f) => input(f.id, f.pages));
		const g = buildSteps(files, 50);
		let steps = 0;
		let r = g.next();
		while (!r.done) {
			steps++;
			r = g.next();
		}
		expect(steps).toBeGreaterThan(10);
		expect(bytes(r.value)).toEqual(bytes(buildDocSegment(files)));
	});
	it("sorts and writes many distinct terms in steps, to the same bytes as one sort", () => {
		// One unit of 40,000 distinct terms (a log full of ids): the term sort and the term table are the work.
		const r = rng(9);
		const terms = Array.from({ length: 40_000 }, (_, i) => `id${Math.floor(r() * 1e12).toString(36)}${i}é`);
		const files: DocFileInput[] = [
			{ fileId: 1, kind: 1, mtime: 1, size: 1, count: 1, units: [{ n: 1, kind: UnitKind.body, terms }] },
		];
		let steps = 0;
		const g = buildSteps(files, 2000);
		let x = g.next();
		while (!x.done) {
			steps++;
			x = g.next();
		}
		// Runs of 2,048 sorted, merged in five passes, encoded in runs: dozens of steps, not one long one.
		expect(steps).toBeGreaterThan(60);
		const once = buildSteps(files, Number.MAX_SAFE_INTEGER);
		let y = once.next();
		while (!y.done) y = once.next();
		expect(bytes(x.value)).toEqual(bytes(y.value));
		expect(termsOf(DocSegment.of(x.value))).toEqual([...terms].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
	});
});

describe("files merge", () => {
	it("is identical to a build of the same files, byte for byte", () => {
		for (const seed of [1, 2, 3, 4, 5]) {
			const files = randomFiles(seed, 40).map((f) => input(f.id, f.pages));
			const cuts = [0, 7, 8, 25, 40];
			const parts = cuts
				.slice(1)
				.map((c, i) => ({ seg: DocSegment.of(buildDocSegment(files.slice(cuts[i], c))), dead: null }));
			expect(bytes(mergeDocSegments(parts))).toEqual(bytes(buildDocSegment(files)));
		}
	});

	it("is so for one to twelve parts, Chinese pairs and Thai compounds among the terms", () => {
		const c = corpus(7, 120);
		for (const k of [1, 2, 3, 5, 6, 12]) {
			const per = Math.ceil(c.files.length / k);
			const parts = Array.from({ length: k }, (_, i) => ({
				seg: DocSegment.of(buildDocSegment(c.files.slice(i * per, (i + 1) * per))),
				dead: null,
			}));
			expect(bytes(mergeDocSegments(parts))).toEqual(bytes(buildDocSegment(c.files)));
		}
		expect(() => mergeDocSegments([])).not.toThrow();
	});

	it("leaves out dead files as a build without them would, terms only they held included", () => {
		for (const seed of [11, 12, 13]) {
			const r = rng(seed);
			const files = randomFiles(seed, 30).map((f) => input(f.id, f.pages));
			// A word only one file has, and that file dies.
			files[3] = input(103, ["onlyhere uniqueword", "more onlyhere"]);
			const a = files.slice(0, 12);
			const b = files.slice(12);
			const deadA = Uint8Array.from(a, (_, i) => (i === 3 || r() < 0.2 ? 1 : 0));
			const deadB = Uint8Array.from(b, () => (r() < 0.3 ? 1 : 0));
			const live = [...a.filter((_, i) => !deadA[i]), ...b.filter((_, i) => !deadB[i])];
			const merged = mergeDocSegments([
				{ seg: DocSegment.of(buildDocSegment(a)), dead: deadA },
				{ seg: DocSegment.of(buildDocSegment(b)), dead: deadB },
			]);
			expect(bytes(merged)).toEqual(bytes(buildDocSegment(live)));
			expect(termsOf(DocSegment.of(merged))).not.toContain("uniqueword");
		}
	});

	it("gives the same bytes in small steps", () => {
		const files = randomFiles(21, 20).map((f) => input(f.id, f.pages));
		const parts = [files.slice(0, 10), files.slice(10)].map((x) => ({
			seg: DocSegment.of(buildDocSegment(x)),
			dead: null,
		}));
		const g = mergeSteps(parts, 20);
		let r = g.next();
		let steps = 0;
		while (!r.done) {
			steps++;
			r = g.next();
		}
		expect(steps).toBeGreaterThan(5);
		expect(bytes(r.value)).toEqual(bytes(buildDocSegment(files)));
	});
});

describe("files languages", () => {
	const FR = "Nous avons déplacé la réunion à jeudi parce que la moitié de l'équipe était en voyage.";
	const EN = "We moved the meeting to Thursday because half of the team was away on a trip.";

	it("keeps each file's languages from its pages, not its name, through a merge", () => {
		const files = [input(1, [FR, FR], "Thursday meeting notes"), input(2, [EN]), input(3, ["Walnut kiosk"])];
		const seg = DocSegment.of(buildDocSegment(files));
		const fr = languageBit("fr");
		const en = languageBit("en");
		expect([seg.fileLangs[0]! & (fr | en), seg.fileLangs[1]! & (fr | en), seg.fileLangs[2]]).toEqual([
			fr,
			en,
			ALL_LANGUAGES,
		]);
		const merged = DocSegment.of(mergeDocSegments([{ seg, dead: Uint8Array.of(1, 0, 0) }]));
		expect([...merged.fileLangs]).toEqual([seg.fileLangs[1], seg.fileLangs[2]]);
	});

	it("counts a language's word forms only in files in that language, or too short to tell", () => {
		const e = new DocEngine();
		e.configure({ stemming: ["en", "de"] });
		e.add([
			input(1, [
				"Make a list of the things we need for the trip, and put the list on the fridge so everyone sees it.",
			]),
			input(2, ["Wir schreiben die Listen für die Reise am Sonntag, und jeder bringt seine eigene Liste mit."]),
			input(3, ["Kiosk list"]),
		]);
		// German rules make "listen" and "list" one word: not in an English file.
		expect(ids(e, "listen ").sort()).toEqual([2, 3]);
		expect(ids(e, "list").sort()).toEqual([1, 2, 3]);
		expect(ids(e, "the -listen")).toEqual([1]);
	});
});

describe("files ranking", () => {
	/** Filler files that share no word with the tests, so idf behaves as in a real index. */
	const filler = randomFiles(99, 40).map((f) => input(f.id + 1000, f.pages));
	const engine = (files: DocFileInput[]): DocEngine => {
		const e = new DocEngine();
		e.add([...files, ...filler]);
		return e;
	};
	const long = (n: number, at: number, text: string): string[] =>
		Array.from({ length: n }, (_, i) => (i === at ? text : `plain filler words on page number ${i} only`));

	it("finds the file with the words on one page, and names that page first", () => {
		const e = engine([
			input(1, long(200, 136, "the copper lantern guide for winter walks")),
			input(2, ["a lantern", "about copper"]),
			input(3, ["nothing of interest"]),
		]);
		const hits = search(e, "copper lantern guide");
		expect(hits[0]?.fileId).toBe(1);
		expect(hits[0]?.units[0]?.n).toBe(137);
		expect(hits[0]?.pages).toBe(200);
		// Every word on one page of one file: files with only some of them are not listed.
		expect(hits).toHaveLength(1);
	});

	it("finds words spread over the pages of one file above a file with only some of them", () => {
		const e = engine([
			input(1, ["walnut orchard notes", "harvest of amber pears", "the kiosk ledger"]),
			input(2, ["walnut orchard", "walnut again"]),
		]);
		expect(ids(e, "walnut amber kiosk")).toEqual([1]);
		expect(ids(e, "walnut amber zebra")).toEqual([1, 2]);
	});

	it("puts a short file with the words above a long book that mentions them once", () => {
		const e = engine([
			input(1, long(400, 10, "moonbridge budget")),
			input(2, ["moonbridge budget review", "budget lines"]),
		]);
		expect(ids(e, "moonbridge budget")[0]).toBe(2);
	});

	it("ranks a file named for the word above a page that mentions it", () => {
		const e = engine([input(1, ["a note about hazel trees"], "orchard"), input(2, ["other text"], "Hazel report")]);
		const hits = search(e, "hazel");
		expect(hits[0]?.fileId).toBe(2);
		expect(hits[0]?.units[0]).toMatchObject({ n: 0, kind: UnitKind.meta });
	});

	it("lists up to three matching pages, best first", () => {
		const e = engine([input(1, ["atlas", "x", "atlas atlas atlas map", "atlas map", "atlas", "atlas"])]);
		const units = search(e, "atlas map")[0]?.units ?? [];
		expect(units.map((u) => u.n)).toEqual([3, 4]);
		expect(search(e, "atlas")[0]?.units).toHaveLength(3);
		expect(search(e, "atlas", { pages: 1 })[0]?.units).toHaveLength(1);
	});

	it("expands the last word as a prefix, and short prefixes only to the commonest terms", () => {
		const e = engine([input(1, ["nebulae chart"]), input(2, ["nebular survey"])]);
		expect(ids(e, "nebul").sort()).toEqual([1, 2]);
		expect(ids(e, "nebul ")).toEqual([]);
		const many = engine([
			input(
				1,
				Array.from({ length: 30 }, (_, i) => `qz${String.fromCharCode(97 + (i % 26))}${i} word`),
			),
		]);
		expect(many.query(parseQuery("qz")).terms.length).toBeLessThanOrEqual(8);
	});

	it("rescues a typo with terms more than one unit holds, and with a term held once only when it is all there is", () => {
		const e = engine([input(1, ["cobalt"]), input(2, ["cobalt"]), input(3, ["cobale walnutz"])]);
		// "cobale" is held once (noise as OCR makes it): "cobalt" is the candidate.
		expect(ids(e, "cobalr ").sort()).toEqual([1, 2]);
		// A rare word typed one letter off still finds the one file that has it.
		expect(ids(e, "walnutx ")).toEqual([3]);
	});

	it("adds no near spellings for a word held as typed, and none for numbers", () => {
		const e = engine([
			input(1, ["gata"]),
			input(2, ["gala"]),
			input(3, ["gala"]),
			input(4, ["2020 report"]),
			input(5, ["2025 report"]),
		]);
		expect(ids(e, "gata ")).toEqual([1]);
		expect(ids(e, "2020 ")).toEqual([4]);
		expect(ids(e, "2021 ")).toEqual([]);
	});

	it("drops files with an excluded word, and honours kinds and the allow list", () => {
		const e = engine([
			input(1, ["amber studio plan", "draft"]),
			input(2, ["amber studio plan"], "two", 2),
			input(3, ["amber studio"], "three", 2),
		]);
		expect(ids(e, "amber studio -draft").sort()).toEqual([2, 3]);
		expect(ids(e, "amber", { kinds: new Set([2]) }).sort()).toEqual([2, 3]);
		expect(ids(e, "amber", { allow: (id: number) => id !== 2 }).sort()).toEqual([1, 3]);
	});

	it("does not use word forms for files", () => {
		const e = engine([input(1, ["running shoes"]), input(2, ["we run"])]);
		expect(ids(e, "running ")).toEqual([1]);
	});

	it("answers nothing for no words or no index", () => {
		expect(new DocEngine().query(parseQuery("x")).hits).toEqual([]);
		expect(engine([]).query(parseQuery("")).hits).toEqual([]);
	});
});

describe("files engine postings", () => {
	it("reads each posting as the postings format does: every page and count, long gaps and counts too", () => {
		// One page each, all as long, so a page's score is c * tf / (tf + K1): long gaps between the pages with
		// the word, and counts from one to past what a byte holds.
		const LENGTH = 400;
		const counts = [1, 2, 3, 127, 128, 129, 130, 200, 255, 256, 300, 399];
		const files: DocFileInput[] = [];
		for (let id = 1; id <= 600; id++) {
			const tf = id % 50 === 7 ? (counts[(id / 50) | 0] as number) : 0;
			const terms = [
				...Array.from({ length: tf }, () => "walnut"),
				...Array.from({ length: LENGTH - tf }, () => "filler"),
			];
			files.push({
				fileId: id,
				kind: 1,
				mtime: id,
				size: 1,
				count: 1,
				units: [
					{ n: 0, kind: UnitKind.meta, terms: [`name${id}`] },
					{ n: 1, kind: UnitKind.body, terms },
				],
			});
		}
		const e = new DocEngine();
		e.add(files);
		const seg = e.segments[0] as DocSegment;
		const t = seg.table.lowerBound("walnut");
		const tfOf = new Map<number, number>();
		seg.forPostings(t, (u, tf) => tfOf.set(seg.fileId[seg.unitFile[u] as number] as number, tf));
		expect([...tfOf.values()]).toEqual(counts);
		const hits = search(e, "walnut ", { limit: 100 });
		expect(hits.map((h) => h.fileId).sort((a, b) => a - b)).toEqual([...tfOf.keys()]);
		const f = (tf: number): number => tf / (tf + K1);
		const [first] = hits as [DocHit];
		for (const h of hits) {
			const want =
				((h.units[0] as DocHitUnit).score / (first.units[0] as DocHitUnit).score) *
				f(tfOf.get(first.fileId) as number);
			expect(f(tfOf.get(h.fileId) as number)).toBeCloseTo(want, 5);
		}
	});
});

describe("files engine updates", () => {
	const files = randomFiles(7, 30).map((f) => input(f.id, f.pages));
	const queries = (() => {
		const r = rng(8);
		const out: string[] = [];
		for (const f of randomFiles(7, 30))
			for (const p of f.pages) {
				const w = p.split(" ");
				out.push(`${w[Math.floor(r() * w.length)]} ${w[Math.floor(r() * w.length)]} `);
				if (out.length > 60) return out;
			}
		return out;
	})();
	const answers = (e: DocEngine, of: readonly string[] = queries): string[] =>
		of.map((q) =>
			JSON.stringify(
				search(e, q, { limit: 10 }).map((h) => [h.fileId, h.units.map((u) => u.n), h.score.toFixed(4)]),
			),
		);

	it("lets go of its query scratch when resting, and answers the same after", () => {
		const e = new DocEngine();
		e.add(files.slice(0, 15));
		e.add(files.slice(15));
		expect(e.scratchBytes).toBe(0);
		const before = answers(e);
		const units = e.segments.reduce((n, s) => n + s.unitCount, 0);
		expect(e.scratchBytes).toBeGreaterThan(units * 26);
		e.rest();
		expect(e.scratchBytes).toBe(0);
		expect(answers(e)).toEqual(before);
	});

	it("answers the same and merges to the same bytes with its postings read from files, reading only what it needs", () => {
		const mem = new DocEngine();
		for (let i = 0; i < files.length; i += 10) mem.add(files.slice(i, i + 10));
		const before = answers(mem);
		const onFiles = new DocEngine();
		onFiles.load(mem.save());
		const buffer = new ReadBuffer();
		const opened = onFiles.segments.map((seg) => {
			const bytes = readView(seg.postings, 0, seg.postings.byteLength).slice();
			const file = countingFile(bytes);
			seg.usePostings(filePostings(file, bytes.length, buffer));
			return { file, bytes: bytes.length };
		});
		expect(answers(onFiles)).toEqual(before);
		// A word no file holds reads nothing.
		const read = (): number => opened.reduce((n, f) => n + f.file.bytesRead, 0);
		const from = read();
		expect(search(onFiles, "zqxjv")).toEqual([]);
		expect(read()).toBe(from);
		onFiles.rest();
		expect(buffer.byteLength).toBe(0);
		expect(answers(onFiles)).toEqual(before);
		// A merge reads its parts in order from the files, and writes what one from memory writes.
		mem.merge(true);
		onFiles.merge(true);
		const [a, b] = [mem.segments[0], onFiles.segments[0]] as [DocSegment, DocSegment];
		expect(bytes({ head: b.buffer, postings: b.postings })).toEqual(
			bytes({ head: a.buffer, postings: a.postings }),
		);
		expect(answers(onFiles)).toEqual(before);
	});

	it("merges parts read from files to the bytes a merge in memory writes, with queries between its steps", () => {
		const mem = new DocEngine();
		for (let i = 0; i < files.length; i += 6) mem.add(files.slice(i, i + 6));
		const before = answers(mem);
		const onFiles = new DocEngine();
		onFiles.load(mem.save());
		const buffer = new ReadBuffer();
		for (const seg of onFiles.segments) {
			const bytes = readView(seg.postings, 0, seg.postings.byteLength).slice();
			seg.usePostings(filePostings(countingFile(bytes), bytes.length, buffer));
		}
		mem.merge(true);
		// Each query between the steps reads lists into the buffer the parts share, and skips postings.
		const g = onFiles.mergeSteps(true, 20);
		let steps = 0;
		for (let step = g.next(); !step.done; step = g.next()) {
			const k = steps++ % queries.length;
			expect(answers(onFiles, [queries[k] as string])).toEqual([before[k]]);
		}
		expect(steps).toBeGreaterThan(10);
		const [a, b] = [mem.segments[0], onFiles.segments[0]] as [DocSegment, DocSegment];
		expect(onFiles.segments).toHaveLength(1);
		expect(bytes({ head: b.buffer, postings: b.postings })).toEqual(
			bytes({ head: a.buffer, postings: a.postings }),
		);
		expect(answers(onFiles)).toEqual(before);
	});

	it("reads a rare word's list and a few kilobytes around it from a file, not the file", () => {
		const { files: many } = corpus(11, 400);
		const e = new DocEngine();
		e.add(many);
		const seg = e.segments[0] as DocSegment;
		const bytes = readView(seg.postings, 0, seg.postings.byteLength).slice();
		const file = countingFile(bytes);
		seg.usePostings(filePostings(file, bytes.length, new ReadBuffer()));
		// A word one file holds once.
		let t = 0;
		while (seg.table.df(t) !== 1 || !/^[a-z]{6,}$/.test(seg.table.term(t))) t++;
		expect(search(e, `${seg.table.term(t)} `).length).toBeGreaterThan(0);
		expect(file.bytesRead).toBeGreaterThan(0);
		expect(file.bytesRead).toBeLessThanOrEqual(seg.table.postingEnd(t) - seg.table.postingStart(t) + 2 * 4096);
		expect(bytes.length).toBeGreaterThan(10 * file.bytesRead);
	});

	it("answers the same after batches are merged, and after a save and load", () => {
		const one = new DocEngine();
		one.add(files);
		const batched = new DocEngine();
		for (let i = 0; i < files.length; i += 7) batched.add(files.slice(i, i + 7));
		expect(batched.shape.segments).toBe(5);
		expect(batched.wantsMerge).toBe(true);
		expect(answers(batched)).toEqual(answers(one));
		batched.merge();
		expect(batched.shape.segments).toBe(2);
		batched.merge(true);
		expect(batched.shape.segments).toBe(1);
		expect(answers(batched)).toEqual(answers(one));
		const loaded = new DocEngine();
		loaded.load(one.save());
		expect(answers(loaded)).toEqual(answers(one));
	});

	it("replaces a file added again and forgets a deleted one, through merges and loads", () => {
		const e = new DocEngine();
		e.add(files.slice(0, 15));
		e.add(files.slice(15));
		e.add([input(101, ["kiosk walnut replaced"])]);
		e.delete(102);
		expect(e.size).toBe(29);
		expect(ids(e, "kiosk walnut")).toEqual([101]);
		const saved = e.save();
		const l = new DocEngine();
		l.load(saved);
		expect(l.size).toBe(29);
		expect(l.has(102)).toBe(false);
		expect(ids(l, "kiosk walnut")).toEqual([101]);
		l.merge(true);
		expect(l.size).toBe(29);
		const ref = new DocEngine();
		ref.add([...files.filter((f) => f.fileId !== 101 && f.fileId !== 102), input(101, ["kiosk walnut replaced"])]);
		expect(answers(l)).toEqual(answers(ref));
	});

	it("lists every live file once, with no word: one added again is there once, a deleted one is not", () => {
		const e = new DocEngine();
		e.add(files.slice(0, 15));
		e.add(files.slice(15));
		e.add([input(101, ["kiosk walnut replaced"])]);
		e.delete(102);
		const live = files.map((f) => f.fileId).filter((id) => id !== 102);
		expect([...e.fileIds()].sort((a, b) => a - b)).toEqual(live.sort((a, b) => a - b));
		e.merge(true);
		const l = new DocEngine();
		l.load(e.save());
		expect([...l.fileIds()].sort((a, b) => a - b)).toEqual(live);
	});

	it("keeps a file read again live after a save and load, wherever the merge put its new copy", () => {
		const e = new DocEngine();
		// A small segment, then the big one, then file 101 read again (its first copy, in the big one, dies).
		e.add([input(201, ["moonbridge kiosk"])]);
		e.add(files);
		e.add([input(101, ["kiosk walnut replaced"])]);
		// The small ones merge into the first one's place, before the big segment that holds 101's dead copy.
		e.merge();
		expect(e.shape.segments).toBe(2);
		expect(ids(e, "kiosk walnut")).toEqual([101]);
		const l = new DocEngine();
		l.load(e.save());
		expect(l.size).toBe(e.size);
		expect(l.has(101)).toBe(true);
		expect(ids(l, "kiosk walnut")).toEqual([101]);
		expect(answers(l)).toEqual(answers(e));
	});

	it("keeps a file deleted while a merge runs deleted", () => {
		const e = new DocEngine();
		e.add(files.slice(0, 10));
		e.add(files.slice(10, 20));
		e.add(files.slice(20));
		const g = e.mergeSteps(true, 10);
		g.next();
		e.delete(105);
		e.add([input(106, ["moved here while merging"])]);
		while (!g.next().done);
		expect(e.has(105)).toBe(false);
		expect(ids(e, "merging")).toEqual([106]);
		expect(e.size).toBe(29);
	});
});

describe("files engine against the notes engine", () => {
	it("ranks single pages as Jet ranks the same text as notes (top 10 overlap of 95% or more)", () => {
		const r = rng(42);
		const vocab = vocabulary(3000, r);
		const pages = Array.from({ length: 1500 }, () => page(vocab, r, 30 + Math.floor(r() * 300)));
		const notes: NoteInput[] = pages.map((text, i) => ({
			path: `p/${i}.md`,
			mtime: 0,
			...fieldsFromMarkdown(`p/${i}.md`, text),
		}));
		const jet = new JetEngine();
		jet.configure({ stemming: [] });
		jet.build(notes);
		const docs = new DocEngine();
		docs.add(
			pages.map((text, i) => ({
				fileId: i,
				kind: 1,
				mtime: 0,
				size: 0,
				count: 1,
				units: [{ n: 1, kind: UnitKind.body, terms: tokenize(text, { parts: true }) }],
			})),
		);
		let overlap = 0;
		let total = 0;
		for (let k = 0; k < 300; k++) {
			const words = (pages[Math.floor(r() * pages.length)] as string).split(" ");
			const n = 2 + (k % 2);
			const q = `${Array.from({ length: n }, () => words[Math.floor(r() * words.length)]).join(" ")} `;
			const a = jet.query(parseQuery(q), { limit: 10, now: 0 }).hits.map((h) => Number(h.path.slice(2, -3)));
			const b = new Set(docs.query(parseQuery(q), { limit: 10 }).hits.map((h) => h.fileId));
			overlap += a.filter((x) => b.has(x)).length;
			total += a.length;
		}
		expect(total).toBeGreaterThan(1500);
		expect(overlap / total).toBeGreaterThanOrEqual(0.95);
	});
});

describe("files input", () => {
	it("makes the meta unit from the name, folders, properties and the reader's unit 0", () => {
		const f = docInput(
			{ fileId: 1, path: "Projects/Cobalt/Quarterly review.pdf", kind: 1, mtime: 0, size: 0 },
			{
				kind: "pdf",
				meta: { title: "Moonbridge plan", author: "Hazel", count: 12 },
				flags: [],
				units: [
					{ n: 0, label: "outline", text: "Chapter Kiosk" },
					{ n: 1, label: "page 1", text: "Body words" },
					{ n: 3, label: "page 3", text: "" },
				],
			},
		);
		expect(f.count).toBe(12);
		expect(f.units.map((u) => [u.n, u.kind])).toEqual([
			[0, UnitKind.meta],
			[0, UnitKind.props],
			[1, UnitKind.body],
		]);
		expect(f.units[0]?.terms).toEqual([
			"quarterly",
			"review",
			"projects",
			"cobalt",
			"moonbridge",
			"plan",
			"chapter",
			"kiosk",
		]);
		// Author, subject and keywords: a unit of their own, which counts less than the name.
		expect(f.units[1]?.terms).toEqual(["hazel"]);
	});

	it("takes a reader's unit 0 extra (publisher, description) as the properties, not the name", () => {
		const f = docInput(
			{ fileId: 1, path: "Books/Atlas.epub", kind: 1, mtime: 0, size: 0 },
			{
				kind: "epub",
				meta: {},
				flags: [],
				units: [{ n: 0, label: "properties", text: "Atlas of Cobalt", extra: "Moonbridge Press" }],
			},
		);
		expect(f.units.find((u) => u.kind === UnitKind.props)?.terms).toEqual(["moonbridge", "press"]);
		expect(f.units.find((u) => u.kind === UnitKind.meta)?.terms).not.toContain("moonbridge");
	});

	it("ranks a file with the word on its pages above one with it only in its author", () => {
		const withMeta = (id: number, author: string, pages: string[]): DocFileInput =>
			docInput(
				{ fileId: id, path: `Docs/file${id}.pdf`, kind: 1, mtime: id, size: 1000 },
				{
					kind: "pdf",
					meta: { author },
					flags: [],
					units: pages.map((text, i) => ({ n: i + 1, label: `page ${i + 1}`, text })),
				},
			);
		const e = new DocEngine();
		e.add([
			withMeta(1, "Walnut Hazel", ["a talk about kiosks", "the atlas of trees"]),
			withMeta(2, "Amber Studio", ["hazel trees grow here", "a field of hazel", "more about kiosks"]),
			...randomFiles(7, 30).map((f) => input(f.id, f.pages)),
		]);
		const hits = search(e, "hazel");
		expect(hits.map((h) => h.fileId).slice(0, 2)).toEqual([2, 1]);
		// The author's match is its unit 0, told apart from the name's.
		expect(hits[1]?.units).toEqual([{ n: 0, kind: UnitKind.props, score: expect.any(Number) }]);
	});

	it("joins words broken at a line end and keeps both forms", () => {
		expect(dehyphenate("an exam-\nple and self-\n  contained")).toBe("an exam-ple and self-contained");
		const f = docInput(
			{ fileId: 1, path: "a.txt", kind: 1, mtime: 0, size: 0 },
			{
				kind: "text",
				meta: {},
				flags: [],
				units: [{ n: 1, label: "", text: "exam-\nple" }],
			},
		);
		expect(f.units.find((u) => u.kind === UnitKind.body)?.terms).toEqual(["exam", "ple", "example"]);
	});

	it("indexes a file without a reader result by its name, and caps a huge file's terms", () => {
		expect(docInput({ fileId: 1, path: "Kiosk/Atlas.bin", kind: 9, mtime: 0, size: 0 }, null).units).toEqual([
			{ n: 0, kind: UnitKind.meta, terms: ["atlas", "kiosk"] },
		]);
		const big = "word ".repeat(1_000_000);
		const f = docInput(
			{ fileId: 2, path: "b.txt", kind: 1, mtime: 0, size: 0 },
			{
				kind: "text",
				meta: {},
				flags: [],
				units: [1, 2, 3, 4].map((n) => ({ n, label: "", text: big })),
			},
		);
		const total = f.units.filter((u) => u.kind === UnitKind.body).reduce((a, u) => a + u.terms.length, 0);
		expect(total).toBe(MAX_FILE_TERMS);
		expect(f.count).toBe(4);
	});
});

describe("words held as typed", () => {
	it("counts a file's words spelled as typed, apart from word forms, prefixes and typos", () => {
		const e = new DocEngine();
		e.add([
			input(1, ["the climate report"]),
			input(2, ["climates and climatic shifts"]),
			input(3, ["report on climate"], "climate-report"),
		]);
		const exact = (q: string) => Object.fromEntries(search(e, q).map((h) => [h.fileId, h.exact]));
		expect(exact("climate")).toMatchObject({ 1: 1, 3: 1 });
		expect(exact("climate")[2] ?? 0).toBe(0);
		expect(exact("climate report")).toMatchObject({ 1: 2, 3: 2 });
	});
});

describe("words spread over a file", () => {
	it("lists a file whose words are on no one page after the files that have them on a page, at its best pages", () => {
		const e = new DocEngine();
		const book = Array.from({ length: 30 }, (_, i) => (i % 2 ? "brother brother story" : "arrangement plan"));
		e.add([input(1, book, "long-book"), input(2, ["a short note", "the arrangement with my brother"])]);
		const hits = search(e, "arrangement brother");
		expect(hits.map((h) => h.fileId)).toEqual([2, 1]);
		expect(hits[0]?.units[0]?.n).toBe(2);
		// The book's row shows a page with one of the words, not its name.
		expect(hits[1]?.units.length).toBeGreaterThan(0);
	});
});

describe("word forms", () => {
	it("finds a file holding the singular for a plural word, with the word-forms languages set", () => {
		const e = new DocEngine();
		e.add([input(1, ["the recall of members"]), input(2, ["a quiet harbour"])]);
		// Without word forms only a near spelling reaches it.
		expect(search(e, "recalls ").map((h) => [h.fileId, h.edits])).toEqual([[1, 1]]);
		e.configure({ stemming: ["en"] });
		expect(search(e, "recalls ").map((h) => [h.fileId, h.edits])).toEqual([[1, 0]]);
	});
});

describe("files: a question by any word", () => {
	it("lists files with some of the words, scaled by the share they hold, by score alone", () => {
		const e = new DocEngine();
		e.add([
			input(1, ["walnut ledger kiosk, and a long page of other words about the season and the weather"]),
			input(2, ["walnut ledger walnut ledger walnut ledger"]),
			input(3, ["kiosk opens at nine"]),
		]);
		expect(ids(e, "walnut ledger kiosk")).toEqual([1]);
		expect([...ids(e, "walnut ledger kiosk", { anyWord: true })].sort()).toEqual([1, 2, 3]);
		const any = search(e, "walnut ledger kiosk", { anyWord: true });
		for (let i = 1; i < any.length; i++) expect(any[i - 1]!.score).toBeGreaterThanOrEqual(any[i]!.score);
	});
});
