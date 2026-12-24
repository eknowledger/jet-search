import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, MarkdownRenderer, pdfJs, TFile } from "obsidian";
import {
	FilePicture,
	freePictures,
	markBoxes,
	MAX_CANVAS_PIXELS,
	type PdfJsLib,
	PICTURE_MAX_BYTES,
	type TextItem,
} from "../src/preview/file-picture";
import { Preview } from "../src/preview/preview";
import { cutExcerpt } from "../src/excerpt/excerpt";

const item = (str: string, x: number, y: number, size = 10, turned = false): TextItem => ({
	str,
	transform: turned ? [0, size, -size, 0, x, y] : [size, 0, 0, size, x, y],
	width: str.length * size,
	height: size,
});
const same = (t: readonly number[]) => [...t];
const chars = (s: string) => s.length;

describe("where the words are on a drawn page", () => {
	it("marks a whole word, as the list does, in the run's proportions", () => {
		const boxes = markBoxes([item("the climate change", 50, 700)], ["climate"], same, 1, chars);
		expect(boxes).toEqual([{ x: 90, y: 690, w: 70, h: 11.5 }]);
		// A word that only starts with a searched word is not marked, but for the word still being typed.
		expect(markBoxes([item("the climate change", 50, 700)], ["climat"], same, 1, chars)).toEqual([]);
		expect(markBoxes([item("the climate change", 50, 700)], ["climat"], same, 1, chars, "climat")).toEqual(boxes);
	});

	it("marks the words the list marks: lava, not lavar or lavável, unless lava is still being typed", () => {
		const line = pieces(["l", "a", "v", "a", " ", "la", "var", " ", "lav", "áv", "el"], 0, 100);
		const words = (typing?: string) =>
			markBoxes(line, ["lava"], same, 1, chars, typing).map((b) => [b.x / 10, b.w / 10]);
		expect(words()).toEqual([[0, 4]]);
		expect(words("lava")).toEqual([
			[0, 4],
			[5, 5],
			[11, 7],
		]);
	});

	it("never marks inside a word, finds every word and folds case and accents", () => {
		expect(markBoxes([item("syntax tax Tax", 0, 100)], ["tax"], same, 1, chars).map((b) => b.x)).toEqual([70, 110]);
		expect(markBoxes([item("Café OPEN", 0, 100)], ["cafe", "open"], same, 1, chars)).toHaveLength(2);
		expect(markBoxes([item("climate", 0, 100)], ["c", ""], same, 1, chars)).toEqual([]);
	});

	it("finds a word in Arabic presentation forms and ligatures, from the right end of a right-to-left run", () => {
		// "ومن الحب يشرق" as pdf.js gives it: presentation forms, ﻻ-style ligatures folded like the index.
		const run = {
			...item("\ufbfe\ufeee\ufee3\ufee6 \ufe8d\ufedf\ufea4\ufe90 \ufef3\ufeb8\ufeae\ufed5", 0, 100),
			dir: "rtl",
		};
		const [box] = markBoxes([run], ["الحب"], same, 1, chars);
		// Letters 4–8 of 13 (one width each), counted from the right end at 130.
		expect(box).toEqual({ x: 50, y: 90, w: 40, h: 11.5 });
		expect(markBoxes([item("\ufefb\ufee3\ufe8e\ufee5", 0, 100)], ["لامان"], same, 1, chars)).toHaveLength(1);
		// The word without its article, as the list finds it in the same text.
		expect(markBoxes([run], ["حب"], same, 1, chars)).toEqual([box]);
	});

	it("marks a Chinese word once, not once per pair", () => {
		const terms = ["安全", "全理", "理事", "事会"];
		expect(markBoxes([item("联合国安全理事会决议", 0, 100)], terms, same, 1, chars)).toHaveLength(1);
	});

	it("marks a word with a hamza spelled on another seat", () => {
		expect(markBoxes([item("المسئولية", 0, 100)], ["المسووليه"], same, 1, chars)).toHaveLength(1);
	});

	it("marks a Hebrew word with its prefix letters, and an abbreviation with its quote mark", () => {
		expect(markBoxes([item("למדעי המחשב", 0, 100)], ["מחשב"], same, 1, chars)).toEqual([
			{ x: 60, y: 90, w: 50, h: 11.5 },
		]);
		expect(markBoxes([item('הדו"ח השנתי', 0, 100)], ["דוח"], same, 1, chars)[0]?.w).toBe(50);
	});

	it("marks an Arabic word whole with its article", () => {
		// "بشأن البيئة": the bare term matches after the article; the box covers all 6 letters of البيئة.
		expect(markBoxes([item("بشأن البيئة", 0, 100)], ["بيئه"], same, 1, chars)).toEqual([
			{ x: 50, y: 90, w: 60, h: 11.5 },
		]);
		expect(markBoxes([item("والكتاب", 0, 100)], ["كتاب"], same, 1, chars)[0]?.w).toBe(70);
		expect(markBoxes([item("زكتاب", 0, 100)], ["كتاب"], same, 1, chars)).toEqual([]);
	});

	it("marks a piece of a word in scripts without spaces, and a word with its vowel signs", () => {
		expect(markBoxes([item("首都東京都庁", 0, 100)], ["東京"], same, 1, chars)).toEqual([
			{ x: 20, y: 90, w: 20, h: 11.5 },
		]);
		expect(markBoxes([item("ประเทศไทย", 0, 100)], ["ไทย"], same, 1, chars)).toHaveLength(1);
		expect(markBoxes([item("에이즈도", 0, 100)], ["이즈"], same, 1, chars)).toHaveLength(1);
		// Devanagari vowel signs are marks: the box runs to the end of the word.
		expect(markBoxes([item("बिहार में", 0, 100)], ["बिहार"], same, 1, chars)[0]?.w).toBe(50);
	});

	it("skips turned text and empty runs", () => {
		expect(markBoxes([item("climate", 0, 100, 10, true), item("", 0, 0)], ["climate"], same, 1, chars)).toEqual([]);
	});
});

