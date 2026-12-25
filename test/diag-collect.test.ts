import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, Notice, TFile } from "obsidian";
import { buttonNamed, goTo, tabOf } from "./settings-ui";
import JetSearchPlugin from "../src/main";
import { diag } from "../src/diag/diag";
import { recorder } from "../src/diag/recorder";
import { KIND, trace } from "../src/diag/trace";
import { keepExplained } from "../src/explain/last";
import { collect } from "../src/diag/collect";
import { formatReport, NO_OPTIONS } from "../src/diag/report";
import { DEFAULT_SETTINGS, type JetSettings } from "../src/data";

const manifest = { id: "jet-search", name: "Jet Search", version: "0.7.1" };

type Mocked = JetSearchPlugin & { commands: { id: string; name: string; callback?: () => unknown }[] };

const make = (): { app: App; plugin: Mocked } => {
	const app = new App();
	const plugin = new JetSearchPlugin(app as never, manifest as never) as Mocked;
	return { app, plugin };
};

/** A value the report must show; several, each of which must show alone; or why the setting is left out. */
type Told<T> = { to: T } | { each: T[] } | { left: string };

/**
 * Every setting, and how the report shows it: a value other than the default that must change the report,
 * or why it is left out. A new setting fails the test below until it is added here.
 */
const EVERY_SETTING: { [K in keyof JetSettings]-?: Told<JetSettings[K]> } = {
	tapKey: { to: "off" },
	shiftInterval: { to: 500 },
	keys: { to: { open: { mods: ["Mod"], key: "J" } } as JetSettings["keys"] },
	newTab: { to: true },
	switchTab: { to: false },
	preview: { to: false },
	excerpts: { to: false },
	exclude: { to: ["Some folder"] },
	stemming: { to: ["en", "fr"] },
	scopesWhenNew: { to: "add" },
	scopeMode: { to: "both" },
	scopeAnother: { to: "switch" },
	scopeJoin: { to: "all" },
	meaning: { to: true },
	questionShows: { to: "words" },
	bothLayout: { to: "ranked" },
	meaningLong: { to: true },
	answers: { to: false },
	persistFilters: { to: true },
	fixKeys: { to: false },
	readout: { to: "text" },
	syntaxTip: { to: false },
	traceMinutes: { left: "how long the next trace runs; the Trace section says what a trace recorded" },
	traceNextStart: { left: "records the next start, then clears itself; the Trace section shows that trace" },
	files: { to: true },
	filesLayout: { to: "list" },
	filesMaxMB: { to: 50 },
	filesFamilies: { to: { legacy: true } },
	filesTextExts: { to: ["txt", "md"] },
	filesSpeed: { to: "fast" },
	filesMeaning: { to: true },
	filesOcr: { to: true },
	filesOcrLangs: { to: ["en", "de"] },
	filesOcrPackBase: { to: "http://127.0.0.1:9000/packs/" },
	filesNever: { to: [{ path: "Some folder/a.pdf", at: 1 }] },
	filesHintOff: { to: true },
	whatsNew: { to: false },
	ranks: {
		each: [
			{ pinned: ["a.md"], notes: [], folders: [] },
			{ pinned: [], notes: ["b.md"], folders: [] },
			{ pinned: [], notes: [], folders: ["Some folder"] },
		],
	},
	ranksApply: { to: "best" },
	quick: { to: ["pin", null, "none", null] },
};

/** The pages a click on a link would open (the test environment has no browser to open them in). */
const spyOnLinks = (): string[] => {
	const opened: string[] = [];
	vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
		opened.push(this.href);
	});
	return opened;
};

