/**
 * The worker's list for filters alone: it keeps only the first rows while it reads the files, and they are
 * the rows a full sort of all the files the filters keep would put first, in every order.
 */
import { describe, expect, it } from "vitest";
import type { Sort } from "../../src/modal/jet-modal";
import { wantsOf } from "../../src/files/ui/session";
import { type Listable, listFiles } from "../../src/files/worker/list";
import { itemCompare } from "../../src/modal/both";
import { fileTitle } from "../../src/files/ui/kinds";

const NAMES = ["Atlas", "atlas", "Cobalt 10", "Cobalt 9", "Hazel", "Kiosk", "Nebula", "Walnut", "Éclair"];
const EXTS = ["pdf", "docx", "csv", "png"];

/** Files with times that repeat, so ties come up, in a scattered order. */
const FILES: Listable[] = Array.from({ length: 400 }, (_, i) => ({
	path: `${["Cobalt", "Walnut"][i % 2]}/${NAMES[(i * 7) % NAMES.length]} ${i % 13}.${EXTS[i % EXTS.length]}`,
	mtime: ((i * 37) % 50) * 1000,
	...(i % 11 ? { ctime: ((i * 53) % 40) * 1000 } : {}),
	pages: i % 5,
}));

const ALL = wantsOf([{ kind: "kind", value: "files" }], null, 0).spec;

/** The list a full sort gives: group, then the order, then the path. */
const sorted = (files: Listable[], order: Sort, group: (p: string) => number = () => 1): string[] => {
	const by = itemCompare(order === "best" ? "edited-new" : order) as (
		a: { title: string; mtime: number; ctime: number },
		b: { title: string; mtime: number; ctime: number },
	) => number;
	return files
		.map((f) => ({ ...f, ctime: f.ctime ?? f.mtime, title: fileTitle(f.path) }))
		.sort((a, b) => group(a.path) - group(b.path) || by(a, b) || (a.path < b.path ? -1 : 1))
		.map((f) => f.path);
};

describe("the worker's list of the files filters alone keep", () => {
	it("gives the first rows a full sort gives, in every order, with the total", () => {
		for (const order of ["best", "edited-old", "created-new", "created-old", "title"] as Sort[]) {
			const r = listFiles(FILES, { keep: ALL, order, limit: 25 });
			expect(r.total).toBe(400);
			expect(r.files.map((f) => f.path)).toEqual(sorted(FILES, order).slice(0, 25));
		}
	});

	it("keeps the pinned first and the lowered last, and only the files the filters keep", () => {
		const group = (p: string): number => (p.includes("Hazel") ? 0 : p.startsWith("Walnut") ? 2 : 1);
		const pdf = wantsOf([{ kind: "kind", value: "pdf" }], null, 0).spec;
		const r = listFiles(FILES, { keep: pdf, order: "best", limit: 400, group });
		const pdfs = FILES.filter((f) => f.path.endsWith(".pdf"));
		expect(r.total).toBe(pdfs.length);
		expect(r.files.map((f) => f.path)).toEqual(sorted(pdfs, "best", group));
	});

	it("counts the files with no row asked, and gives each one's pages", () => {
		expect(listFiles(FILES, { keep: ALL, order: "best", limit: 0 })).toEqual({ files: [], total: 400 });
		const [first] = listFiles(FILES, { keep: ALL, order: "title", limit: 1 }).files;
		expect(first).toEqual({ path: first?.path, pages: FILES.find((f) => f.path === first?.path)?.pages });
	});
});