/**
 * A line as many PDFs give it: in runs of a letter or a few (each kerning step starts one), side by side
 * from `x`, one letter 10 wide. `parts` are the runs; `gap` puts space between them without a space run.
 */
const pieces = (parts: readonly string[], x: number, y: number, gap = 0, dir?: string): TextItem[] => {
	const out: TextItem[] = [];
	for (const s of parts) {
		out.push({ ...item(s, x, y), ...(dir ? { dir } : {}) });
		x += s.length * 10 + gap;
	}
	return out;
};

describe("the words marked on a drawn page are the list's", () => {
	/** A seeded generator, so a failure is the same on every run. */
	const random = (seed: number) => () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
	/** The line cut in runs of 1 to 4 characters, as many PDFs give it. */
	const cut = (line: string, r: () => number): string[] => {
		const out: string[] = [];
		for (let i = 0; i < line.length;) {
			const n = 1 + Math.floor(r() * 4);
			out.push(line.slice(i, i + n));
			i += n;
		}
		return out;
	};

	it("marks what the list marks in the same line, however it is cut, for words, forms and the word typed", () => {
		const lines = [
			"Mudança do lava-loiça 60 cm, lavar loiça e tinta lavável",
			"the climate change, climates and climatic CLIMATE",
			"NebulaSDK and Atlas2026 at the Atlas office",
			"syntax tax Tax taxes",
			"首都東京都庁 联合国安全理事会决议",
		];
		const termSets = [
			["lava", "loica"],
			["mudanca"],
			["climate"],
			["climat"],
			["atlas"],
			["nebula", "sdk"],
			["tax"],
			["東京", "安全", "全理", "理事", "事会"],
		];
		const r = random(98);
		for (const line of lines)
			for (let round = 0; round < 4; round++) {
				const runs = pieces(cut(line, r), 0, 100);
				for (const terms of termSets)
					for (const typing of [undefined, terms.at(-1), terms.at(-1)?.slice(0, 3)]) {
						const page = markBoxes(runs, terms, same, 1, chars, typing).map((b) =>
							line.slice(b.x / 10, (b.x + b.w) / 10),
						);
						const x = cutExcerpt(line, terms, {
							whole: true,
							width: 10_000,
							...(typing ? { typing } : {}),
						});
						const list = x ? x.marks.map(([a, b]) => x.text.slice(a, b)) : [];
						expect(page, `${runs.map((p) => p.str).join("|")} / ${terms.join(" ")} / ${typing}`).toEqual(
							list,
						);
					}
			}
	});
});

