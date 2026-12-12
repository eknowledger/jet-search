import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { buttonNamed, goTo, rowNamed, tabOf, textsOf } from "../settings-ui";
import JetSearchPlugin from "../../src/main";
import { ASK_MS, estimateOf, GPU_ASK_MS, spanText } from "../../src/files/ui/api";
import { normalizeData } from "../../src/data";

const manifest = { id: "jet-search", name: "Jet Search", version: "0.0.1" };

const make = async () => {
	vi.stubGlobal(
		"Worker",
		class {
			postMessage(): void {}
			terminate(): void {}
		},
	);
	const app = new App();
	Object.assign(app.metadataCache, { on: () => ({ off: () => {} }) });
	const plugin = new JetSearchPlugin(app as never, manifest as never);
	await plugin.onload();
	for (const cb of (
		app.workspace as unknown as { layoutReadyCallbacks: Array<() => void> }
	).layoutReadyCallbacks.splice(0))
		cb();
	return { app, plugin, tab: tabOf(plugin) };
};

describe("the Files tab", () => {
	afterEach(() => {
		document.body.replaceChildren();
		vi.unstubAllGlobals();
	});

	it("off by default: one card, the switch off; turning it on asks first and reads nothing before Start", async () => {
		const { plugin, tab } = await make();
		const el = goTo(tab, "files");
		expect(textsOf(el, ".jet-set-lead")).toEqual(["PDFs, Office files and more, searched like notes."]);
		expect(textsOf(el, ".jet-set-name")).toEqual(["Search files"]);
		expect(el.querySelector(".jet-set-card")?.classList.contains("is-off")).toBe(true);
		el.querySelector<HTMLElement>('[data-key="files"]')?.click();
		await new Promise((r) => setTimeout(r, 0));
		expect(plugin.data.settings.files).toBe(false);
		expect(document.querySelector(".modal-title")?.textContent).toBe("Start reading your files?");
		expect(buttonNamed(document, "Not now")).not.toBeNull();
		buttonNamed(document, "Start reading")?.click();
		expect(plugin.data.settings.files).toBe(true);
		expect(plugin.files).not.toBeNull();
		plugin.onunload();
	});

	it("on: a row per file type, the limits, where files appear and the speed; then meaning, scans, the index", async () => {
		const { plugin, tab } = await make();
		plugin.data.settings.files = true;
		plugin.setFiles(true);
		const el = goTo(tab, "files");
		expect(textsOf(el, ".jet-set-name")).toEqual([
			"Search files",
			"Search text in scans and images",
			"Files index",
			"Skipped files",
		]);
		const rows = textsOf(el.querySelector(".jet-set-card") as HTMLElement, ".setting-item-name");
		expect(rows).toEqual([
			"PDF",
			"Word, Excel, PowerPoint and OpenDocument",
			"Ebooks and web pages",
			"Text and code",
			"Canvas and notebooks",
			"Mail and subtitles",
			"Skip files larger than",
			"Where files appear",
			"Work in the background",
		]);
		const limit = rowNamed(el, "Skip files larger than")?.querySelector("select");
		expect([...(limit?.options ?? [])].map((o) => o.text)).toEqual(["50 MB", "200 MB", "1 GB", "2 GB"]);
		expect(rowNamed(el, "Skip files larger than")?.textContent).toContain("Jet reads files of up to 2 GB.");
		expect(limit?.value).toBe("200");
		const where = rowNamed(el, "Where files appear");
		expect(where?.textContent).toContain("⌘L switches it in the search window.");
		expect([...(where?.querySelector("select")?.options ?? [])].map((o) => o.text)).toEqual([
			"Their own block",
			"One list",
		]);
		expect(rowNamed(el, "Text and code")?.querySelector("input")?.value).toMatch(
			/^java, c, py, js, ts, json, yaml, log, … \d+ more$/,
		);
		where!.querySelector("select")!.value = "list";
		where!.querySelector("select")!.dispatchEvent(new Event("change"));
		expect(plugin.data.settings.filesLayout).toBe("list");
		// Scans and images: its confirm, nothing downloaded.
		el.querySelector<HTMLElement>('[data-key="filesOcr"]')?.click();
		// The confirm waits a moment for the worker's counts (this stand-in worker never answers).
		await new Promise((r) => setTimeout(r, ASK_MS + 50));
		expect(document.querySelector(".modal-title")?.textContent).toBe("Search text in scans and images?");
		// The packs for English scans, images and photos, and the text check: their pinned sizes.
		expect(buttonNamed(document, /Download 37\.7 MB and start/)).not.toBeNull();
		expect(document.querySelector(".jet-mconfirm table")?.textContent).toContain("2.8 MB, English");
		expect(plugin.data.settings.filesOcr).toBe(false);
		plugin.onunload();
	});
});

