import { describe, expect, it } from "vitest";
import { frecency, groupRecents, movePath, normalizeData, recordOpen, rememberSearch } from "../src/data";

const DAY = 86_400_000;

describe("Jet data", () => {
	it("fills defaults and drops bad values", () => {
		const d = normalizeData({
			settings: { shiftInterval: 5, newTab: "yes" },
			opened: { a: [1, 2], b: "x" },
			searches: [1, "q"],
		});
		expect(d.settings.shiftInterval).toBe(350);
		expect(d.settings.newTab).toBe(false);
		expect(d.settings.stemming).toEqual(["en"]);
		expect(d.opened).toEqual({ a: [1, 2] });
		expect(d.searches).toEqual(["q"]);
	});

	it("has Switch to opened tab on unless it was saved off", () => {
		expect(normalizeData(null).settings.switchTab).toBe(true);
		expect(normalizeData({ settings: { switchTab: false } }).settings.switchTab).toBe(false);
		expect(normalizeData({ settings: { switchTab: "no" } }).settings.switchTab).toBe(true);
	});

	it("tells what's new after an update unless it was saved off, and keeps the version last seen when it is one", () => {
		expect(normalizeData(null).settings.whatsNew).toBe(true);
		expect(normalizeData({ settings: { whatsNew: false } }).settings.whatsNew).toBe(false);
		expect(normalizeData({ settings: { whatsNew: "no" } }).settings.whatsNew).toBe(true);
		expect(normalizeData(null).whatsNewSeen).toBeNull();
		expect(normalizeData({ whatsNewSeen: "0.9.2" }).whatsNewSeen).toBe("0.9.2");
		expect(normalizeData({ whatsNewSeen: "0.9" }).whatsNewSeen).toBeNull();
		expect(normalizeData({ whatsNewSeen: 9 }).whatsNewSeen).toBeNull();
	});

	it("keeps the trace's length to the ones offered, and its next-start switch off unless it was saved on", () => {
		expect(normalizeData(null).settings).toMatchObject({ traceMinutes: 15, traceNextStart: false });
		const a = normalizeData({ settings: { traceMinutes: 30, traceNextStart: true } }).settings;
		expect([a.traceMinutes, a.traceNextStart]).toEqual([30, true]);
		const b = normalizeData({ settings: { traceMinutes: 7, traceNextStart: "yes" } }).settings;
		expect([b.traceMinutes, b.traceNextStart]).toEqual([15, false]);
	});

	it("keeps Skip files larger than to the sizes offered; 5 GB and No limit, offered before, become 2 GB, which they gave", () => {
		const mb = (v: unknown): number => normalizeData({ settings: { filesMaxMB: v } }).settings.filesMaxMB;
		expect(normalizeData(null).settings.filesMaxMB).toBe(200);
		expect([mb(50), mb(1024), mb(2000)]).toEqual([50, 1024, 2000]);
		expect([mb(5120), mb(0)]).toEqual([2000, 2000]);
		expect([mb(7), mb("1024"), mb(-1)]).toEqual([200, 200, 200]);
	});

	it("has nothing pinned or ranked lower, in every order, and the quick actions on Jet's defaults, until saved otherwise", () => {
		const s = normalizeData(null).settings;
		expect(s.ranks).toEqual({ pinned: [], notes: [], folders: [] });
		expect(s.ranksApply).toBe("every");
		expect(s.quick).toEqual([null, null, null, null]);
		const t = normalizeData({
			settings: {
				ranks: { pinned: ["a.md"], notes: [], folders: ["Archive"] },
				ranksApply: "best",
				quick: ["pin", "none", "copy-link", "bogus"],
			},
		}).settings;
		expect(t.ranks).toEqual({ pinned: ["a.md"], notes: [], folders: ["Archive"] });
		expect(t.ranksApply).toBe("best");
		expect(t.quick).toEqual(["pin", "none", "copy-link", null]);
		expect(normalizeData({ settings: { ranksApply: "sometimes" } }).settings.ranksApply).toBe("every");
	});

	it("decays opens with a 30-day half-life and boosts by frecency", () => {
		const d = normalizeData(null);
		recordOpen(d, "a.md", 0);
		recordOpen(d, "a.md", 0);
		expect(d.opened["a.md"]?.[0]).toBe(2);
		recordOpen(d, "a.md", 30 * DAY);
		expect(d.opened["a.md"]?.[0]).toBeCloseTo(2, 5);
		expect(frecency(d, "a.md", 30 * DAY)).toBeCloseTo(1 + 0.15 * Math.log2(3), 5);
		expect(frecency(d, "never.md", 0)).toBe(1);
	});

	it("keeps recent searches unique, newest first, ten at most", () => {
		const d = normalizeData(null);
		for (let i = 0; i < 12; i++) rememberSearch(d, `q${i}`);
		rememberSearch(d, "q5");
		rememberSearch(d, "x");
		expect(d.searches[0]).toBe("q5");
		expect(d.searches).toHaveLength(10);
		expect(new Set(d.searches).size).toBe(10);
	});

	it("groups recents by Today, Past week and Past 30 days", () => {
		const now = new Date(2026, 9, 7, 15).getTime();
		const d = normalizeData(null);
		recordOpen(d, "today.md", now - 3600_000);
		recordOpen(d, "week.md", now - 3 * DAY);
		recordOpen(d, "month.md", now - 20 * DAY);
		recordOpen(d, "old.md", now - 90 * DAY);
		recordOpen(d, "gone.md", now - 60_000);
		const groups = groupRecents(
			d,
			["fallback.md", "today.md"],
			() => now - 2 * DAY,
			(p) => p !== "gone.md",
			now,
		);
		expect(groups.map((g) => [g.label, g.items.map((i) => i.path)])).toEqual([
			["Today", ["today.md"]],
			["Past week", ["fallback.md", "week.md"]],
			["Past 30 days", ["month.md"]],
		]);
	});

	it("follows renames and deletions", () => {
		const d = normalizeData(null);
		recordOpen(d, "a.md", 0);
		movePath(d, "a.md", "b.md");
		expect(Object.keys(d.opened)).toEqual(["b.md"]);
		movePath(d, "b.md", null);
		expect(d.opened).toEqual({});
	});
});

describe("scopes in data.json", () => {
	it("loads none by default and keeps well-formed ones", () => {
		expect(normalizeData(null).scopes).toEqual([]);
		const d = normalizeData({
			scopes: [{ name: "Garden", rules: [{ kind: "tag", tag: "garden" }] }, { name: "" }],
		});
		expect(d.scopes.map((s) => [s.name, s.rules])).toEqual([["Garden", [{ kind: "tag", tag: "#garden" }]]]);
	});
});
