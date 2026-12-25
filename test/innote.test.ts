import { describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { InNoteHost } from "../src/innote";
import { keyMap } from "../src/keys/keymap";
import type { Entry } from "../src/modal/jet-modal";

const view = (text: string) => {
	const calls: unknown[] = [];
	const editor = {
		getValue: () => text,
		setSelection: (a: unknown, b: unknown) => calls.push(["select", a, b]),
		scrollIntoView: () => calls.push(["scroll"]),
		focus: () => calls.push(["focus"]),
	};
	return { v: { editor, file: new TFile("n.md") }, calls };
};

const list = (h: InNoteHost, q: string): Entry[] => {
	let out: Entry[] = [];
	h.list(q, (e) => (out = e));
	return out;
};

describe("search in this note", () => {
	const text = [
		"# Garden plan",
		"The orchard needs water.",
		"Plan the garden beds and the orchard paths.",
		"nothing here",
	].join("\n");

	it("ranks lines by the words they hold, then by position, with the matches marked", () => {
		const { v } = view(text);
		const h = new InNoteHost(new App() as never, v.file, v as never);
		const rows = list(h, "orchard plan").filter((e) => e.type === "item");
		expect(rows.map((r) => (r.type === "item" ? r.crumb : ""))).toEqual(["Line 3", "Line 1", "Line 2"]);
		const first = rows[0];
		expect(first?.type === "item" && first.titleRanges.length).toBe(2);
	});

	it("marks a Chinese word once and ranks its line above a line with only part of it", () => {
		const { v } = view(["安全の話", "安全理事会の話"].join("\n"));
		const h = new InNoteHost(new App() as never, v.file, v as never);
		const rows = list(h, "安全理事会").filter((e) => e.type === "item");
		expect(rows.map((r) => (r.type === "item" ? r.crumb : ""))).toEqual(["Line 2", "Line 1"]);
		const first = rows[0];
		expect(first?.type === "item" && first.titleRanges).toEqual([[0, 5]]);
	});

	it("jumps to the line and selects the match", () => {
		const { v, calls } = view(text);
		const h = new InNoteHost(new App() as never, v.file, v as never, (fn) => fn());
		const row = list(h, "water").find((e) => e.type === "item");
		if (row?.type !== "item" || !row.at) throw new Error("no row");
		h.open(row.path, "default", row.at);
		expect(calls).toContainEqual(["select", { line: 1, ch: 18 }, { line: 1, ch: 23 }]);
	});

	it("says so when no line matches", () => {
		const { v } = view(text);
		const h = new InNoteHost(new App() as never, v.file, v as never);
		expect(list(h, "zebra")).toEqual([{ type: "notice", title: "No lines with “zebra” in this note" }]);
	});

	it("says how the search stands, not that nothing was found, with nothing typed or past 100 lines", () => {
		const bare = view("no heading here");
		expect(list(new InNoteHost(new App() as never, bare.v.file, bare.v as never), "")).toEqual([
			{ type: "notice", title: "Type to search this note", status: true },
		]);
		const long = view(Array.from({ length: 140 }, (_, i) => `water line ${i}`).join("\n"));
		const rows = list(new InNoteHost(new App() as never, long.v.file, long.v as never), "water");
		expect(rows.at(-1)).toEqual({
			type: "notice",
			title: "The first 100 of 140 lines",
			detail: "Type more words to narrow them",
			status: true,
		});
	});

	it("passes your keys on without the number keys: they are for Jet's results, not a note's lines", () => {
		const { v } = view(text);
		const map = keyMap({ open: { mods: ["Mod"], key: "o" } });
		const h = new InNoteHost(new App() as never, v.file, v as never, undefined, () => ({
			map,
			tap: "⇧⇧",
			nth: "Ctrl",
		}));
		expect(h.keys?.()).toEqual({ map, tap: "⇧⇧", nth: null });
		expect(h.hints()[0]).toEqual(["⌘O", "Jump"]);
	});
});