describe("where the words are on a page whose text comes in pieces", () => {
	it("marks a word whose letters come in several runs, as one box over them", () => {
		const line = pieces(["M", "u", "d", "a", "n", "ç", "a", " ", "d", "o"], 50, 700);
		expect(markBoxes(line, ["mudanca"], same, 1, chars)).toEqual([{ x: 50, y: 690, w: 70, h: 11.5 }]);
		expect(markBoxes(line, ["do"], same, 1, chars)).toEqual([{ x: 130, y: 690, w: 20, h: 11.5 }]);
	});

	it("marks an accented word cut next to its accented letters, from its start only", () => {
		const line = pieces(["Ca", "naliza", "ç", "ão ", "e ", "re", "canaliza", "ção"], 0, 100);
		expect(markBoxes(line, ["canalizacao"], same, 1, chars)).toEqual([{ x: 0, y: 90, w: 110, h: 11.5 }]);
		// A word, and the word being typed that starts a longer one, are marked whole across their runs.
		const plural = pieces(["ca", "nal", "iza", "ções"], 0, 100);
		expect(markBoxes(plural, ["canalizacoes"], same, 1, chars)[0]?.w).toBe(120);
		expect(markBoxes(plural, ["canaliza"], same, 1, chars)).toEqual([]);
		expect(markBoxes(plural, ["canaliza"], same, 1, chars, "canaliza")[0]?.w).toBe(120);
	});

	it("marks both halves of a hyphenated word, and the word as one when the search kept the hyphen", () => {
		const line = pieces(["l", "a", "v", "a", "-", "l", "o", "iç", "a"], 0, 100);
		expect(markBoxes(line, ["lava", "loica"], same, 1, chars)).toEqual([
			{ x: 0, y: 90, w: 40, h: 11.5 },
			{ x: 50, y: 90, w: 50, h: 11.5 },
		]);
		expect(markBoxes(line, ["lava-loica"], same, 1, chars)).toEqual([{ x: 0, y: 90, w: 100, h: 11.5 }]);
	});

	it("takes a gap between runs for a space, so the word after it is marked", () => {
		// "climate" then "change" a letter's width further on, with no space run between them.
		const line = [...pieces(["clim", "ate"], 0, 100), ...pieces(["chan", "ge"], 80, 100)];
		expect(markBoxes(line, ["change"], same, 1, chars)).toEqual([{ x: 80, y: 90, w: 60, h: 11.5 }]);
		// Kerned runs that touch, or overlap a little, are one word.
		expect(markBoxes(pieces(["Or", "te", "ga"], 0, 100, -0.5), ["ortega"], same, 1, chars)).toHaveLength(1);
	});

	it("takes a gap for a space from 0.12 of the text's size, as the index reads a line", () => {
		const two = (gap: number, dir?: string) => [
			...pieces(["clim"], 0, 100, 0, dir),
			...pieces(["ate"], 40 + gap, 100, 0, dir),
		];
		expect(markBoxes(two(1), ["climate"], same, 1, chars)).toHaveLength(1);
		expect(markBoxes(two(1.5), ["climate"], same, 1, chars)).toEqual([]);
		expect(markBoxes(two(1.5), ["ate"], same, 1, chars)).toHaveLength(1);
	});

	it("never joins runs of different lines, or marks inside a word across runs", () => {
		expect(markBoxes([item("cli", 0, 100), item("mate", 0, 88)], ["climate"], same, 1, chars)).toEqual([]);
		// Going on in x, but on another baseline; on the same baseline, but further back than half its size.
		expect(markBoxes([item("cli", 0, 100), item("mate", 30, 97.5)], ["climate"], same, 1, chars)).toEqual([]);
		expect(markBoxes([item("cli", 10, 100), item("mate", 34, 100)], ["climate"], same, 1, chars)).toEqual([]);
		expect(markBoxes(pieces(["syn", "tax", " ", "t", "ax"], 0, 100), ["tax"], same, 1, chars)).toEqual([
			{ x: 70, y: 90, w: 30, h: 11.5 },
		]);
	});

	it("orders right-to-left runs by where they are on the line, whichever order they come in", () => {
		// "الحب" in two runs: "ال" on the right, "حب" on its left.
		const right = { ...item("\u0627\u0644", 20, 100), dir: "rtl" };
		const left = { ...item("\u062d\u0628", 0, 100), dir: "rtl" };
		for (const line of [
			[right, left],
			[left, right],
		])
			expect(markBoxes(line, ["الحب"], same, 1, chars)).toEqual([{ x: 0, y: 90, w: 40, h: 11.5 }]);
	});

	it("takes a gap for a space from 0.18 of the size in right-to-left text, as the index does", () => {
		const right = { ...item("\u0627\u0644", 21.5, 100), dir: "rtl" };
		const left = { ...item("\u062d\u0628", 0, 100), dir: "rtl" };
		expect(markBoxes([right, left], ["الحب"], same, 1, chars)).toHaveLength(1);
	});

	it("reads digits and Latin in a right-to-left line from left to right", () => {
		// "2024" in Arabic-Indic digits, one run a digit (pdf.js says they are right to left), after a word.
		const digits = pieces(["\u0662", "\u0660", "\u0662", "\u0664"], 0, 100, 0, "rtl");
		const word = { ...item("\u0639\u0627\u0645", 50, 100), dir: "rtl" };
		expect(markBoxes([word, ...digits], ["2024"], same, 1, chars)).toEqual([{ x: 0, y: 90, w: 40, h: 11.5 }]);
		expect(markBoxes([word, ...pieces(["20", "24"], 0, 100)], ["2024"], same, 1, chars)).toHaveLength(1);
	});

	it("keeps a run without letters in the line of the letters round it, whatever its direction", () => {
		// The quote mark of a Hebrew abbreviation comes as a left-to-right run between two right-to-left ones.
		const line = [
			{ ...item("\u05d7", 0, 100), dir: "rtl" },
			item('"', 10, 100),
			{ ...item("\u05d3\u05d5", 13, 100), dir: "rtl" },
		];
		expect(markBoxes(line, ["דוח"], same, 1, chars)).toHaveLength(1);
	});

	it("marks a word in bold drawn twice, run by run, once", () => {
		const twice = ["Mu", "da", "nça"].flatMap((s, i) => {
			const x = [0, 20, 40][i]!;
			return [item(s, x, 100), item(s, x + 0.3, 100)];
		});
		expect(markBoxes(twice, ["mudanca"], same, 1, chars)).toEqual([{ x: 0, y: 90, w: 70, h: 11.5 }]);
		// A letter twice in a row is two letters, not a copy.
		expect(markBoxes(pieces(["ba", "l", "l", "et"], 0, 100), ["ballet"], same, 1, chars)[0]?.w).toBe(60);
	});
});

/**
 * A stand-in for Obsidian's PDF engine: counts what it was asked. `hold` keeps each drawing going until
 * `calls.finish()`; `textFails` makes reading a page's text fail; `page` is the pages' size in points; `text`
 * gives a page's text runs.
 */
