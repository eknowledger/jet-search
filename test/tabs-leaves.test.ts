import { describe, expect, it } from "vitest";
import { App, FileView, TFile } from "obsidian";
import { hereOf, tabFacts } from "../src/tabs/leaves";

const MAIN_WIN = { name: "main window" };
const POP_WIN = { name: "pop-out" };

type FakeLeaf = {
	view: unknown;
	isDeferred: boolean;
	activeTime?: unknown;
	getViewState(): { type: string; state?: Record<string, unknown> };
	getRoot(): unknown;
	getContainer(): { win: unknown };
};

/** A workspace with these leaves: the main area, a pop-out and the two sidebars. */
const workspace = (app: App, leaves: FakeLeaf[], recent: FakeLeaf | null = null) => {
	const ws = app.workspace as unknown as Record<string, unknown>;
	ws.iterateAllLeaves = (cb: (l: FakeLeaf) => void) => leaves.forEach(cb);
	ws.getMostRecentLeaf = () => recent;
	return app;
};

const ROOTS = { main: { r: "root" }, popout: { r: "floating" } };

const fileView = (path: string, navigation = true): FileView => {
	const v = new FileView();
	v.file = new TFile(path);
	v.navigation = navigation;
	return v;
};

const leaf = (
	view: unknown,
	where: "main" | "popout" | "left" | "right" = "main",
	more: Partial<FakeLeaf> = {},
	app?: App,
): FakeLeaf => ({
	view,
	isDeferred: false,
	activeTime: 0,
	getViewState: () => ({ type: "markdown", state: {} }),
	getRoot: () =>
		where === "left" || where === "right"
			? (app?.workspace as unknown as Record<string, unknown> | undefined)?.[`${where}Split`]
			: ROOTS[where],
	getContainer: () => ({ win: where === "popout" ? POP_WIN : MAIN_WIN }),
	...more,
});

const deferred = (type: string, file: unknown, where: "main" | "popout" = "main"): FakeLeaf =>
	leaf({}, where, { isDeferred: true, getViewState: () => ({ type, state: { file } }) });

describe("reading the open tabs", () => {
	it("reads the note each tab shows, its window and when it was last used", () => {
		const app = new App();
		const a = leaf(fileView("Projects/Kitchen Renovation.md"), "main", { activeTime: 1700 });
		const b = leaf(fileView("Projects/Floor tiles.md"), "popout", { activeTime: 1800 });
		workspace(app, [a, b]);
		expect(tabFacts(app as never)).toEqual([
			{ leaf: a, path: "Projects/Kitchen Renovation.md", side: false, win: MAIN_WIN, at: 1700 },
			{ leaf: b, path: "Projects/Floor tiles.md", side: false, win: POP_WIN, at: 1800 },
		]);
	});

	it("marks the tabs in the sidebars", () => {
		const app = new App();
		const l = leaf(fileView("Areas/Home.md"), "left", {}, app);
		const r = leaf(fileView("Areas/Garden.md"), "right", {}, app);
		workspace(app, [l, r]);
		expect(tabFacts(app as never).map((t) => t.side)).toEqual([true, true]);
	});

	it("reads a deferred tab's note from its saved state, as it has no view yet", () => {
		const app = new App();
		(app as unknown as { viewRegistry: unknown }).viewRegistry = {
			getTypeByExtension: (ext: string) => ({ md: "markdown", pdf: "pdf" })[ext],
		};
		const md = deferred("markdown", "Projects/Kitchen Renovation.md");
		const pdf = deferred("pdf", "Manuals/Oven.pdf", "popout");
		workspace(app, [md, pdf]);
		expect(tabFacts(app as never).map((t) => [t.path, t.win])).toEqual([
			["Projects/Kitchen Renovation.md", MAIN_WIN],
			["Manuals/Oven.pdf", POP_WIN],
		]);
	});

	it("leaves out a deferred tab of a view that only follows a note (a local graph, backlinks)", () => {
		const app = new App();
		(app as unknown as { viewRegistry: unknown }).viewRegistry = {
			getTypeByExtension: (ext: string) => ({ md: "markdown" })[ext],
		};
		workspace(app, [deferred("localgraph", "Projects/Kitchen Renovation.md"), deferred("markdown", 42)]);
		expect(tabFacts(app as never)).toEqual([]);
	});

	it("takes a deferred tab's note when Obsidian does not say which view a file opens in", () => {
		const app = new App();
		workspace(app, [deferred("markdown", "Projects/Kitchen Renovation.md")]);
		expect(tabFacts(app as never).map((t) => t.path)).toEqual(["Projects/Kitchen Renovation.md"]);
	});

	it("leaves out tabs with no note, and views that follow a note rather than open it", () => {
		const app = new App();
		const empty = new FileView();
		workspace(app, [
			leaf(empty),
			leaf(fileView("Projects/Kitchen Renovation.md", false)),
			leaf({ navigation: true, file: new TFile("Projects/Not a file view.md") }),
		]);
		expect(tabFacts(app as never)).toEqual([]);
	});

	it("counts a tab with no time it was used as never used", () => {
		const app = new App();
		workspace(app, [leaf(fileView("Projects/Kitchen Renovation.md"), "main", { activeTime: "soon" })]);
		expect(tabFacts(app as never)[0]?.at).toBe(0);
	});

	it("knows the tab you are in and its window", () => {
		const app = new App();
		const p = leaf(fileView("Projects/Floor tiles.md"), "popout");
		workspace(app, [p], p);
		expect(hereOf(app as never)).toEqual({ leaf: p, win: POP_WIN });
		workspace(app, [], null);
		expect(hereOf(app as never)).toEqual({ leaf: null, win: null });
	});
});
