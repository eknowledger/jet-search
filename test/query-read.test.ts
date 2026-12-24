import { describe, expect, it } from "vitest";
import { readerContext } from "../src/query/read";
import { ALL, CTX, known, read, SCOPES, tokens, tree } from "./query-fixture";

describe("every filter kind is a piece", () => {
	it.each([
		["#home", "[#home]"],
		["#home,", "[#home]"],
		["#project/cobalt", "[#project/cobalt]"],
		["tag:home", "[#home]"],
		["tags:#home", "[#home]"],
		["status:draft", "[status:draft]"],
		["Status:Draft", "[Status:Draft]"],
		['status:"in progress"', '[status:"in progress"]'],
		["[status: in progress]", '[status:"in progress"]'],
		["[anything:value]", "[anything:value]"],
		["path:Projects/Cobalt", "[path:Projects/Cobalt]"],
		["links:[[Hazel notes]]", "[links:[[Hazel notes]]]"],
		["links:Hazel", "[links:[[Hazel]]]"],
		["has:link", "[has:link]"],
		["title:only", "[title:only]"],
		["kind:pdf", "[kind:pdf]"],
		["kind:files", "[kind:files]"],
		["ext:docx", "[ext:docx]"],
		["edited:2025", "[edited:2025]"],
		["created:last week", "[created:last-week]"],
		["date after 2024", "[created:>2024]"],
		["date<2026", "[created:<2026]"],
		["date>last-week", "[created:>last-week]"],
		["Date over 2023", "[created:<2023]"],
	])("%s", (text, want) => expect(tokens(text)).toBe(want));

	it("leaves what is no filter as words", () => {
		expect(tokens("10:30 https://example.com unknown:value")).toBe("10:30 https://example.com unknown:value");
		expect(tokens("#123 # status:")).toBe("#123 # status:");
		// Spaces after a key's colon are nothing: the word after them is its value, as glued.
		expect(tokens("#123 # status: has:nothing")).toBe(tokens("#123 # status:has:nothing"));
		expect(tokens("date night date 2026 date")).toBe("date night date 2026 date");
		expect(tokens("-#home -status:draft -edited:2025")).toBe("-#home -status:draft -edited:2025");
		expect(tokens('"#home" "status:draft"')).toBe('"#home" "status:draft"');
		expect(tokens("#home#x")).toBe("#home#x");
	});

	it("reads a key the vault uses, any case, and only then", () => {
		const none = readerContext({ known: () => false, scopes: [], scopeJoin: "any" });
		expect(tokens("status:draft", none)).toBe("status:draft");
		expect(tokens("STATUS:draft")).toBe("[STATUS:draft]");
	});
});

