import { describe, expect, it } from "vitest";
import { fold } from "../src/scopes/names";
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
