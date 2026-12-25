import { describe, expect, it } from "vitest";
import { fold } from "../src/scopes/names";
import { readerContext, readSearch } from "../src/query/read";
import { explicitAt, foldWord, nameAt, type ScopeName, scopeTable } from "../src/query/scopes";

const scope = (name: string, mode: ScopeName["mode"], extra: Partial<ScopeName> = {}): ScopeName => ({
	id: name.toLowerCase().replace(/ /g, "-") + (extra.kind ? `-${extra.kind.toLowerCase()}` : ""),
	name,
	aliases: [],
	kind: "",
	mode,
	...extra,
});
const SCOPES = [
	scope("Cobalt", "auto", { aliases: ["cob-x", "2"] }),
	scope("Research and Development", "auto"),
	scope("Atlas", "suggest"),
	scope("Amber Studio", "suggest"),
	scope("Nebula", "in-only"),
	scope("Kiosk", "suggest", { kind: "Projects" }),
	scope("Kiosk", "suggest", { kind: "Clients" }),
];
const table = scopeTable(SCOPES);
const ids = (s: readonly ScopeName[] | undefined): string[] => (s ?? []).map((x) => x.id);

describe("folding a word as scope names are folded", () => {
	it("agrees with the names' own fold, quickly for plain words", () => {
		for (const w of [
			"Cobalt",
			"amber-studio",
			"Ünïcode",
			"NAME_one",
			"a.b",
			"ـتست",
			"🇫🇷France",
			"x·y",
			"Ⅻ",
			"--",
			"",
		])
			expect(foldWord(w), w).toBe(fold(w));
		const id = "Plan 0123456789abcdef0123456789abcdef".split(" ")[1] as string;
		expect(foldWord(id)).toBe(fold(id));
	});
});

describe("a scope's name among the words", () => {
	const words = (text: string): string[] => text.split(" ").map(foldWord);
	const at = (text: string, i = 0) => {
		const w = words(text);
		const hit = nameAt(table, w, i, w.length);
		return hit && { n: hit.n, ids: ids(hit.scopes) };
	};

	it("takes the longest name, and a name may hold a joining word", () => {
		expect(at("cobalt tiles")).toEqual({ n: 1, ids: ["cobalt"] });
		expect(at("research and development budget")).toEqual({ n: 3, ids: ["research-and-development"] });
		expect(at("Research-and Development")).toEqual({ n: 2, ids: ["research-and-development"] });
		expect(at("research and")).toBeNull();
		expect(at("amber studio")).toEqual({ n: 2, ids: ["amber-studio"] });
		expect(at("Amber-Studio")).toEqual({ n: 1, ids: ["amber-studio"] });
		expect(at("tiles cobalt", 1)).toEqual({ n: 1, ids: ["cobalt"] });
	});

	it("gives every scope of a name, never an in-only scope or a numbers-only alias", () => {
		expect(at("kiosk")).toEqual({ n: 1, ids: ["kiosk-projects", "kiosk-clients"] });
		expect(at("nebula")).toBeNull();
		expect(at("2")).toBeNull();
		expect(at("cob-x")).toEqual({ n: 1, ids: ["cobalt"] });
	});

	it("stops at a word that cannot be part of a name", () => {
		const w = ["research", "", "development"];
		expect(nameAt(table, w, 0, 3)).toBeNull();
		expect(nameAt(table, words("research and development"), 0, 2)).toBeNull();
	});
});