describe("the support info", () => {
	let workers = 0;

	beforeEach(() => {
		diag.reset();
		recorder.reset();
		trace.reset();
		keepExplained(null);
		workers = 0;
		vi.stubGlobal(
			"Worker",
			class {
				constructor() {
					workers++;
				}
			},
		);
	});

	afterEach(() => {
		trace.reset();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		document.body.replaceChildren();
		document.body.className = "";
	});

	it("reads the recorded searches when the report is asked for, and wakes nothing to do it", async () => {
		const { plugin } = make();
		await plugin.onload();
		expect(collect(plugin).searches).toBeNull();
		recorder.add(1, 12, 2, 5, 20, 1, 8, 2, 6, 3);
		const m = collect(plugin).searches!;
		expect(m.kept).toBe(1);
		expect(m.max.total).toBe(20);
		expect(formatReport(collect(plugin))).toContain("1 search: median 20 ms");
		expect(workers).toBe(0);
	});

	it("adds the explanation the user kept, with tags unless the names are allowed", async () => {
		const { plugin } = make();
		await plugin.onload();
		expect(collect(plugin).explain).toBeNull();
		keepExplained({
			search: { tone: "ok", head: "", detail: null, tables: [], notes: [], setup: [] },
			note: null,
			lines: (names) => (names ? ['search "walnut kiosk"'] : ["the search", "word#1 word#2"]),
		});
		expect(collect(plugin).explain).toEqual(["the search", "word#1 word#2"]);
		const named = collect(plugin, Date.now(), { ...NO_OPTIONS, explainNames: true });
		expect(named.explain).toEqual(['search "walnut kiosk"']);
		keepExplained(null);
		expect(collect(plugin).explain).toBeNull();
	});

	it("has a command that opens the window with the report", async () => {
		const { plugin } = make();
		await plugin.onload();
		const cmd = plugin.commands.find((c) => c.id === "support-info");
		expect(cmd?.name).toBe("Report issue");
		cmd?.callback?.();
		const modal = document.querySelector(".jet-support-modal");
		expect(modal).not.toBeNull();
		expect(modal?.querySelector(".jet-support-line")?.textContent).toMatch(/Jet Search: +0\.7\.1/);
	});

	it("opens from the Support card on the Advanced page", async () => {
		const { plugin } = make();
		await plugin.onload();
		const el = goTo(tabOf(plugin), "advanced");
		buttonNamed(el, "Open")?.click();
		expect(document.querySelector(".jet-support-modal")).not.toBeNull();
	});

	it("closes the window when Jet unloads, and keeps one window when asked again", async () => {
		const { plugin } = make();
		await plugin.onload();
		plugin.supportInfo();
		plugin.supportInfo();
		expect(document.querySelectorAll(".jet-support-modal")).toHaveLength(1);
		plugin.onunload();
		expect(document.querySelector(".jet-support-modal")).toBeNull();
	});

	it("copies exactly what the window shows", async () => {
		const { plugin } = make();
		await plugin.onload();
		const written: string[] = [];
		vi.stubGlobal("navigator", { clipboard: { writeText: (t: string) => (written.push(t), Promise.resolve()) } });
		plugin.supportInfo();
		const shown = [...document.querySelectorAll(".jet-support-line")].map((l) => l.textContent).join("\n");
		[...document.querySelectorAll<HTMLButtonElement>(".jet-support-modal button")]
			.find((b) => b.textContent === "Copy")
			?.click();
		await new Promise((r) => setTimeout(r, 0));
		expect(written).toEqual([shown]);
		expect(Notice.shown).toContain("Report copied");
	});

	it("opens a bug report on GitHub with the sentence and the report filled in, and waits for the person to submit", async () => {
		const { plugin } = make();
		await plugin.onload();
		const written: string[] = [];
		vi.stubGlobal("navigator", { clipboard: { writeText: (t: string) => (written.push(t), Promise.resolve()) } });
		const open = spyOnLinks();
		plugin.supportInfo();
		const what = document.querySelector<HTMLTextAreaElement>(".jet-support-what");
		if (what) what.value = "Double Shift does nothing";
		const shown = [...document.querySelectorAll(".jet-support-line")].map((l) => l.textContent).join("\n");
		[...document.querySelectorAll<HTMLButtonElement>(".jet-support-modal button")]
			.find((b) => b.textContent === "Open on GitHub")
			?.click();
		await Promise.resolve();
		expect(open).toHaveLength(1);
		const url = new URL(String(open[0]));
		expect(url.origin + url.pathname).toBe("https://github.com/eknowledger/jet-search/issues/new");
		expect(url.searchParams.get("template")).toBe("bug_report.yml");
		expect(url.searchParams.get("what")).toBe("Double Shift does nothing");
		expect(url.searchParams.get("versions")).toMatch(/^Jet .+, Obsidian .+/);
		expect(url.searchParams.get("support")).toContain("```text");
		expect(url.searchParams.get("support")).toContain(shown.split("\n")[0]);
		// Nothing is sent by Jet and nothing is posted: the page is open, the person presses Submit.
		expect(written).toEqual([]);
		expect(Notice.shown.at(-1)).toContain("Press Submit");
	});

	it("puts the report on the clipboard when it is too long for the link, and says to paste it", async () => {
		const { plugin } = make();
		await plugin.onload();
		const written: string[] = [];
		vi.stubGlobal("navigator", { clipboard: { writeText: (t: string) => (written.push(t), Promise.resolve()) } });
		const open = spyOnLinks();
		trace.start(5);
		for (let i = 0; i < 300; i++) trace.add(KIND.search, 5 + (i % 7), 0.2, 1, 40, 1 | (4 << 8));
		trace.stop("user");
		plugin.supportInfo();
		const what = document.querySelector<HTMLTextAreaElement>(".jet-support-what");
		if (what) what.value = "It is slow";
		[...document.querySelectorAll<HTMLButtonElement>(".jet-support-modal button")]
			.find((b) => b.textContent === "Open on GitHub")
			?.click();
		await new Promise((r) => setTimeout(r, 0));
		const url = new URL(String(open[0]));
		expect(url.href.length).toBeLessThanOrEqual(6000);
		expect(url.searchParams.get("what")).toBe("It is slow");
		expect(url.searchParams.has("support")).toBe(false);
		expect(written).toHaveLength(1);
		expect(written[0]).toContain("```text");
		expect(written[0]).toContain("<details>");
		expect(written[0]).not.toContain("It is slow");
		expect(Notice.shown.at(-1)).toContain("paste it into the Support info box");
	});

	it("selects the text and says so when the clipboard is not allowed", async () => {
		const { plugin } = make();
		await plugin.onload();
		vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
		plugin.supportInfo();
		const copy = [...document.querySelectorAll<HTMLButtonElement>(".jet-support-modal button")].find(
			(b) => b.textContent === "Copy",
		);
		copy?.click();
		await new Promise((r) => setTimeout(r, 0));
		expect(Notice.shown.at(-1)).toContain("Could not copy");
	});

	it("says what the worker and the errors did since Obsidian started", async () => {
		const { plugin } = make();
		await plugin.onload();
		diag.workerStarted();
		diag.workerStarted();
		diag.workerCrashed();
		diag.slept();
		diag.problem("save.failed", new RangeError("x"));
		const text = formatReport(collect(plugin));
		expect(text).toContain("started 2x, crashed 1x, slept 1x");
		expect(text).toMatch(/error save\.failed: RangeError/);
	});

	it("tells who handles the double tap, as the double tap itself decides", async () => {
		const { app, plugin } = make();
		await plugin.onload();
		expect(collect(plugin).open.tapOwner).toBeNull();
		Object.assign(app, { plugins: { plugins: {}, enabledPlugins: new Set(["obsidian-doubleshift"]) } });
		expect(collect(plugin).open.tapOwner).toBe("obsidian-doubleshift");
		// Its Shift shortcut runs a command that is gone: the tap is Jet's, and the report says so.
		const ds = { settings: { shortcuts: [{ key: "ShiftLeft", command: "gone:show-modal" }] } };
		Object.assign(app, {
			plugins: { plugins: { "obsidian-doubleshift": ds }, enabledPlugins: new Set(["obsidian-doubleshift"]) },
			commands: { commands: { "jet-search:open": {} } },
		});
		expect(collect(plugin).open.tapOwner).toBeNull();
		ds.settings.shortcuts[0] = { key: "ShiftLeft", command: "jet-search:open" };
		expect(collect(plugin).open.tapOwner).toBe("obsidian-doubleshift");
		plugin.data.settings.tapKey = "off";
		expect(collect(plugin).open.tapOwner).toBeNull();
	});

	it("lists the Obsidian internals that are missing", async () => {
		const { app, plugin } = make();
		await plugin.onload();
		expect(collect(plugin).internals.missing).toContain("setting.openPage");
		Object.assign(app, { setting: { openPage() {}, closePage() {}, open() {}, openTabById() {} } });
		const after = collect(plugin).internals;
		expect(after.missing).not.toContain("setting.openPage");
		expect(after.found + after.missing.length).toBe(after.of);
	});

	it("reads the theme variables, and names the ones a theme leaves out", async () => {
		const { plugin } = make();
		await plugin.onload();
		expect(collect(plugin).appearance.missingVars).toHaveLength(6);
		document.body.style.setProperty("--text-muted", "#888");
		document.body.classList.add("theme-light");
		const look = collect(plugin).appearance;
		expect(look.theme).toBe("light");
		expect(look.missingVars).toHaveLength(5);
		expect(look.missingVars).not.toContain("--text-muted");
	});

	it("reads the theme, the snippets, the machine and the vault", async () => {
		const { app, plugin } = make();
		await plugin.onload();
		Object.assign(app, { customCss: { theme: "Minimal", enabledSnippets: new Set(["a", "b"]) } });
		Object.assign(app, { plugins: { plugins: {}, enabledPlugins: new Set(["zeta", "alpha"]) } });
		app.vault.files.set("a.md", new TFile("a.md"));
		app.vault.files.set("b.png", new TFile("b.png"));
		const snap = collect(plugin);
		expect(snap.appearance).toMatchObject({ name: "Minimal", snippets: 2 });
		expect(snap.vault).toMatchObject({ plugins: 2, pluginNames: null });
		expect(snap.vault.files).toBeGreaterThanOrEqual(snap.vault.notes);
		expect(snap.device.window.width).toBeGreaterThan(0);
		expect(snap.device.language).not.toBe("");
		expect(snap.obsidian.platform).toMatch(/desktop|phone|tablet|mobile/);
	});

	it("tells whether the worker runs and since when", async () => {
		const { plugin } = make();
		await plugin.onload();
		expect(collect(plugin).worker).toMatchObject({ running: false, since: null });
		diag.workerStarted();
		expect(collect(plugin).worker.since).not.toBeNull();
	});

	it("captures every setting that shapes a search", async () => {
		const { plugin } = make();
		await plugin.onload();
		const s = plugin.data.settings;
		s.questionShows = "meaning";
		s.answers = false;
		s.meaningLong = true;
		s.persistFilters = true;
		s.stemming = ["en", "fr"];
		const text = formatReport(collect(plugin));
		expect(text).toContain("questions by meaning");
		expect(text).toContain("answers off");
		expect(text).toContain("long searches by meaning on");
		expect(text).toContain("keep last scope and filters on");
		expect(text).toContain("stemming en, fr");
	});

	it("says every setting, or is told why it leaves one out", async () => {
		// Each setting: a value other than its default that the report must show, or why it is left out.
		const changed = new Map(Object.entries(EVERY_SETTING).filter(([, v]) => !("left" in v)));
		const left = Object.entries(EVERY_SETTING).filter(([, v]) => "left" in v);
		expect(Object.keys(EVERY_SETTING).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
		for (const [, v] of left) expect((v as { left: string }).left.length).toBeGreaterThan(20);
		const { plugin } = make();
		await plugin.onload();
		const before = formatReport(collect(plugin));
		const settings = plugin.data.settings as Record<string, unknown>;
		for (const [key, v] of changed) {
			const was = settings[key];
			for (const to of "each" in v ? v.each : [v.to]) {
				settings[key] = to;
				expect(formatReport(collect(plugin)), key).not.toBe(before);
			}
			settings[key] = was;
		}
	});

	it("shows the window with a side panel and tick boxes, and no subtitle or Refresh button", async () => {
		const { plugin } = make();
		await plugin.onload();
		plugin.supportInfo();
		const modal = document.querySelector(".jet-support-modal");
		expect(modal?.querySelector(".jet-support-lead")).toBeNull();
		const buttons = [...(modal?.querySelectorAll("button") ?? [])].map((b) => b.textContent);
		expect(buttons).toEqual(["Record", "Copy", "Open on GitHub"]);
		expect(modal?.querySelector(".jet-support-side")?.textContent).toContain("Add to the report");
		expect(modal?.querySelectorAll(".jet-support-side input[type=checkbox]")).toHaveLength(4);
		expect(modal?.querySelector(".jet-support-foot")?.textContent).not.toContain("sends nothing");
	});

	it("puts the sentence on what happened in its own card across the window, and the trace under the ticks", async () => {
		const { plugin } = make();
		await plugin.onload();
		plugin.supportInfo();
		const modal = document.querySelector(".jet-support-modal");
		const card = modal?.querySelector(".jet-support-what-card");
		expect(card?.textContent).toContain("What happened");
		expect(card?.querySelector("textarea")).not.toBeNull();
		expect(modal?.querySelector(".jet-support-side textarea")).toBeNull();
		expect(card?.nextElementSibling?.className).toContain("jet-support-body");
		const side = modal?.querySelector(".jet-support-side");
		expect(side?.lastElementChild?.className).toContain("jet-trace-box");
		expect(side?.querySelectorAll(":scope > .jet-support-tick")).toHaveLength(3);
		expect(side?.firstElementChild?.textContent).toBe("Add to the report");
	});

	it("says what was added, and marks the explanation's lines, when it is shown after adding one", async () => {
		const { plugin } = make();
		await plugin.onload();
		keepExplained({
			search: { tone: "ok", head: "h", detail: null, tables: [], notes: [], setup: [] },
			note: null,
			lines: () => ["search word#1, by words", "1 note holds it"],
		});
		plugin.supportInfo(true);
		const pre = document.querySelector(".jet-support-report");
		expect(document.querySelector(".jet-support-added")?.textContent).toMatch(/^Added/);
		const marked = [...(pre?.querySelectorAll(".jet-support-line.is-added") ?? [])].map((l) => l.textContent);
		expect(marked.join("\n")).toContain("1 note holds it");
		expect(marked).toHaveLength(2);
		document.body.replaceChildren();
		plugin.supportInfo();
		expect(document.querySelector(".jet-support-added")).toBeNull();
		expect(document.querySelector(".jet-support-line.is-added")).toBeNull();
	});

	it("colours the headings in the window and still copies plain text", async () => {
		const { plugin } = make();
		await plugin.onload();
		diag.problem("note.open", new Error("x"));
		plugin.supportInfo();
		const pre = document.querySelector(".jet-support-report");
		const keys = [...(pre?.querySelectorAll(".jet-support-key") ?? [])].map((k) => k.textContent?.trim());
		expect(keys).toContain("Worker:");
		expect(keys).toContain("Index:");
		expect([...(pre?.querySelectorAll(".jet-support-warn") ?? [])].map((w) => w.textContent).join("\n")).toContain(
			"note.open",
		);
		const drawn = [...(pre?.querySelectorAll(".jet-support-line") ?? [])].map((l) => l.textContent).join("\n");
		expect(drawn).toBe(formatReport(collect(plugin)));
	});

	it("draws each line as a label and a text, so a long line wraps under its text without a hanging indent", async () => {
		const { plugin } = make();
		await plugin.onload();
		plugin.supportInfo();
		const lines = [...document.querySelectorAll(".jet-support-line")];
		expect(lines.length).toBeGreaterThan(3);
		for (const l of lines) {
			expect([...l.children].map((c) => c.className.split(" ")[0])).toEqual([
				"jet-support-label",
				"jet-support-text",
			]);
		}
		const css = readFileSync("styles.css", "utf8");
		expect(css).not.toMatch(/text-indent/);
		expect(css).toMatch(/\.jet-support-line \{[^}]*grid-template-columns: var\(--jet-label/);
	});

	it("adds scope and plugin names only after their box is ticked, and takes them out again", async () => {
		const { app, plugin } = make();
		await plugin.onload();
		Object.assign(app, { plugins: { plugins: {}, enabledPlugins: new Set(["secret-sauce"]) } });
		plugin.data.scopes.push({
			id: "s1",
			name: "Nebula Payroll",
			aliases: [],
			kind: "",
			rules: [],
			combine: "any",
			mode: "both",
			source: "manual",
		} as never);
		plugin.supportInfo();
		const text = () => [...document.querySelectorAll(".jet-support-line")].map((l) => l.textContent).join("\n");
		expect(text()).not.toContain("secret-sauce");
		expect(text()).not.toContain("Nebula Payroll");
		const [scopes, plugins] = [
			...document.querySelectorAll<HTMLInputElement>(".jet-support-side input[type=checkbox]"),
		];
		scopes!.checked = true;
		scopes!.dispatchEvent(new Event("change"));
		expect(text()).toContain("Nebula Payroll");
		expect(text()).not.toContain("secret-sauce");
		plugins!.checked = true;
		plugins!.dispatchEvent(new Event("change"));
		expect(text()).toContain("secret-sauce");
		scopes!.checked = false;
		scopes!.dispatchEvent(new Event("change"));
		expect(text()).not.toContain("Nebula Payroll");
	});

	it("never wakes the worker and never reads a note", async () => {
		const { app, plugin } = make();
		await plugin.onload();
		app.vault.files.set("a.md", new TFile("a.md"));
		const calls = app.vault.calls.length;
		formatReport(collect(plugin));
		plugin.supportInfo();
		expect(workers).toBe(0);
		expect(app.vault.calls.slice(calls).filter((c) => c === "read" || c === "cachedRead")).toEqual([]);
	});

	it("names no note, folder or scope, and no text from an error", async () => {
		const { app, plugin } = make();
		await plugin.onload();
		// Invented, but shaped like private names.
		const secrets = ["Acme Merger", "Salary Review", "Nebula Payroll", "Quarterly Layoffs", "q3-secret-plan"];
		app.vault.files.set("Acme Merger/Salary Review.md", new TFile("Acme Merger/Salary Review.md"));
		app.vault.folders.add("Acme Merger");
		plugin.data.settings.exclude = ["Acme Merger", "Quarterly Layoffs"];
		Object.assign(plugin.data.settings, {
			ranks: { pinned: ["Acme Merger/Salary Review.md"], notes: ["Nebula Payroll.md"], folders: ["Acme Merger"] },
			filesNever: [{ path: "Acme Merger/Quarterly Layoffs.pdf", at: 1 }],
			filesTextExts: ["q3-secret-plan"],
			filesOcrPackBase: "http://q3-secret-plan.example/packs/",
		});
		plugin.data.scopes.push({
			id: "s1",
			name: "Nebula Payroll",
			aliases: ["q3-secret-plan"],
			kind: "",
			rules: [],
			combine: "any",
			mode: "both",
			source: "manual",
		} as never);
		diag.problem("search.words", new Error("ENOENT: Acme Merger/Salary Review.md q3-secret-plan"));
		diag.problem("note.open", "Nebula Payroll/Quarterly Layoffs.md");
		const snap = collect(plugin);
		Object.assign(app, { plugins: { plugins: {}, enabledPlugins: new Set(["q3-secret-plan-plugin"]) } });
		secrets.push("q3-secret-plan-plugin");
		const everything = formatReport(collect(plugin)) + JSON.stringify(collect(plugin));
		for (const s of secrets) expect(everything).not.toContain(s);
		// What it does say: counts.
		expect(snap.settings.excludeRules).toBe(2);
		expect(snap.settings).toMatchObject({
			pinned: 1,
			lowerNotes: 1,
			lowerFolders: 1,
			filesNever: 1,
			filesTextExts: 1,
		});
		expect(snap.settings.filesOcrPackBase).toBe(true);
		expect(snap.scopes.count).toBe(1);
	});

	it("fills in the index's size and age when a running worker answers, without waking a sleeping one", async () => {
		const { plugin } = make();
		await plugin.onload();
		const calls: string[] = [];
		Object.defineProperty(plugin.client, "running", { get: () => true });
		plugin.client.call = ((req: { op: string }) => {
			calls.push(req.op);
			return Promise.resolve({
				notes: 7,
				segments: 2,
				pending: 0,
				savedAt: Date.now() - 60_000,
				bytes: 2_000_000,
			});
		}) as never;
		plugin.supportInfo();
		await new Promise((r) => setTimeout(r, 0));
		const text = [...document.querySelectorAll(".jet-support-line")].map((l) => l.textContent).join("\n");
		expect(calls).toEqual(["stats"]);
		expect(text).toContain("7 of");
		expect(text).toContain("2.0 MB, 2 segments, saved 1 min ago");
	});
});
