import { describe, expect, it } from "vitest";
import { lowerActions, rankActions, runRankAction } from "../src/pins/actions";
import { Ranks } from "../src/pins/ranks";

const ranks = (lists: { pinned?: string[]; notes?: string[]; folders?: string[] }) =>
	Ranks.of({ pinned: [], notes: [], folders: [], ...lists });
const labels = (xs: Array<{ label: string }>) => xs.map((x) => x.label);
const menus = (xs: Array<{ menu?: string }>) => xs.map((x) => x.menu);

describe("Pin and Rank lower as actions", () => {
	it("offers Pin, then this note, its own folder and its top folder", () => {
		const path = "Archive/Moving to Lisbon/Moving to Lisbon.md";
		expect(labels(rankActions(null, path, true))).toEqual([
			"Pin in Jet's results",
			"Rank this note lower",
			"Rank “Moving to Lisbon” lower",
			"Rank “Archive” lower",
		]);
		expect(menus(lowerActions(null, path, true))).toEqual([
			"This note",
			"Folder “Moving to Lisbon”",
			"Folder “Archive”",
		]);
	});

	it("offers one folder when the note's own is its top one, none at the vault's top, and says file for a file", () => {
		expect(labels(lowerActions(null, "Archive/Moving.md", true))).toEqual([
			"Rank this note lower",
			"Rank “Archive” lower",
		]);
		expect(labels(lowerActions(null, "Inbox.md", true))).toEqual(["Rank this note lower"]);
		expect(menus(lowerActions(null, "Projects/Kitchen/Invoice.pdf", false))[0]).toBe("This file");
	});

	it("reads Unpin when pinned, and Rank normally once lowered, naming the folder that lowered it", () => {
		expect(rankActions(ranks({ pinned: ["a.md"] }), "a.md", true)[0]).toMatchObject({
			label: "Unpin",
			icon: "pin-off",
		});
		expect(labels(lowerActions(ranks({ notes: ["a.md"] }), "a.md", true))).toEqual(["Rank normally"]);
		expect(labels(lowerActions(ranks({ folders: ["Archive"] }), "Archive/Moving to Lisbon/x.md", true))).toEqual([
			"Rank “Archive” normally",
		]);
	});

	it("offers a pinned note in a lowered folder that folder back, not a lower rank that would do nothing", () => {
		const r = ranks({ pinned: ["Archive/Moving to Lisbon/x.md"], folders: ["Archive"] });
		expect(labels(lowerActions(r, "Archive/Moving to Lisbon/x.md", true))).toEqual([
			"Rank this note lower",
			"Rank “Archive” normally",
		]);
		const calls: string[] = [];
		const keeper = {
			pin: () => {},
			lowerNote: () => {},
			lowerFolder: (f: string, on: boolean) => calls.push(`folder ${f} ${on}`),
		};
		runRankAction(keeper, r, "lower-normal", "Archive/Moving to Lisbon/x.md");
		expect(calls).toEqual(["folder Archive false"]);
	});

	it("runs them through the keeper", () => {
		const calls: string[] = [];
		const keeper = {
			pin: (p: string, on: boolean) => calls.push(`pin ${p} ${on}`),
			lowerNote: (p: string, on: boolean) => calls.push(`note ${p} ${on}`),
			lowerFolder: (f: string, on: boolean) => calls.push(`folder ${f} ${on}`),
		};
		const path = "Archive/Moving to Lisbon/x.md";
		runRankAction(keeper, null, "pin", path);
		runRankAction(keeper, ranks({ pinned: [path] }), "pin", path);
		runRankAction(keeper, null, "lower-note", path);
		runRankAction(keeper, null, "lower-folder", path);
		runRankAction(keeper, null, "lower-top", path);
		runRankAction(keeper, ranks({ folders: ["Archive"] }), "lower-normal", path);
		runRankAction(keeper, ranks({ notes: [path] }), "lower-normal", path);
		expect(runRankAction(keeper, null, "copy-link", path)).toBe(false);
		expect(calls).toEqual([
			`pin ${path} true`,
			`pin ${path} false`,
			`note ${path} true`,
			"folder Archive/Moving to Lisbon true",
			"folder Archive true",
			"folder Archive false",
			`note ${path} false`,
		]);
	});
});