describe("in: and @", () => {
	const at = (value: string, follow: string[] = []) => {
		const hit = explicitAt(table, value, follow);
		return hit && { n: hit.n, ids: ids(hit.scopes) };
	};

	it("names a scope by its name, an alias, or Name Kind, whatever its mode", () => {
		expect(at("cobalt")).toEqual({ n: 0, ids: ["cobalt"] });
		expect(at("Nebula")).toEqual({ n: 0, ids: ["nebula"] });
		expect(at("2")).toEqual({ n: 0, ids: ["cobalt"] });
		expect(at('"Kiosk Clients"')).toEqual({ n: 0, ids: ["kiosk-clients"] });
		expect(at("kiosk")).toEqual({ n: 0, ids: ["kiosk-projects", "kiosk-clients"] });
	});

	it("quoted, exactly; unquoted, the longest run of words that names one", () => {
		expect(at('"Amber Studio"')).toEqual({ n: 0, ids: ["amber-studio"] });
		expect(at('"Amber')).toBeNull();
		expect(at("Amber", ["Studio", "plugin"])).toEqual({ n: 1, ids: ["amber-studio"] });
		expect(at("research", ["and", "development", "x"])).toEqual({ n: 2, ids: ["research-and-development"] });
	});

	it("the start of exactly one name", () => {
		expect(at("cob")).toEqual({ n: 0, ids: ["cobalt"] });
		expect(at("kio")).toEqual({ n: 0, ids: ["kiosk-projects", "kiosk-clients"] });
		expect(at("a")).toBeNull();
		expect(at("zzz")).toBeNull();
		expect(at("")).toBeNull();
	});
});

/** Cases the old parser of the box's scopes held, read now by the box's reader. */
describe("scopes read in the search's text", () => {
	const ctx = readerContext({
		known: () => false,
		scopes: [
			scope("Cobalt", "suggest", { aliases: ["cob"] }),
			scope("AMB", "suggest"),
			scope("Amber Studio", "suggest", { kind: "Projects" }),
			scope("Amber Studio", "suggest", { kind: "Areas" }),
			scope("Team", "in-only"),
			scope("Hazel", "auto"),
			scope("Café Crème", "suggest"),
		],
		scopeJoin: "any",
	});
	const said = (text: string): string[] => {
		const r = readSearch(text, ctx);
		return [
			...r.tokens.flatMap((t) =>
				t.t === "piece" && t.read.t === "scope" ? [`in ${ids(t.read.scopes).join("|")}`] : [],
			),
			...r.suggest.map((s) => `offer ${ids(s.scopes).join("|")} ${text.slice(s.from, s.to)}`),
		];
	};

	it("a name anywhere, in any case and with its accents loosely; a quoted word or a longer word is not one", () => {
		expect(said("sandbox cobalt mustard")).toEqual(["offer cobalt cobalt"]);
		expect(said("plugin for Amber Studio")).toEqual([
			"offer amber-studio-projects|amber-studio-areas Amber Studio",
		]);
		expect(said("cafe creme menu")).toEqual(["offer café-crème cafe creme"]);
		expect(said('"Cobalt" world')).toEqual([]);
		expect(said("Cobalts world")).toEqual([]);
	});

	it("in-only scopes only after in:; Auto is the scope where its name is", () => {
		expect(said("Team offsite")).toEqual([]);
		expect(said("offsite in:team agenda")).toEqual(["in team"]);
		expect(said("Hazel launch")).toEqual(["in hazel"]);
	});

	it("in: and @: the start of one name, a name joined or quoted; the start of several names none", () => {
		expect(said("@coba world")).toEqual(["in cobalt"]);
		expect(said("in:haz notes")).toEqual(["in hazel"]);
		expect(said("@caf menu")).toEqual(["in café-crème"]);
		expect(said("@amber-studio plugin")).toEqual(["in amber-studio-projects|amber-studio-areas"]);
		expect(said("@amberstudio plugin")).toEqual(["in amber-studio-projects|amber-studio-areas"]);
		expect(said("@am plugin")).toEqual([]);
		expect(said("@amb plugin")).toEqual(["in amb"]);
	});

	it("an email or a mid-word @ stays text; an unknown name after in: is a miss, searched as text", () => {
		expect(said("mail ana@cobalt.example")).toEqual([]);
		const r = readSearch("in:nowhere world", ctx);
		expect(r.tokens[0]).toMatchObject({ t: "piece", read: { t: "miss", of: "scope" } });
	});
});