describe("Find files by meaning in the Files tab", () => {
	afterEach(() => {
		document.body.replaceChildren();
		vi.unstubAllGlobals();
	});

	it("shown only with search by meaning on, after the files card; its switch tells the files worker", async () => {
		const { plugin, tab } = await make();
		plugin.data.settings.files = true;
		plugin.setFiles(true);
		expect(textsOf(goTo(tab, "files"), ".jet-set-name")).not.toContain("Find files by meaning");
		vi.spyOn(plugin.meaning, "available").mockReturnValue(true);
		const sync = vi.spyOn(plugin.files!, "syncMeaning").mockResolvedValue();
		const el = goTo(tab, "files");
		expect(textsOf(el, ".jet-set-name").slice(0, 3)).toEqual([
			"Search files",
			"Find files by meaning",
			"Search text in scans and images",
		]);
		expect(textsOf(el, ".jet-set-desc")).toContain(
			"Also finds pages that say it in other words. Off until you turn it on.",
		);
		expect(plugin.data.settings.filesMeaning).toBe(false);
		el.querySelector<HTMLElement>('[data-key="filesMeaning"]')?.click();
		expect(plugin.data.settings.filesMeaning).toBe(true);
		expect(sync).toHaveBeenCalled();
		plugin.onunload();
	});

	it("the Files index card says how many pages have a meaning while they are given one", async () => {
		const { plugin, tab } = await make();
		plugin.data.settings.files = true;
		plugin.setFiles(true);
		const stats = {
			files: 10,
			indexed: 10,
			queued: 0,
			reading: 0,
			failed: 0,
			skipped: 0,
			segments: 1,
			bytes: 1000,
			writer: true,
			meaning: {
				on: true,
				model: "potion-base-8M",
				files: 5,
				waiting: 5,
				pages: 61_200,
				allPages: 119_036,
				blocks: 1,
				bytes: 1,
				building: true,
			},
		};
		(plugin.filesApi as unknown as { apply(s: unknown): void }).apply(stats);
		const row = rowNamed(goTo(tab, "files"), "Meaning of pages");
		expect(row?.textContent).toContain("61,200 of 119,036");
		expect(row?.querySelector("progress")?.getAttribute("value")).toBe("51");
		expect(row?.textContent).toMatch(/seconds left|minutes? left/);
		(plugin.filesApi as unknown as { apply(s: unknown): void }).apply({ ...stats, meaning: undefined });
		expect(rowNamed(goTo(tab, "files"), "Meaning of pages")).toBeNull();
		plugin.onunload();
	});
});

