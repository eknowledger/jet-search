import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Change, counts, dateText, HEAD, pagesOf, type Release, releases } from "../src/whats-new/notes";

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

describe("what's new: a release's pages", () => {
	const long =
		"A pinned note comes first whenever it matches, above every other result, in every scope and in the files too; ".repeat(
			2,
		);
	const rec = { file: "pins.mp4", kind: "rec" as const, w: 1280, h: 800, bytes: 10 };
	const c = (kind: Change["kind"], name: string, more: Partial<Change> = {}): Change => ({
		kind,
		name,
		sentence: `${name}.`,
		detail: "",
		...more,
	});
	const rel = (changes: Change[], version = "2.1.0"): Release => ({
		version,
		date: "2030-02-03",
		anchor: "",
		changes,
	});
	const titles = (r: Release): string[] => pagesOf(r).map((p) => (p.type === "change" ? p.change.name : p.title));

	it("gives a change with a recording or a screenshot a page of its own, whatever its kind", () => {
		const r = rel([c("New", "Pins", { media: [rec] }), c("Fixed", "Labels", { media: [rec] })]);
		expect(titles(r)).toEqual(["Pins", "Labels"]);
	});

	it("gives a new or changed change with a detail of 200 characters or more its own page, and a fixed one not", () => {
		expect(long.length).toBeGreaterThanOrEqual(200);
		const r = rel([
			c("New", "Pins", { detail: long }),
			c("Changed", "Keys", { detail: long }),
			c("Changed", "Months", { detail: long.slice(0, 199) }),
			c("Fixed", "Labels", { detail: long }),
		]);
		expect(titles(r)).toEqual(["Pins", "Keys", "More in 2.1.0"]);
	});

	it("puts every other change on one page at the end, as New, Changed and Fixed in the changelog's order", () => {
		const r = rel([
			c("New", "Pins", { media: [rec] }),
			c("New", "Months"),
			c("Changed", "Keys"),
			c("Fixed", "Labels"),
			c("Fixed", "Menus"),
		]);
		const last = pagesOf(r).at(-1);
		expect(last?.type === "more" && last.groups.map((g) => [g.kind, g.changes.map((x) => x.name)])).toEqual([
			["New", ["Months"]],
			["Changed", ["Keys"]],
			["Fixed", ["Labels", "Menus"]],
		]);
		expect(last?.type === "more" && last.count).toBe(4);
	});

	it("leaves out a kind with nothing on that page", () => {
		const last = pagesOf(rel([c("New", "Pins", { media: [rec] }), c("Fixed", "Labels")])).at(-1);
		expect(last?.type === "more" && last.groups.map((g) => g.kind)).toEqual(["Fixed"]);
	});

	it("calls it What changed when the release has no page of its own, and has no such page when nothing is left", () => {
		expect(titles(rel([c("Fixed", "Labels")], "2.0.1"))).toEqual(["What changed in 2.0.1"]);
		expect(titles(rel([c("New", "Pins", { media: [rec] })]))).toEqual(["Pins"]);
	});

	it("comes to 11 pages for 0.9.0 and 47 for every release", () => {
		const all = releases();
		const p = all.find((r) => r.version === "0.9.0") as Release;
		expect(pagesOf(p).length).toBe(11);
		expect(all.reduce((n, r) => n + pagesOf(r).length, 0)).toBe(47);
		const more = pagesOf(p).at(-1);
		expect(more?.type === "more" && [more.title, more.count]).toEqual(["More in 0.9.0", 8]);
		const only = all.find((r) => r.version === "0.9.2") as Release;
		expect(pagesOf(only).map((x) => x.type === "more" && x.title)).toEqual(["What changed in 0.9.2"]);
	});
});