describe("dates: every form, longest first, and misses", () => {
	it.each([
		["edited:2026", "[edited:2026]"],
		["edited:2026-03", "[edited:2026-03]"],
		["edited:2026-03-14", "[edited:2026-03-14]"],
		["edited:today", "[edited:today]"],
		["edited:yesterday", "[edited:yesterday]"],
		["edited:this week", "[edited:this-week]"],
		["edited:last month", "[edited:last-month]"],
		["edited:last year", "[edited:last-year]"],
		["edited:5w", "[edited:5w]"],
		["edited:5 weeks", "[edited:5w]"],
		["edited:a week", "[edited:1w]"],
		["edited:5 weeks ago", "[edited:5w]"],
		["edited:a week ago kitchen", "[edited:1w] kitchen"],
		["edited:past week", "[edited:1w]"],
		["edited:past 5 weeks", "[edited:5w]"],
		["edited:last 5 weeks", "[edited:5w]"],
		["edited:before 2026-03", "[edited:<2026-03]"],
		["edited:after last week", "[edited:>last-week]"],
		["edited:over 2025", "[edited:<2025]"],
		["edited:<2026", "[edited:<2026]"],
		["edited:>2026-01", "[edited:>2026-01]"],
		["edited:over 3 months", "[edited:<3m]"],
		["edited:over 3 months ago", "[edited:<3m]"],
		["edited:before 3 months", "[edited:<3m]"],
		["edited:since 2026-01", "[edited:2026-01..]"],
		["edited:since 3 weeks", "[edited:3w]"],
		["edited:up to 2026-03", "[edited:..2026-03]"],
		["edited:up to 3 months ago", "[edited:<3m]"],
		["edited:2026-01..2026-03", "[edited:2026-01..2026-03]"],
		["edited:2026-10..", "[edited:2026-10..]"],
		["edited:..2026-03", "[edited:..2026-03]"],
		["edited:between 2026-01 and 2026-03", "[edited:2026-01..2026-03]"],
		["edited:between 2026-01, 2026-03", "[edited:2026-01..2026-03]"],
		['edited:"last week"', "[edited:last-week]"],
		["Created:2025", "[created:2025]"],
		["date before 2026-03", "[created:<2026-03]"],
		["date since 3 weeks", "[created:3w]"],
		["date up to 2026-03", "[created:..2026-03]"],
		["date past 5 weeks", "[created:5w]"],
		["date between 2026-01 and 2026-03", "[created:2026-01..2026-03]"],
		["date<3m", "[created:<3m]"],
	])("%s", (text, want) => expect(tokens(text)).toBe(want));

	it.each([
		["edited:past 2024", "[!date ⇥ after 2024]"],
		["edited:from 2024", "[!date ⇥ since 2024]"],
		["edited:until 2024", "[!date ⇥ up to 2024]"],
		["edited:till 2024", "[!date ⇥ up to 2024]"],
		["edited:older than 3 months", "[!date ⇥ over 3 months ago]"],
		["edited:newer than 3 months", "[!date ⇥ past 3 months]"],
		["edited:in 2025", "[!date ⇥ 2025]"],
		["date past 2024", "[!date ⇥ after 2024]"],
		["date from 2024", "[!date ⇥ since 2024]"],
		["date older than 3 months", "[!date ⇥ over 3 months ago]"],
	])("a near miss: %s", (text, want) => expect(tokens(text)).toBe(want));

	it.each([
		["edited:lunch", "[!date]"],
		["edited:3", "[!date]"],
		["edited:", "[!date]"],
		["edited:before lunch kitchen", "[!date] kitchen"],
		["date before lunch kitchen", "[!date] kitchen"],
		["date after", "[!date]"],
		["date<lunch", "[!date]"],
		["created:3 weekend", "[!date] weekend"],
	])("a plain miss: %s", (text, want) => expect(tokens(text)).toBe(want));

	it("a near-miss word after date with no date after it leaves date a word", () => {
		expect(tokens("date from the invoice")).toBe("date from the invoice");
		expect(tokens("date in 2025")).toBe("date in 2025");
		expect(tokens("date up the hill")).toBe("date up the hill");
	});

	it("a fix replaces the value only, where it was typed", () => {
		const text = "kitchen edited:past 2024 tiles";
		const t = read(text).tokens[1];
		expect(t?.t === "piece" && t.read.t === "miss" ? t.read.fix : null).toEqual({
			from: 15,
			to: 24,
			text: "after 2024",
		});
		const d = read("date past 2024").tokens[0];
		expect(d?.t === "piece" && d.read.t === "miss" ? d.read.fix : null).toEqual({
			from: 5,
			to: 14,
			text: "after 2024",
		});
	});

	it("keeps the order typed", () => {
		expect(tokens("edited:2025 some text date over 2024")).toBe("[edited:2025] some text [created:<2024]");
	});

	it("never takes a bracket into a date", () => {
		expect(tokens("(edited:last) week")).toBe("( [!date] ) week");
		expect(tokens("(edited:2025 or created:2024)")).toBe("( [edited:2025] or:on [created:2024] )");
	});
});

describe("the piece under the caret", () => {
	it("is not finished, nor searched, while the caret is in it or at its end", () => {
		expect(tokens("#ho", CTX, { from: 3, to: 3 })).toBe("…[#ho]");
		expect(tree("kitchen #ho", CTX, { from: 11, to: 11 })).toBe("kitchen");
		// The caret before it, or a piece elsewhere: finished.
		expect(tokens("#home kitchen", CTX, { from: 0, to: 0 })).toBe("[#home] kitchen");
		expect(tokens("#home kitchen", CTX, { from: 13, to: 13 })).toBe("[#home] kitchen");
	});

	it("a date miss being typed takes the date words typed after it, and is no miss yet", () => {
		expect(tokens("edited:over 3 mon", CTX, { from: 17, to: 17 })).toBe("…[!date]");
		expect(tokens("edited:over 3 mon", CTX)).toBe("[!date] mon");
		expect(tokens("edited:over 3 months kitchen", CTX, { from: 28, to: 28 })).toBe("[edited:<3m] kitchen");
	});

	it("a longer date being typed keeps the part already read", () => {
		const t = read("edited:over 3 months ago", CTX, { from: 24, to: 24 }).tokens[0];
		expect(t?.t === "piece" && !t.finished ? t.head : null).toEqual({
			to: 20,
			read: { t: "filter", filter: { kind: "edited", when: "<3m" } },
		});
	});
});