describe("scan and image search in the Files index card", () => {
	afterEach(() => {
		document.body.replaceChildren();
		vi.unstubAllGlobals();
	});

	it("says how many pages and images OCR has read, the time left, and pauses and resumes it", async () => {
		const { plugin, tab } = await make();
		plugin.data.settings.files = true;
		plugin.data.settings.filesOcr = true;
		plugin.setFiles(true);
		let state = {
			state: "waiting",
			done: 3,
			total: 40,
			cached: 0,
			noText: 0,
			failed: 0,
			secondsLeft: [60, 180],
			missing: false,
		};
		const calls: string[] = [];
		plugin.ocrRun = {
			state: () => state,
			pause: () => {
				calls.push("pause");
				state = { ...state, state: "paused" };
			},
			resume: () => calls.push("resume"),
			stop: () => {},
		} as never;
		const stats = {
			files: 10,
			indexed: 10,
			queued: 0,
			reading: 0,
			failed: 0,
			skipped: 0,
			segments: 1,
			bytes: 1000,
			writer: true,
			ocr: { pages: 300, images: 40, done: 120 },
		};
		(plugin.filesApi as unknown as { apply(s: unknown): void }).apply(stats);
		const row = rowNamed(goTo(tab, "files"), "Text in scans and images");
		expect(row?.textContent).toContain("120 of 340 pages and images");
		expect(row?.querySelector("progress")?.getAttribute("value")).toBe("35");
		expect(row?.textContent).toContain("1 to 3 minutes left · waits while you type");
		buttonNamed(row!, "Pause")?.click();
		expect(calls).toEqual(["pause"]);
		const again = rowNamed(goTo(tab, "files"), "Text in scans and images");
		expect(again?.textContent).toContain("paused");
		buttonNamed(again!, "Resume")?.click();
		expect(calls).toEqual(["pause", "resume"]);
		// The downloads gone: Set up… instead.
		state = { ...state, state: "stopped", missing: true };
		const miss = rowNamed(goTo(tab, "files"), "Text in scans and images");
		expect(miss?.textContent).toContain("the downloads for these languages are missing");
		expect(buttonNamed(miss!, "Set up…")).not.toBeNull();
		plugin.ocrRun = null;
		plugin.onunload();
	});
});

describe("the estimate", () => {
	const s = normalizeData({}).settings;
	it("counts by kind, leaves out notes, pictures and files over the limit, and says time as a range", () => {
		const e = estimateOf(
			[
				{ path: "a.pdf", size: 16e6, mtime: 1 },
				{ path: "b.docx", size: 2e6, mtime: 1 },
				{ path: "c.md", size: 1e3, mtime: 1 },
				{ path: "d.png", size: 1e6, mtime: 1 },
				{ path: "big.pdf", size: 300 * 1024 * 1024, mtime: 1 },
				{ path: "e.ts", size: 1e4, mtime: 1 },
			],
			s,
			new Map([["a.pdf", 1]]),
		);
		expect(e.families.map((f) => [f.label, f.files])).toEqual([
			["PDF", 1],
			["Office files", 1],
			["Text and data", 1],
		]);
		expect(e.images).toBe(1);
		expect(e.changed.files).toBe(2);
		const [lo, hi] = e.seconds.gently;
		expect(hi / lo).toBeCloseTo(1.6 / 0.6);
		expect(spanText([360, 1020])).toBe("6 to 17 minutes");
		expect(spanText([30, 80])).toBe("30 to 80 seconds");
	});

	it("times large spreadsheets by the memory their reads take: Fast no quicker than Balanced", () => {
		const sheets = Array.from({ length: 200 }, (_, i) => ({ path: `S/${i}.xlsx`, size: 12e6, mtime: 1 }));
		const e = estimateOf(sheets, s);
		expect(e.seconds.fast[0]).toBeCloseTo(e.seconds.balanced[0], 5);
		const pdfs = Array.from({ length: 2000 }, (_, i) => ({ path: `P/${i}.pdf`, size: 1e6, mtime: 1 }));
		const p = estimateOf(pdfs, s);
		expect(p.seconds.fast[0]).toBeLessThan(p.seconds.balanced[0]);
	});
});

