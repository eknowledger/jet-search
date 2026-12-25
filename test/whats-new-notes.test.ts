import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { counts, dateText, HEAD, releases } from "../src/whats-new/notes";

const manifest = JSON.parse(readFileSync("manifest.json", "utf8")) as { version: string };

describe("what's new in the plugin", () => {
	it("holds every release of the changelog, this version first", () => {
		const all = releases();
		expect(all[0]?.version).toBe(manifest.version);
		expect(all.at(-1)?.version).toBe("0.1.0");
		expect(all.find((r) => r.version === "0.4.0")?.changes.map((c) => [c.kind, c.name])).toEqual([
			["New", "Action panel"],
			["New", "Obsidian search hand-off"],
			["Changed", "Gentler first build"],
		]);
	});

	it("gives a new copy each time, so a window cannot change the next one's", () => {
		const a = releases();
		a.length = 0;
		expect(releases().length).toBeGreaterThan(10);
	});

	it("knows the row's words for this version", () => {
		expect(HEAD.version).toMatch(/^Jet \d/);
		expect(HEAD.line.length).toBeGreaterThan(0);
	});

	it("writes a date in words, with or without its year", () => {
		expect(dateText("2026-12-22")).toBe("22 December 2026");
		expect(dateText("2026-10-07", false)).toBe("7 October");
	});

	it("counts a release's changes by kind, leaving out a kind it has none of", () => {
		const r = releases().find((x) => x.version === "0.9.0");
		expect(r && counts(r)).toBe("11 new, 3 changed, 4 fixed");
		const p = releases().find((x) => x.version === "0.9.2");
		expect(p && counts(p)).toBe("1 fixed");
	});
});