describe("scopes", () => {
	it("in: and @, whatever the mode; quoted; the longest run of words naming one; a start", () => {
		expect(tokens("in:atlas tiles")).toBe("[in Atlas] tiles");
		expect(tokens("@amb tiles")).toBe("[in Amber Studio] tiles");
		// The start of two names (Cobalt, Cobalt Research) names neither.
		expect(tokens("@cob tiles")).toBe("[!scope] tiles");
		expect(tokens("@7 tiles")).toBe("[in Atlas] tiles");
		expect(tokens('in:"Q3 (draft)" tiles')).toBe("[in Q3 (draft)] tiles");
		expect(tokens("in:nebula")).toBe("[in Nebula]");
		expect(tokens('in:"Amber Studio" tiles')).toBe("[in Amber Studio] tiles");
		expect(tokens("@Amber Studio plugin")).toBe("[in Amber Studio] plugin");
		expect(tokens("IN:Atlas")).toBe("[in Atlas]");
	});

	it("an in: that names no scope is a miss; with no scopes at all it is a word", () => {
		expect(tokens("in:zzz tiles")).toBe("[!scope] tiles");
		expect(tokens("@")).toBe("[!scope]");
		const none = readerContext({ known, scopes: [], scopeJoin: "any" });
		expect(tokens("in:zzz @x", none)).toBe("in:zzz @x");
	});

	it("an Auto scope's name is a piece, and wins over a joining word inside it", () => {
		expect(tokens("cobalt kitchen")).toBe("[in Cobalt] kitchen");
		expect(tokens("research and development budget")).toBe("[in Research and Development] budget");
		expect(tokens("Research-and-Development")).toBe("[in Research and Development]");
	});

	it("a name waits while the words typed after it may still make a longer name", () => {
		const at = (text: string) => tokens(text, CTX, { from: text.length, to: text.length });
		// Cobalt (Auto) and Cobalt Research (Suggest): no Cobalt chip that the next letters would take back.
		expect(at("cobalt")).toBe("…[in Cobalt]");
		expect(at("cobalt ")).toBe("…[in Cobalt]");
		expect(at("cobalt re")).toBe("…[in Cobalt]");
		expect(at("cobalt research")).toBe("cobalt research");
		expect(at("cobalt tiles")).toBe("[in Cobalt] tiles");
		expect(at("cobalt re ")).toBe("[in Cobalt] re");
		expect(at("@cobalt res")).toBe("…[in Cobalt]");
		expect(at("@cobalt research")).toBe("…[in Cobalt Research]");
		expect(at("@cobalt tiles")).toBe("[in Cobalt] tiles");
		expect(at("in: cobalt res")).toBe("…[in Cobalt]");
		// Two scopes named Photography: the name waits for its kind while it may come.
		expect(at("@photography ")).toBe("…[in Photography|Photography]");
		expect(at("@photography ar")).toBe("…[in Photography|Photography]");
		expect(at("@photography tiles")).toBe("[in Photography|Photography] tiles");
		// A quoted name is closed; a name no longer one starts is finished at once.
		expect(at('in:"Cobalt" ')).toBe("[in Cobalt]");
		expect(at("in:atlas ")).toBe("[in Atlas]");
		// Not where the caret is: finished, as before.
		expect(tokens("cobalt re", CTX, { from: 0, to: 0 })).toBe("[in Cobalt] re");
		expect(tokens("cobalt re")).toBe("[in Cobalt] re");
	});

	it("a kind is waited for after in: only where several scopes share the name", () => {
		const kinds = readerContext({
			known,
			scopes: [{ id: "atlas", name: "Atlas", aliases: [], kind: "Areas", mode: "suggest" }],
			scopeJoin: "any",
		});
		expect(tokens("in:atlas ", kinds, { from: 9, to: 9 })).toBe("[in Atlas]");
		expect(tokens("in:atlas areas", kinds)).toBe("[in Atlas]");
	});

	it("a Suggest name's words are its own: no piece or joiner of their own inside it", () => {
		// Cobalt Research is offered; Research and Development (Auto) starts inside it, and is not read there.
		const r = read("cobalt research and development");
		expect(r.tokens.map((t) => t.t)).toEqual(["word", "word", "join", "word"]);
		expect(r.suggest.map((s) => s.scopes.map((x) => x.name))).toEqual([["Cobalt Research"]]);
		expect(tokens("tiles research and development")).toBe("tiles [in Research and Development]");
	});

	it("a quoted name, or a left-out one, is never a scope", () => {
		expect(tokens('"cobalt" kitchen')).toBe('"cobalt" kitchen');
		expect(tokens("-cobalt kitchen")).toBe("-cobalt kitchen");
	});

	it("a Suggest scope's name stays words, and is offered", () => {
		const r = read("atlas tiles amber studio");
		expect(r.tokens.map((t) => t.t)).toEqual(["word", "word", "word", "word"]);
		expect(r.suggest.map((s) => [s.from, s.to, s.scopes.map((x) => x.name)])).toEqual([
			[0, 5, ["Atlas"]],
			[12, 24, ["Amber Studio"]],
		]);
		expect(tokens("nebula")).toBe("nebula");
	});

	it("names are read in their mode as given", () => {
		const modes = readerContext({
			known,
			scopes: SCOPES.map((s) => ({ ...s, mode: "suggest" })),
			scopeJoin: "any",
		});
		expect(tokens("cobalt kitchen", modes)).toBe("cobalt kitchen");
	});
});