describe("the languages of scan and image search, with scan and image search on", () => {
	/** The packs English reads with, of the half-precision set. */
	const F16_EN = ["scan", "photo-f16", "checker-f16"];
	const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
	/** This window's WebGPU: an adapter with these features. */
	const gpuWith = (features: string[]): void => {
		const adapter = { features: new Set(features) };
		Object.defineProperty(navigator, "gpu", { value: { requestAdapter: async () => adapter }, configurable: true });
	};

	afterEach(() => {
		document.body.replaceChildren();
		vi.unstubAllGlobals();
		delete (navigator as { gpu?: unknown }).gpu;
	});

	const on = async (installed: readonly string[]) => {
		const made = await make();
		const { plugin } = made;
		plugin.data.settings.files = true;
		plugin.data.settings.filesOcr = true;
		plugin.setFiles(true);
		plugin.ocr.installed = async () => new Set(installed);
		const calls: string[] = [];
		plugin.stopOcr = () => void calls.push("stop");
		plugin.startOcr = () => void calls.push("start");
		return { ...made, calls };
	};

	it("saved with nothing to download (half precision installed, no shader-f16): OCR starts again, nothing offered", async () => {
		gpuWith([]);
		const { plugin, tab, calls } = await on(F16_EN);
		buttonNamed(goTo(tab, "files"), "Languages…")?.click();
		// The dialog waits a moment for the languages the index found (this stand-in worker never answers).
		await wait(ASK_MS + 50);
		expect(document.querySelector(".modal-title")?.textContent).toBe("Languages for scans and images");
		buttonNamed(document, "Use these")?.click();
		await wait(0);
		expect(document.querySelector(".modal-title")).toBeNull();
		expect(calls).toEqual(["stop", "start"]);
		plugin.onunload();
	});

	it("saved with a language no installed set reads: the confirm offers its download, OCR runs on meanwhile", async () => {
		gpuWith([]);
		const { plugin, tab, calls } = await on(F16_EN);
		buttonNamed(goTo(tab, "files"), "Languages…")?.click();
		await wait(ASK_MS + 50);
		[...document.querySelectorAll<HTMLElement>(".fx-lr")].find((r) => r.textContent?.startsWith("Greek"))?.click();
		buttonNamed(document, "Use these")?.click();
		await wait(0);
		expect(document.querySelector(".modal-title")?.textContent).toBe("Search text in scans and images?");
		expect(plugin.data.settings.filesOcrLangs).toEqual(["en", "el"]);
		expect(calls).toEqual([]);
		plugin.onunload();
	});
});

describe("this window's WebGPU check, for the scan and image confirm", () => {
	const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
	/** This window's WebGPU, whose adapter comes when `answer` is called; how many times it was asked. */
	const slowGpu = () => {
		let answer = (_features: string[]): void => undefined;
		const asked = { n: 0 };
		const adapter = new Promise<{ features: Set<string> }>((r) => (answer = (f) => r({ features: new Set(f) })));
		const requestAdapter = () => {
			asked.n++;
			return adapter;
		};
		Object.defineProperty(navigator, "gpu", { value: { requestAdapter }, configurable: true });
		return { answer: (f: string[]) => answer(f), asked };
	};

	afterEach(() => {
		document.body.replaceChildren();
		vi.unstubAllGlobals();
		delete (navigator as { gpu?: unknown }).gpu;
	});

	const confirm = async (tab: Awaited<ReturnType<typeof make>>["tab"]): Promise<void> => {
		goTo(tab, "files").querySelector<HTMLElement>('[data-key="filesOcr"]')?.click();
	};

	it("is asked at once, beside the worker's counts, and only once: a late first answer serves the next confirm", async () => {
		const gpu = slowGpu();
		const { plugin, tab } = await make();
		plugin.data.settings.files = true;
		plugin.setFiles(true);
		await confirm(tab);
		await wait(0);
		expect(gpu.asked.n).toBe(1);
		// No answer in time: the confirm opens with the full-precision set (nothing installed).
		await wait(GPU_ASK_MS + 50);
		expect(buttonNamed(document, /Download 37\.7 MB and start/)).not.toBeNull();
		buttonNamed(document, "Cancel")?.click();
		gpu.answer(["shader-f16"]);
		await confirm(tab);
		await wait(ASK_MS + 50);
		expect(buttonNamed(document, /Download 23\.6 MB and start/)).not.toBeNull();
		expect(gpu.asked.n).toBe(1);
		plugin.onunload();
	});

	it("never holds the Languages dialog: it opens at once, its sizes those of the check's answer once it comes", async () => {
		const gpu = slowGpu();
		const { plugin, tab } = await make();
		plugin.data.settings.files = true;
		plugin.data.settings.filesOcr = true;
		plugin.setFiles(true);
		buttonNamed(goTo(tab, "files"), "Languages…")?.click();
		// Only the languages the index found are waited for (this stand-in worker never answers).
		await wait(ASK_MS + 50);
		const korean = () =>
			[...document.querySelectorAll<HTMLElement>(".fx-lr")].find((r) => r.textContent?.startsWith("Korean"));
		expect(korean()?.querySelector(".sz")?.textContent).toBe("8.3 MB");
		gpu.answer(["shader-f16"]);
		await wait(0);
		expect(korean()?.querySelector(".sz")?.textContent).toBe("4.3 MB");
		plugin.onunload();
	});
});