const fakePdf = (
	o: {
		fail?: boolean;
		hold?: boolean;
		textFails?: boolean;
		page?: { width: number; height: number };
		text?: (n: number) => TextItem[];
	} = {},
) => {
	const size = o.page ?? { width: 600, height: 800 };
	const held: Array<() => void> = [];
	const calls = {
		open: 0,
		pages: [] as number[],
		destroyed: 0,
		rendered: 0,
		cancelled: 0,
		cleanup: 0,
		/** Ends the drawings held so far. */
		finish: () => {
			for (const done of held.splice(0)) done();
		},
	};
	pdfJs.lib = {
		Util: {
			transform: (a: number[], b: number[]) => [b[0]! * a[0]!, 0, 0, b[3]! * a[0]!, b[4]! * a[0]!, b[5]! * a[0]!],
		},
		getDocument: () => {
			calls.open++;
			const promise = o.fail
				? Promise.reject(new Error("PasswordException"))
				: Promise.resolve({
						numPages: 3,
						getPage: async (n: number) => {
							calls.pages.push(n);
							return {
								getViewport: ({ scale }: { scale: number }) => ({
									width: size.width * scale,
									height: size.height * scale,
									scale,
									transform: [scale, 0, 0, scale, 0, 0],
								}),
								render: () => {
									let settled = false;
									let stop: (e: Error) => void = () => undefined;
									const promise = new Promise<void>((resolve, reject) => {
										stop = reject;
										const done = () => {
											if (settled) return;
											settled = true;
											calls.rendered++;
											resolve();
										};
										if (o.hold) held.push(done);
										else void Promise.resolve().then(done);
									});
									return {
										promise,
										cancel: () => {
											if (settled) return;
											settled = true;
											calls.cancelled++;
											stop(new Error("RenderingCancelledException"));
										},
									};
								},
								getTextContent: async () => {
									if (o.textFails) throw new Error("UnknownErrorException");
									return { items: o.text?.(n) ?? [item("adverse climate change", 60, 200)] };
								},
								cleanup: () => {
									calls.cleanup++;
									return true;
								},
							};
						},
						destroy: async () => undefined,
					});
			promise.catch(() => undefined);
			return { promise, destroy: async () => void calls.destroyed++ };
		},
	};
	return calls;
};

/** The page canvases given a drawing context so far, and those of them still holding pixels. */
const canvases: HTMLCanvasElement[] = [];
const live = () => canvases.filter((c) => c.classList.contains("fx-pv-canvas") && c.width * c.height > 0);

