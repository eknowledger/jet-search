/**
 * What a search's filters and scope keep of a file goes to the files worker as data: sent across (cloned as a
 * message is), it keeps exactly the files the window's own rule keeps.
 */
import { describe, expect, it } from "vitest";
import { keepsFile } from "../../src/files/keep";
import { wantsOf } from "../../src/files/ui/session";
import type { Filter } from "../../src/filters/filter";

const DAY = 86_400_000;
const NOW = 100 * DAY;

const FILES: Array<[string, { mtime: number; ctime: number } | null]> = [
	["Cobalt/Atlas.pdf", { mtime: NOW - DAY, ctime: NOW - 40 * DAY }],
	["Cobalt/Budget.CSV", { mtime: NOW - 10 * DAY, ctime: NOW - 2 * DAY }],
	["Walnut/Hazel.docx", { mtime: NOW - 3 * DAY, ctime: NOW - 3 * DAY }],
	["Walnut/Kiosk/Plan.pptx", { mtime: NOW - 30 * DAY, ctime: NOW - 90 * DAY }],
	["Moonbridge.png", { mtime: NOW, ctime: NOW }],
	["Archive/Nebula.pdf", null],
];

const CASES: Array<{ filters: Filter[]; folders?: string[][]; all?: boolean }> = [
	{ filters: [{ kind: "kind", value: "pdf" }] },
	{ filters: [{ kind: "kind", value: "files" }] },
	{ filters: [{ kind: "ext", value: "csv" }] },
	{
		filters: [
			{ kind: "path", prefix: "Walnut/" },
			{ kind: "kind", value: "files" },
		],
	},
	{ filters: [{ kind: "edited", days: 7 }] },
	{ filters: [{ kind: "created", days: 7 }] },
	{ filters: [{ kind: "kind", value: "files" }], folders: [["Cobalt"], ["Walnut/Kiosk"]] },
	{ filters: [{ kind: "kind", value: "files" }], folders: [["Walnut"], ["Walnut/Kiosk"]], all: true },
	{
		filters: [
			{
				kind: "either",
				choices: [{ filter: { kind: "ext", value: "pdf" } }, { filter: { kind: "tag", tag: "#plan" } }],
			},
		],
	},
	{
		filters: [
			{ kind: "either", choices: [{ filter: { kind: "scope", ids: ["walnut"], name: "Walnut" } }] },
			{ kind: "kind", value: "files" },
		],
	},
];

describe("what the filters keep of a file, as the worker gets it", () => {
	it("keeps, once cloned as a message, exactly the files the window's rule keeps", () => {
		for (const c of CASES) {
			const w = wantsOf(c.filters, c.folders ?? null, NOW, c.all ?? false, 0, () => ["walnut"]);
			const sent = structuredClone(w.spec);
			for (const [path, st] of FILES)
				expect(keepsFile(sent, path, st), `${JSON.stringify(c)} ${path}`).toBe(w.keep(path, st));
		}
	});

	it("keeps a file under a folder by its case aside, and not one whose name only starts the same", () => {
		const w = wantsOf([{ kind: "path", prefix: "Cobalt" }], [["WALNUT"]], NOW);
		expect(w.spec.folders).toEqual([["walnut"]]);
		expect(keepsFile(structuredClone(w.spec), "walnut/x.pdf", null)).toBe(false);
		const s = wantsOf([], [["WALNUT"]], NOW).spec;
		expect(keepsFile(s, "Walnut/x.pdf", null)).toBe(true);
		expect(keepsFile(s, "Walnuts/x.pdf", null)).toBe(false);
	});
});
