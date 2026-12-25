import { describe, expect, it } from "vitest";
import { readout, searchWords, sentence } from "../src/query/readout";
import { read } from "./query-fixture";

const say = (text: string, open?: { from: number; to: number }): string | null => sentence(read(text, undefined, open));

describe("the line under the box, in words", () => {
	it.each([
		["kitchen invoice or receipt", "Reads as the words kitchen invoice or receipt"],
		["(kitchen invoice or receipt)", "Reads as (“kitchen” and “invoice”) or “receipt”"],
		["kitchen (invoice or receipt)", "Reads as (“invoice” or “receipt”) · the words kitchen"],
		["report (draft notes and summary)", "Reads as “draft” and “notes” and “summary” · the words report"],
		["to be or not to be", "Reads as the words to be or not to be"],
		["edited:2025 or created:2024", "Reads as edited 2025 or created 2024"],
		["kitchen edited:2025 or created:2024", "Reads as (“kitchen” and edited 2025) or created 2024"],
		["#home or #cobalt status:draft", "Reads as tagged #home or (tagged #cobalt and status draft)"],
		["(#home and kitchen) or #cobalt", "Reads as (tagged #home and “kitchen”) or tagged #cobalt"],
		["in:atlas in:cobalt tiles", "Reads as (in Atlas or in Cobalt) · the words tiles"],
		["in:atlas and in:cobalt tiles", "Reads as in Atlas and in Cobalt · the words tiles"],
		["research and development budget", "Reads as in Research and Development · the words budget"],
		["in:cobalt or #home", "Reads as in Cobalt or tagged #home"],
		["edited:2025 some text date over 2024", "Reads as edited 2025 and created before 2024 · the words some text"],
		// A left-out word keeps notes out: it is what must hold, not a word that ranks (#135).
		["tomatoes -cherokee", "Reads as without “cherokee” · the words tomatoes"],
		// The minus before a quote is dropped: the phrase is searched, and ranks.
		['kitchen -"floor tiles"', 'Reads as the words kitchen -"floor tiles"'],
		["-draft", "Reads as without “draft”"],
		[
			"#home and (status:draft or edited:2025) tiles",
			"Reads as tagged #home and (status draft or edited 2025) · the words tiles",
		],
	])("%s", (text, want) => expect(say(text)).toBe(want));

	it("says every filter kind", () => {
		expect(say("path:Projects links:[[Hazel]] has:link title:only kind:pdf ext:docx")).toBe(
			"Reads as in folder Projects and links to Hazel and has links and Title only and kind pdf and ext docx",
		);
		expect(say("edited:past 3 weeks created:2026-01..2026-03")).toBe(
			"Reads as edited past 3 weeks and created Jan – Mar 2026",
		);
	});

	it("says a phrase once quoted, and ranks it as typed", () => {
		expect(say('("rock and roll" guitar) "live set"')).toBe(
			'Reads as “rock and roll” and “guitar” · the words "live set"',
		);
	});

	it("says what is being typed, and a miss instead of the rest", () => {
		expect(say("kitchen #ho", { from: 11, to: 11 })).toBe("Reads as the words kitchen · typing…");
		expect(say("#ho", { from: 3, to: 3 })).toBe("typing…");
		expect(say("date past 2024 or date past 2025")).toBe("“date past 2024” isn't a date Jet reads");
		expect(say("kitchen in:zzz")).toBe("“in:zzz” isn't a scope");
		expect(say("date  past\t2024")).toBe("“date past 2024” isn't a date Jet reads");
		expect(say("")).toBeNull();
		expect(say("or")).toBeNull();
	});
});

describe("the readout, for either style", () => {
	it("puts what must hold first, and the words that rank after", () => {
		const r = readout(read("#home kitchen (status:draft or edited:2025)"));
		expect(r?.ranked.map((t) => t.value)).toEqual(["kitchen"]);
		expect(r?.must.map((s) => s.t)).toEqual(["term", "or"]);
		expect(r?.whole).toBe(false);
	});

	it("names each kind once, and keeps the key only where its icon cannot tell", () => {
		const r = readout(read("in:atlas #home status:draft edited:2025 kitchen"));
		const terms = r?.must.flatMap((s) => (s.t === "term" ? [s] : [])) ?? [];
		expect(terms.map((t) => [t.kind, t.key, t.value, t.keyOnIcon])).toEqual([
			["scope", "in", "Atlas", false],
			["tag", "tagged", "#home", false],
			["property", "status", "draft", true],
			["date", "edited", "2025", true],
		]);
		expect(r?.ranked.map((t) => [t.kind, t.value])).toEqual([["word", "kitchen"]]);
	});

	it("marks an offered joiner, so it can be drawn dashed", () => {
		const r = readout(read("kitchen or receipt"));
		expect(r?.ranked.map((t) => [t.value, !!t.offer])).toEqual([
			["kitchen", false],
			["or", true],
			["receipt", false],
		]);
	});

	it("is the whole search as one when it is an or or a group", () => {
		expect(readout(read("#home or #cobalt"))?.whole).toBe(true);
		expect(readout(read(""))).toBeNull();
	});
});

describe("the words, for search by meaning and the preview", () => {
	it("are the words in the order typed, without the pieces and the joiners that join", () => {
		expect(searchWords(read("kitchen #home (invoice or receipt) edited:2025"))).toBe("kitchen invoice receipt");
		expect(searchWords(read("to be or not to be"))).toBe("to be or not to be");
		expect(searchWords(read('cobalt "floor tiles" -draft'))).toBe('"floor tiles" -draft');
		expect(searchWords(read("#home or"))).toBe("");
	});
});
