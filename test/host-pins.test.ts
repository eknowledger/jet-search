import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import { JetHost } from "../src/host";
import { PinKeeper } from "../src/pins/keeper";
import { pinsHost } from "../src/pins/host-pins";
import type { Entry } from "../src/modal/jet-modal";
import type { Search } from "../src/search";
import { notesSearched } from "./searched-notes";

const FIX = "Areas/Home/Things to fix.md";
const RACE = "Projects/Half Marathon/Race — Lisbon Half Marathon 2027.md";
const MOVING = "Archive/Moving to Lisbon/Moving to Lisbon.md";
const SCAN = "Projects/Kitchen/Countertop invoice.pdf";

const setup = (explainer: unknown = {}) => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	for (const [i, p] of [FIX, RACE, MOVING, SCAN].entries()) {
		const f = new TFile(p);
		f.stat.mtime = 1000 * (i + 1);
		files.set(p, f);
	}
	const data = normalizeData(null);
	const keeper = new PinKeeper({
		lists: () => data.settings.ranks,
		save: (l) => (data.settings.ranks = l),
		send: () => {},
		reopened: () => {},
		exists: { file: () => true, folder: () => true },
	});
	const host = new JetHost(
		app as never,
		notesSearched(app as never),
		() => data,
		() => {},
		() => false,
		() => ({}) as Search,
		undefined,
		undefined,
		undefined,
		explainer as never,
	);
	host.pins = pinsHost({
		keeper,
		settings: () => data.settings,
		notesView: () => keeper.ranks,
		filesView: () => keeper.ranks,
		windows: true,
	});
	return { host, data, keeper, app };
};
const shape = (es: Entry[]): string[] =>
	es.map((e) =>
		e.type === "header" ? `# ${e.label}` : e.type === "item" ? `${e.pinned ? "📌 " : ""}${e.path}` : e.type,
	);

/** The clock in these tests: noon, so a note opened in the minutes before is from today. */
const NOW = new Date(2026, 9, 26, 12, 0).getTime();

describe("pins on the empty box and in ⌘K", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(NOW);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("lists the pinned notes in a Pinned section above the recent searches and notes, not repeated below", () => {
		const { host, data, keeper } = setup();
		// Opened today, the first a minute after the second: the newest comes first.
		data.opened[FIX] = [1, NOW - 60_000];
		data.opened[MOVING] = [1, NOW - 120_000];
		data.searches = ["budget"];
		expect(shape(host.recents())).toEqual(["# Recent searches", "search", "# Today", FIX, MOVING]);
		keeper.pin(FIX, true);
		keeper.pin(RACE, true);
		expect(shape(host.recents())).toEqual([
			"# Pinned",
			`📌 ${FIX}`,
			`📌 ${RACE}`,
			"# Recent searches",
			"search",
			"# Today",
			MOVING,
		]);
	});

	it("drops a pinned note that is gone from the Pinned section", () => {
		const { host, keeper, app } = setup();
		keeper.pin(FIX, true);
		(app.vault as unknown as { files: Map<string, TFile> }).files.delete(FIX);
		expect(shape(host.recents())).toEqual([]);
	});

	it("offers Pin and Rank lower in a note's ⌘K actions after Bookmark, and in a file's after Reveal", () => {
		const { host } = setup();
		const labels = host.actions(MOVING).map((a) => a.label);
		const at = labels.indexOf("Bookmark");
		expect(labels.slice(at, at + 5)).toEqual([
			"Bookmark",
			"Pin in Jet's results",
			"Rank this note lower",
			"Rank “Moving to Lisbon” lower",
			"Rank “Archive” lower",
		]);
		const file = host.actions(SCAN).map((a) => a.label);
		const r = file.indexOf("Reveal in file explorer");
		expect(file.slice(r, r + 4)).toEqual([
			"Reveal in file explorer",
			"Pin in Jet's results",
			"Rank this file lower",
			"Rank “Kitchen” lower",
		]);
	});

	it("runs them and keeps Jet open; then reads Unpin and Rank normally", () => {
		const { host, data } = setup();
		expect(host.act("pin", MOVING)).toBe(false);
		expect(host.act("lower-top", MOVING)).toBe(false);
		expect(data.settings.ranks).toEqual({ pinned: [MOVING], notes: [], folders: ["Archive"] });
		const labels = host.actions(MOVING).map((a) => a.label);
		expect(labels).toContain("Unpin");
		// Pinned wins over the lowered folder, so there is nothing to rank normally.
		expect(labels).toContain("Rank this note lower");
		host.act("pin", MOVING);
		expect(host.actions(MOVING).map((a) => a.label)).toContain("Rank “Archive” normally");
	});
});

describe("a change of order", () => {
	it("asks again only when it changes how the results rank: lists in force, in Best match only, to or from Best match", () => {
		const { host, data, keeper } = setup();
		const pins = host.pins as NonNullable<typeof host.pins>;
		data.settings.ranksApply = "best";
		// Nothing pinned or lowered: every order ranks the same.
		expect(pins.asksAgain("best", "title")).toBe(false);
		keeper.pin(FIX, true);
		expect(pins.asksAgain("best", "title")).toBe(true);
		expect(pins.asksAgain("edited-new", "best")).toBe(true);
		expect(pins.asksAgain("edited-new", "title")).toBe(false);
		expect(pins.asksAgain("best", "best")).toBe(false);
		data.settings.ranksApply = "every";
		expect(pins.asksAgain("best", "title")).toBe(false);
	});
});

describe("Explain in Best match only", () => {
	it("makes Explain explain the plain results when sorted by date or name, and the ranked ones otherwise", async () => {
		const asked: Array<{ plain?: boolean }> = [];
		const { host, data, keeper } = setup({
			run: (r: { plain?: boolean }) => (
				asked.push(r),
				Promise.resolve({ search: {}, note: null, lines: () => [] })
			),
		});
		keeper.pin(FIX, true);
		const run = (sort: "best" | "title") =>
			host.explain?.run({ text: "boiler", filters: [], mode: "words", sort, path: null, name: "", shown: null });
		data.settings.ranksApply = "best";
		await run("title");
		await run("best");
		data.settings.ranksApply = "every";
		await run("title");
		expect(asked.map((r) => r.plain)).toEqual([true, false, false]);
	});
});

describe("the order the window sorts by, in Best match only", () => {
	it("reaches the files search, so it can ask plainly", () => {
		const { host } = setup();
		const orders: unknown[] = [];
		host.filesSearch = {
			api: { on: () => true },
			run: (...args: unknown[]) => orders.push(args[7]),
		} as never;
		host.list("boiler", () => {}, undefined, [], undefined, "title");
		host.list("boiler", () => {}, undefined, [], undefined, "best");
		expect(orders).toEqual(["title", "best"]);
	});
});