const flush = async () => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe("the file itself in the preview", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		canvases.length = 0;
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
			canvases.push(this);
			return { font: "", measureText: (s: string) => ({ width: s.length * 10 }) } as never;
		});
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		pdfJs.lib = null;
		document.body.empty();
	});

	const pdfRow = (n = 2) =>
		({
			badge: "PDF",
			kind: "pdf",
			terms: ["climate"],
			pages: 3,
			size: 1000,
			units: [{ n, label: `page ${n}`, text: "adverse climate change", marks: [[8, 15]] as [number, number][] }],
		}) as const;

	it("draws the row's page above its text once the selection rests, the words marked", async () => {
		const calls = fakePdf();
		const p = new Preview(new App() as never, document.body, () => {});
		p.showFile(new TFile("Files/UN/resolution.pdf"), pdfRow(), 2);
		// The text is there at once; the page waits for the selection to rest.
		expect(p.el.querySelector(".fx-page")?.textContent).toContain("adverse climate change");
		expect(calls.open).toBe(0);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls).toMatchObject({ open: 1, pages: [2], rendered: 1 });
		const pic = p.el.querySelector(".fx-pv-pic.is-pdf")!;
		expect(pic.classList.contains("is-drawn")).toBe(true);
		expect(pic.querySelector("canvas")).not.toBeNull();
		expect(pic.querySelectorAll(".fx-pv-mark")).toHaveLength(1);
		// The picture comes before the text.
		expect(pic.nextElementSibling?.classList.contains("fx-page")).toBe(true);
	});

	it("marks the words on the page drawn, in runs of a few letters, on each page of the file", async () => {
		// The words in pieces, at another place on each page (a page is 600 points wide, the box 1 pixel).
		fakePdf({
			text: (n) =>
				n === 2
					? pieces(["cl", "i", "mate"], 60, 200)
					: [item("the", 0, 400), ...pieces(["Cli", "mate"], 300, 400)],
		});
		const p = new Preview(new App() as never, document.body, () => {});
		const unit = (n: number) => ({ n, label: `page ${n}`, text: "climate", marks: [[0, 7]] as [number, number][] });
		p.showFile(new TFile("Files/UN/resolution.pdf"), { ...pdfRow(), units: [unit(2), unit(3)] }, 3);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		const marks = () =>
			[...p.el.querySelectorAll<HTMLElement>(".fx-pv-pic .fx-pv-mark")].map((m) => [m.style.left, m.style.width]);
		expect(marks()).toEqual([["0.5px", "0.1px"]]);
		// Its other page, from the chips: its own words are marked.
		p.el.querySelector<HTMLElement>(".fx-pg:not(.is-on)")!.click();
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(marks()).toEqual([["0.1px", "0.1px"]]);
	});

	it("marks on the drawn page the longer words the word being typed starts, as the list does", async () => {
		fakePdf({ text: () => [item("lava lavar lavável", 0, 400)] });
		const p = new Preview(new App() as never, document.body, () => {});
		const row = (typing?: string) => ({ ...pdfRow(), terms: ["lava"], ...(typing ? { typing } : {}) });
		const marks = () => p.el.querySelectorAll(".fx-pv-pic .fx-pv-mark").length;
		p.showFile(new TFile("Files/a.pdf"), row(), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(marks()).toBe(1);
		p.showFile(new TFile("Files/b.pdf"), row("lava"), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(marks()).toBe(3);
	});

	it("marks a page shown again as it was drawn anew for the words, the word being typed or done", async () => {
		const calls = fakePdf({ text: () => [item("lava lavar lavável", 0, 400)] });
		const p = new Preview(new App() as never, document.body, () => {});
		const file = new TFile("Files/a.pdf");
		const row = (typing?: string) => ({ ...pdfRow(), terms: ["lava"], ...(typing ? { typing } : {}) });
		const marks = () => p.el.querySelectorAll(".fx-pv-pic .fx-pv-mark").length;
		p.showFile(file, row("lava"), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(marks()).toBe(3);
		// The same page again, the word now done: it is not drawn again, only marked.
		p.showFile(file, row(), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls.rendered).toBe(1);
		expect(marks()).toBe(1);
	});

	it("opens nothing while you move through results, keeps one PDF open for its pages, and lets go on clear", async () => {
		const calls = fakePdf();
		const p = new Preview(new App() as never, document.body, () => {});
		const file = new TFile("Files/UN/resolution.pdf");
		for (const n of [1, 2, 3]) {
			p.showFile(new TFile(`Files/UN/other-${n}.pdf`), pdfRow(n), n);
			await vi.advanceTimersByTimeAsync(60);
		}
		expect(calls.open).toBe(0);
		p.showFile(file, pdfRow(2), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		p.showFile(file, pdfRow(3), 3);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls.open).toBe(1);
		expect(calls.pages).toEqual([2, 3]);
		p.clear();
		expect(calls.destroyed).toBe(1);
	});

	it("frees a drawn page's canvas as soon as the preview moves on, not when garbage is collected", async () => {
		fakePdf();
		const p = new Preview(new App() as never, document.body, () => {});
		p.showFile(new TFile("Files/UN/resolution.pdf"), pdfRow(), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		const canvas = p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic canvas")!;
		expect(canvas.width).toBeGreaterThan(0);
		// another file, then a note: each takes the place of the drawn page
		p.showFile(new TFile("Files/UN/other.pdf"), pdfRow(3), 3);
		expect(canvas.width).toBe(0);
		expect(canvas.height).toBe(0);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		const second = p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic canvas")!;
		expect(second.width).toBeGreaterThan(0);
		p.clear();
		expect(second.width).toBe(0);
	});

	it("lets go of the open PDF a little after the preview stops showing it, and keeps it when it comes back", async () => {
		const calls = fakePdf();
		const p = new Preview(new App() as never, document.body, () => {});
		const file = new TFile("Files/UN/resolution.pdf");
		const unit = { n: 1, label: "page 1", text: "the lentil soup", marks: [] };
		const docx = () =>
			p.showFile(new TFile("Files/a.docx"), { badge: "DOCX", kind: "docx", pages: 1, units: [unit] }, 1);
		p.showFile(file, pdfRow(2), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		// Typing brings another kind of file up, then the same PDF back: it is still open.
		docx();
		await vi.advanceTimersByTimeAsync(1000);
		p.showFile(file, pdfRow(3), 3);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls).toMatchObject({ open: 1, pages: [2, 3], destroyed: 0 });
		docx();
		await vi.advanceTimersByTimeAsync(2900);
		expect(calls.destroyed).toBe(0);
		await vi.advanceTimersByTimeAsync(200);
		expect(calls.destroyed).toBe(1);
		p.clear();
		expect(calls.destroyed).toBe(1);
	});

	it("keeps the PDF open while the preview shows it, and lets go of it after a minute without a drawing", async () => {
		const calls = fakePdf();
		const p = new Preview(new App() as never, document.body, () => {});
		const file = new TFile("Files/UN/resolution.pdf");
		const unit = (n: number) => ({ n, label: `page ${n}`, text: "adverse climate change", marks: [] });
		p.showFile(file, { ...pdfRow(), units: [unit(2), unit(3)] }, 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		// Read for a while, then type on to another of its pages: it is still open.
		await vi.advanceTimersByTimeAsync(10_000);
		p.showFile(file, pdfRow(3), 3);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls).toMatchObject({ open: 1, pages: [2, 3], rendered: 2, destroyed: 0 });
		await vi.advanceTimersByTimeAsync(59_000);
		expect(calls.destroyed).toBe(0);
		await vi.advanceTimersByTimeAsync(1000);
		expect(calls.destroyed).toBe(1);
		// The drawn page stays; a page asked for after that opens the file again.
		expect(live()).toHaveLength(1);
		expect(p.el.querySelector(".fx-pv-pic.is-drawn canvas")).toBe(live()[0]);
		p.showFile(file, { ...pdfRow(), units: [unit(2), unit(3)] }, 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls).toMatchObject({ open: 2, pages: [2, 3, 2], rendered: 3 });
	});

	it("leaves no countdown behind when Jet closes during a drawing", async () => {
		const calls = fakePdf({ hold: true });
		const p = new Preview(new App() as never, document.body, () => {});
		p.showFile(new TFile("Files/UN/resolution.pdf"), pdfRow(), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		p.destroy();
		await flush();
		expect(calls).toMatchObject({ cancelled: 1, destroyed: 1 });
		expect(vi.getTimerCount()).toBe(0);
		expect(live()).toHaveLength(0);
	});

	it("keeps the PDF open while a page of it is drawing, however long it takes", async () => {
		const calls = fakePdf({ hold: true });
		const p = new Preview(new App() as never, document.body, () => {});
		const file = new TFile("Files/UN/resolution.pdf");
		p.showFile(file, pdfRow(2), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		// The drawing of page 2 is cancelled for page 3, which takes long: the PDF stays open for it.
		p.showFile(file, pdfRow(3), 3);
		await vi.advanceTimersByTimeAsync(5000);
		expect(calls).toMatchObject({ cancelled: 1, destroyed: 0 });
		calls.finish();
		await flush();
		expect(live()).toHaveLength(1);
		expect(calls.destroyed).toBe(0);
	});

	it("shows the page drawn last again, the new words marked, without drawing it or opening the file", async () => {
		vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
		const calls = fakePdf();
		const p = new Preview(new App() as never, document.body, () => {});
		const file = new TFile("Files/UN/resolution.pdf");
		const left = () => p.el.querySelector<HTMLElement>(".fx-pv-pic.is-drawn .fx-pv-mark")?.style.left;
		p.showFile(file, pdfRow(2), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		const canvas = p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic.is-drawn canvas")!;
		// "climate" starts 140 points in, "change" 220, on a page 600 points wide drawn 400 pixels wide.
		expect(left()).toBe("93.3px");
		// The PDF rests and closes; typing on finds the same page with other words.
		await vi.advanceTimersByTimeAsync(60_000);
		expect(calls.destroyed).toBe(1);
		p.showFile(file, { ...pdfRow(2), terms: ["change"] }, 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls).toMatchObject({ open: 1, pages: [2], rendered: 1 });
		const pic = p.el.querySelector(".fx-pv-pic.is-drawn")!;
		expect(pic.querySelector("canvas")).toBe(canvas);
		expect(pic.querySelectorAll(".fx-pv-mark")).toHaveLength(1);
		expect(left()).toBe("146.7px");
		expect(live()).toEqual([canvas]);
	});

	it("draws the page again when the preview has become wider", async () => {
		const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
		const calls = fakePdf();
		const p = new Preview(new App() as never, document.body, () => {});
		const file = new TFile("Files/UN/resolution.pdf");
		p.showFile(file, pdfRow(2), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		const narrow = p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic.is-drawn canvas")!;
		width.mockReturnValue(500);
		p.showFile(file, { ...pdfRow(2), terms: ["change"] }, 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls.rendered).toBe(2);
		const wide = p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic.is-drawn canvas")!;
		expect(wide).not.toBe(narrow);
		expect(wide.width).toBeGreaterThan(narrow.width);
		expect(live()).toEqual([wide]);
	});

	it("draws the page again for a screen of another pixel ratio, and for the file changed since", async () => {
		vi.stubGlobal("devicePixelRatio", 1);
		const calls = fakePdf();
		const p = new Preview(new App() as never, document.body, () => {});
		const file = new TFile("Files/UN/resolution.pdf");
		p.showFile(file, pdfRow(2), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		vi.stubGlobal("devicePixelRatio", 2);
		p.showFile(file, { ...pdfRow(2), terms: ["change"] }, 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls).toMatchObject({ open: 1, rendered: 2 });
		const sharp = p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic.is-drawn canvas")!;
		expect(live()).toEqual([sharp]);
		file.stat = { ...file.stat, mtime: 5 };
		p.showFile(file, pdfRow(2), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls).toMatchObject({ open: 2, destroyed: 1, rendered: 3 });
		expect(live()).toHaveLength(1);
		expect(live()[0]).not.toBe(sharp);
	});

	it("frees the page kept for a narrower preview once it is drawn anew, even when that drawing is given up", async () => {
		const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
		const calls = fakePdf({ hold: true });
		const p = new Preview(new App() as never, document.body, () => {});
		const file = new TFile("Files/UN/resolution.pdf");
		p.showFile(file, pdfRow(2), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		calls.finish();
		await flush();
		const narrow = p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic.is-drawn canvas")!;
		width.mockReturnValue(500);
		p.showFile(file, pdfRow(2), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(narrow.width).toBe(0);
		const unit = { n: 1, label: "page 1", text: "the lentil soup", marks: [] };
		p.showFile(new TFile("Files/a.docx"), { badge: "DOCX", kind: "docx", pages: 1, units: [unit] }, 1);
		await flush();
		expect(calls.cancelled).toBe(1);
		expect(live()).toHaveLength(0);
	});

	it("draws a page again rather than show a kept canvas freed under it", async () => {
		const calls = fakePdf();
		const picture = new FilePicture(async () => pdfJs.lib as PdfJsLib);
		const o = { url: "app://local/a.pdf", key: "a.pdf:0", size: 1000, n: 2, terms: ["climate"] };
		const first = document.body.createDiv();
		expect(await picture.pdf(o, first, () => true)).toBe(true);
		freePictures(first);
		const second = document.body.createDiv();
		expect(await picture.pdf(o, second, () => true)).toBe(true);
		expect(calls.rendered).toBe(2);
		expect(second.querySelector("canvas")!.width).toBeGreaterThan(0);
		picture.close();
	});

	it("frees the drawn page when another of the file's pages is picked, or a note is shown", async () => {
		const calls = fakePdf();
		const p = new Preview(new App() as never, document.body, () => {});
		const unit = (n: number) => ({ n, label: `page ${n}`, text: "adverse climate change", marks: [] });
		p.showFile(new TFile("Files/UN/resolution.pdf"), { ...pdfRow(), units: [unit(2), unit(3)] }, 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		const first = p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic canvas")!;
		p.el.querySelectorAll<HTMLElement>(".fx-pg")[1]!.click();
		expect(first.width).toBe(0);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls.pages).toEqual([2, 3]);
		const second = p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic canvas")!;
		expect(second.width).toBeGreaterThan(0);
		await p.show(new TFile("Notes/lentils.md"), []);
		expect(second.width).toBe(0);
		expect(live()).toHaveLength(0);
	});

	it("stops drawing a PDF's page at once when the preview moves to another kind of file", async () => {
		const calls = fakePdf({ hold: true });
		const p = new Preview(new App() as never, document.body, () => {});
		p.showFile(new TFile("Files/UN/resolution.pdf"), pdfRow(), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		const unit = { n: 1, label: "page 1", text: "the lentil soup", marks: [] };
		p.showFile(new TFile("Files/a.docx"), { badge: "DOCX", kind: "docx", pages: 1, units: [unit] }, 1);
		await flush();
		expect(calls).toMatchObject({ cancelled: 1, cleanup: 1 });
		expect(live()).toHaveLength(0);
	});

	it("lets go of an image file's picture as soon as the preview moves on", async () => {
		const p = new Preview(new App() as never, document.body, () => {});
		const unit = { n: 1, label: "image", text: "Moonbridge kiosk receipt", marks: [] };
		const row = { badge: "Image", kind: "image", pages: 1, units: [unit] };
		p.showFile(new TFile("Files/Receipts/kiosk.png"), row, 1);
		const img = p.el.querySelector<HTMLImageElement>(".fx-pv-pic.is-image img")!;
		img.dispatchEvent(new Event("load"));
		p.showFile(new TFile("Files/Receipts/walnut.png"), row, 1);
		expect(img.hasAttribute("src")).toBe(false);
		const next = p.el.querySelector<HTMLImageElement>(".fx-pv-pic.is-image img")!;
		expect(next.getAttribute("src")).toBe("app://local/Files/Receipts/walnut.png");
		p.clear();
		expect(next.hasAttribute("src")).toBe(false);
	});

	it("lets go of what pdf.js keeps of a page once it is drawn", async () => {
		const calls = fakePdf();
		const p = new Preview(new App() as never, document.body, () => {});
		p.showFile(new TFile("Files/UN/resolution.pdf"), pdfRow(), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls).toMatchObject({ rendered: 1, cleanup: 1 });
		expect(p.el.querySelector(".fx-pv-pic.is-drawn canvas")).not.toBeNull();
	});

	it("cancels a drawing the preview no longer wants, frees its canvas and lets go of its page", async () => {
		const calls = fakePdf({ hold: true });
		const p = new Preview(new App() as never, document.body, () => {});
		const file = new TFile("Files/UN/resolution.pdf");
		p.showFile(file, pdfRow(2), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(live()).toHaveLength(1);
		p.showFile(file, pdfRow(3), 3);
		await flush();
		expect(calls).toMatchObject({ cancelled: 1, cleanup: 1 });
		expect(live()).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		calls.finish();
		await flush();
		expect(calls).toMatchObject({ rendered: 1, cleanup: 2 });
		expect(live()).toHaveLength(1);
		expect(p.el.querySelector(".fx-pv-pic.is-drawn canvas")).toBe(live()[0]);
	});

	it("frees the canvas and the page when the page's text cannot be read", async () => {
		const calls = fakePdf({ textFails: true });
		const p = new Preview(new App() as never, document.body, () => {});
		p.showFile(new TFile("Files/UN/resolution.pdf"), pdfRow(), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls).toMatchObject({ rendered: 1, cleanup: 1 });
		expect(canvases.some((c) => c.classList.contains("fx-pv-canvas"))).toBe(true);
		expect(live()).toHaveLength(0);
		expect(p.el.querySelector(".fx-pv-pic")).toBeNull();
	});

	it("draws a page at the preview's width on a sharp screen, a tall page within the pixel cap, marked in place", async () => {
		vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
		vi.stubGlobal("devicePixelRatio", 2);
		const p = new Preview(new App() as never, document.body, () => {});
		// "climate" starts 140 points in: 93.3 CSS pixels on a page 600 points wide drawn 400 pixels wide.
		const left = () => p.el.querySelector<HTMLElement>(".fx-pv-mark")?.style.left;
		const drawn = async (page: { width: number; height: number }) => {
			fakePdf({ page });
			p.showFile(new TFile(`Files/${page.height}.pdf`), pdfRow(), 2);
			await vi.advanceTimersByTimeAsync(200);
			await flush();
			return p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic.is-drawn canvas")!;
		};
		const a4 = await drawn({ width: 600, height: 800 });
		expect([a4.width, a4.height]).toEqual([800, 1067]);
		expect(left()).toBe("93.3px");
		const scroll = await drawn({ width: 600, height: 30_000 });
		expect(scroll.width * scroll.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS * 1.001);
		expect(scroll.width * scroll.height).toBeGreaterThan(MAX_CANVAS_PIXELS * 0.99);
		expect(scroll.height / scroll.width).toBeCloseTo(50, 1);
		expect(left()).toBe("93.3px");
	});

	it("draws a page of any shape within the longest side a canvas can have", async () => {
		vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
		vi.stubGlobal("devicePixelRatio", 2);
		fakePdf({ page: { width: 10, height: 200_000 } });
		const p = new Preview(new App() as never, document.body, () => {});
		p.showFile(new TFile("Files/ribbon.pdf"), pdfRow(), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		const canvas = p.el.querySelector<HTMLCanvasElement>(".fx-pv-pic.is-drawn canvas")!;
		expect(canvas.height).toBe(32_767);
		expect(canvas.width).toBeGreaterThan(0);
	});

	it("leaves the text alone when the page cannot be drawn (a password, a file too large)", async () => {
		fakePdf({ fail: true });
		const p = new Preview(new App() as never, document.body, () => {});
		p.showFile(new TFile("Files/locked.pdf"), pdfRow(), 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(p.el.querySelector(".fx-pv-pic")).toBeNull();
		expect(p.el.querySelector(".fx-page")?.textContent).toContain("climate");
		const calls = fakePdf();
		p.showFile(new TFile("Files/huge.pdf"), { ...pdfRow(), size: PICTURE_MAX_BYTES + 1 }, 2);
		await vi.advanceTimersByTimeAsync(200);
		await flush();
		expect(calls.open).toBe(0);
		expect(p.el.querySelector(".fx-pv-pic")).toBeNull();
	});

	it("fetches the text of a page the row came without, and says so when the index has none", async () => {
		const p = new Preview(new App() as never, document.body, () => {});
		const asked: number[] = [];
		const unit = { n: 4, label: "page 4" };
		p.showFile(
			new TFile("Files/a.docx"),
			{
				badge: "DOCX",
				kind: "docx",
				pages: 9,
				units: [unit],
				more: async (n) => {
					asked.push(n);
					return { label: "page 4", text: "the lentil soup", marks: [[4, 10]] };
				},
			},
			4,
		);
		await flush();
		expect(asked).toEqual([4]);
		expect(p.el.querySelector(".fx-page")?.textContent).toContain("the lentil soup");
		expect(p.el.querySelector(".fx-page mark")?.textContent).toBe("lentil");
		p.showFile(
			new TFile("Files/b.docx"),
			{ badge: "DOCX", kind: "docx", pages: 9, units: [unit], more: async () => null },
			4,
		);
		await flush();
		expect(p.el.querySelector(".fx-page")?.textContent).toContain("no text in the index");
		expect(p.el.querySelector(".fx-page")?.textContent).not.toContain("once it is read");
	});

	it("shows an image file as the picture above the text read from it, and nothing when it cannot be shown", async () => {
		const p = new Preview(new App() as never, document.body, () => {});
		const unit = { n: 1, label: "image", text: "Moonbridge kiosk receipt", marks: [] };
		p.showFile(
			new TFile("Files/Receipts/kiosk.png"),
			{ badge: "Image", kind: "image", pages: 1, units: [unit] },
			1,
		);
		const img = p.el.querySelector<HTMLImageElement>(".fx-pv-pic.is-image img")!;
		expect(img.getAttribute("src")).toBe("app://local/Files/Receipts/kiosk.png");
		expect(img.getAttribute("decoding")).toBe("async");
		img.dispatchEvent(new Event("error"));
		expect(p.el.querySelector(".fx-pv-pic")).toBeNull();
		// Other files (a Word file) keep the text preview only.
		p.showFile(new TFile("Files/a.docx"), { badge: "DOCX", kind: "docx", pages: 1, units: [unit] }, 1);
		expect(p.el.querySelector(".fx-pv-pic")).toBeNull();
	});
});

describe("a note's pictures in the preview", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		document.body.empty();
	});

	it("keeps the note shown, its pictures with it, until the next note is drawn, then lets go of them", async () => {
		const p = new Preview(new App() as never, document.body, () => {});
		const seen: Array<string | null> = [];
		let old: HTMLImageElement | null = null;
		vi.spyOn(MarkdownRenderer, "render").mockImplementation(async (_app, _markdown, el) => {
			// While the next note is drawn, the one before is still on screen with its picture.
			if (old) seen.push(p.el.contains(old) ? old.getAttribute("src") : "gone");
			el.createEl("img", { attr: { src: "app://local/Pictures/walnut.png" } });
		});
		await p.show(new TFile("Notes/lentils.md"), []);
		old = p.el.querySelector("img");
		await p.show(new TFile("Notes/walnut.md"), []);
		expect(seen).toEqual(["app://local/Pictures/walnut.png"]);
		expect(old!.hasAttribute("src")).toBe(false);
		expect(p.el.querySelector("img")?.getAttribute("src")).toBe("app://local/Pictures/walnut.png");
	});
});