describe("joiners", () => {
	it("between plain words only, they are offered", () => {
		expect(tokens("kitchen invoice or receipt")).toBe("kitchen invoice or:offer receipt");
		expect(tokens("to be or not to be")).toBe("to be or:offer not to be");
		expect(tokens("Now OR Never")).toBe("Now or:offer Never");
		expect(tokens("rock and roll")).toBe("rock and:offer roll");
	});

	it("join at once inside brackets, or with a filter, scope or group at the top", () => {
		expect(tokens("kitchen (invoice or receipt)")).toBe("kitchen ( invoice or:on receipt )");
		expect(tokens("#home or kitchen")).toBe("[#home] or:on kitchen");
		expect(tokens("kitchen or receipt #home")).toBe("kitchen or:on receipt [#home]");
		expect(tokens("in:atlas and in:cobalt tiles")).toBe("[in Atlas] and:on [in Cobalt] tiles");
		expect(tokens("(a) b or c")).toBe("( a ) b or:on c");
	});

	it("with nothing on one side, dangle", () => {
		expect(tokens("#home or")).toBe("[#home] or:dangling");
		expect(tokens("and #home")).toBe("and:dangling [#home]");
		expect(tokens("a or or b")).toBe("a or:dangling or:dangling b");
		expect(tokens("(or a)")).toBe("( or:dangling a )");
		expect(tokens("a or -")).toBe("a or:dangling -");
		expect(tokens("kitchen or")).toBe("kitchen or:dangling");
	});

	it("take a left-out word as a side", () => {
		expect(tokens("a or -b")).toBe("a or:offer -b");
		expect(tokens("#x (-a or b)")).toBe("[#x] ( -a or:on b )");
		expect(tree("#x -a or b")).toBe("or(and([#x], -a), b)");
	});

	it("are not turned on by a piece still being typed", () => {
		expect(tokens("to be or not to be #h", CTX, { from: 21, to: 21 })).toBe("to be or:offer not to be …[#h]");
		expect(tokens("to be or not to be #h")).toBe("to be or:on not to be [#h]");
	});

	it("inside quotes, are words", () => {
		expect(tokens('"rock and roll" #home')).toBe('"rock and roll" [#home]');
	});
});

describe("a missing bracket", () => {
	it("an unclosed group runs to the end; a stray close is skipped", () => {
		expect(tree("kitchen (invoice or receipt")).toBe("and(kitchen, g(or(invoice, receipt)))");
		expect(tree("kitchen) invoice")).toBe("and(kitchen, invoice)");
		expect(tree("()")).toBe("-");
	});
});

describe("scopes side by side", () => {
	it("join as the setting says, even with words between; a typed joiner decides instead", () => {
		expect(tree("in:atlas in:cobalt tiles")).toBe("and(any([in Atlas], [in Cobalt]), tiles)");
		expect(tree("in:atlas tiles in:cobalt")).toBe("and(any([in Atlas], [in Cobalt]), tiles)");
		expect(tree("in:atlas in:cobalt tiles", ALL)).toBe("and([in Atlas], [in Cobalt], tiles)");
		expect(tree("in:atlas and in:cobalt tiles")).toBe("and([in Atlas], [in Cobalt], tiles)");
		expect(tree("in:atlas or in:cobalt", ALL)).toBe("or([in Atlas], [in Cobalt])");
		// An and typed anywhere between two scopes joins them by and.
		expect(tree("@cobalt and plan @atlas")).toBe("and([in Cobalt], plan, [in Atlas])");
		expect(tree("@cobalt plan and @atlas")).toBe("and([in Cobalt], plan, [in Atlas])");
		expect(tree("@cobalt plan @atlas")).toBe("and(any([in Cobalt], [in Atlas]), plan)");
	});
});
