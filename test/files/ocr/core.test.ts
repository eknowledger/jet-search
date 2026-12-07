import { describe, expect, it } from "vitest";
import { MemoryOcrCache } from "../../../src/files/ocr/cache";
import {
	type Decoded,
	type Lanes,
	MAX_IMAGE_BYTES,
	OcrCore,
	orientInPlace,
	orientPixels,
	orientedPicture,
	turnedPicture,
} from "../../../src/files/ocr/core";
import { estimateOcr, SPEED, timeLeft } from "../../../src/files/ocr/estimate";
import { langPlan } from "../../../src/files/ocr/langs";
import { PACK_PINS } from "../../../src/files/ocr/pins";
import { OcrTimeout } from "../../../src/files/ocr/ppocr";
import type { OcrImage, OcrJob } from "../../../src/files/ocr/protocol";
import { route } from "../../../src/files/ocr/route";

const bytes = (s: string): OcrImage => ({ type: "encoded", bytes: new TextEncoder().encode(s).buffer as ArrayBuffer });
const decoded = (): Decoded => ({
	width: 10,
	height: 10,
	rgba: () => ({ data: new Uint8ClampedArray(400), width: 10, height: 10 }),
	scaled: async (w, h) => new Uint8ClampedArray(w * h * 4),
	close: () => undefined,
});

/** Stand-in engines that say what they were asked and answer what the test sets. */
const fakeLanes = (
	o: { gate?: boolean; tess?: number; pp?: number; slow?: boolean; ppLines?: number; ppWord?: string } = {},
) => {
	const calls: string[] = [];
	const lanes: Lanes = {
		tesseract: async (_img, r) => {
			calls.push(`tess:${r.langs.join("+")}`);
			if (o.slow) throw new OcrTimeout();
			return { text: "scanned words", conf: o.tess ?? 0.9, engine: `tesseract:${r.langs[0]}` };
		},
		gate: async () => {
			calls.push("gate");
			return o.gate ?? true;
		},
		ppocr: async (_img, r) => {
			calls.push(`pp:${r.rec.join("+")}`);
			const text = o.ppLines
				? Array.from({ length: o.ppLines }, (_, i) => `${o.ppWord ?? "line"} ${i}`).join("\n")
				: "photo words";
			return { text, conf: o.pp ?? 0.95, engine: `ppocr:${r.rec[0]}` };
		},
		has: () => true,
		rested: () => 0,
	};
	return { lanes, calls };
};

const job = (source: OcrJob["source"], langs: string[], image = bytes("a picture")): OcrJob => ({
	id: 1,
	source,
	image,
	route: route(source, langPlan(langs)),
	timeMs: 10_000,
});

describe("the OCR worker's core", () => {
	it("reads a scan page with Tesseract, an image through the checker with PP-OCR", async () => {
		const { lanes, calls } = fakeLanes();
		const core = new OcrCore(lanes, async () => decoded(), null);
		expect(await core.run(job("pdf-page", ["en"]))).toMatchObject({
			ok: true,
			text: "scanned words",
			engine: "tesseract:eng",
		});
		expect(await core.run(job("image", ["en"]))).toMatchObject({ ok: true, text: "photo words", noText: false });
		expect(calls).toEqual(["tess:eng", "gate", "pp:v6"]);
	});

	it("stops at the checker when it finds no text", async () => {
		const { lanes, calls } = fakeLanes({ gate: false });
		const core = new OcrCore(lanes, async () => decoded(), null);
		expect(await core.run(job("image", ["en"]))).toMatchObject({
			ok: true,
			text: "",
			noText: true,
			engine: "checker",
		});
		expect(calls).toEqual(["gate"]);
	});

	it("reads a picture once: the same bytes come from the cache, other bytes do not", async () => {
		const { lanes, calls } = fakeLanes();
		const cache = new MemoryOcrCache();
		const core = new OcrCore(lanes, async () => decoded(), cache);
		await core.run(job("pdf-page", ["en"], bytes("page one")));
		const again = await core.run(job("pdf-page", ["en"], bytes("page one")));
		expect(again).toMatchObject({ ok: true, cached: true, text: "scanned words" });
		await core.run(job("pdf-page", ["en"], bytes("page two")));
		expect(calls).toEqual(["tess:eng", "tess:eng"]);
		// another route (another language) is another reading
		await core.run(job("pdf-page", ["fr"], bytes("page one")));
		expect(calls.at(-1)).toBe("tess:fra");
		expect(cache.map.size).toBe(3);
	});

	it("caches the checker's no as well", async () => {
		const { lanes, calls } = fakeLanes({ gate: false });
		const core = new OcrCore(lanes, async () => decoded(), new MemoryOcrCache());
		await core.run(job("image", ["en"]));
		expect(await core.run(job("image", ["en"]))).toMatchObject({ cached: true, noText: true });
		expect(calls).toEqual(["gate"]);
	});

	it("reads a picture of an Arabic page with Tesseract too and keeps both texts; a photo with a few lines not", async () => {
		const page = fakeLanes({ ppLines: 20, ppWord: "مكتبة" });
		const core = new OcrCore(page.lanes, async () => decoded(), null);
		const out = await core.run(job("image", ["en", "ar", "fa", "syr"]));
		// Arabic letters on the page: Arabic and Persian, not Syriac.
		expect(page.calls).toEqual(["gate", "pp:v6+arabic", "tess:ara+fas"]);
		expect(out).toMatchObject({ ok: true, engine: "tesseract:ara+ppocr:v6" });
		expect(out.ok && out.text.startsWith("scanned words\n\nمكتبة 0")).toBe(true);
		// A Japanese or an English page in the same vault: PP-OCR alone (Tesseract would print Arabic-script junk).
		for (const word of ["東京の本", "Invoice"]) {
			const other = fakeLanes({ ppLines: 20, ppWord: word });
			await new OcrCore(other.lanes, async () => decoded(), null).run(job("image", ["en", "ar", "fa", "syr"]));
			expect(other.calls).toEqual(["gate", "pp:v6+arabic"]);
		}
		const photo = fakeLanes({ ppLines: 3, ppWord: "مكتبة" });
		await new OcrCore(photo.lanes, async () => decoded(), null).run(job("image", ["en", "ar"]));
		expect(photo.calls).toEqual(["gate", "pp:v6+arabic"]);
		// Latin only: PP-OCR alone, even on a page.
		const latin = fakeLanes({ ppLines: 20 });
		await new OcrCore(latin.lanes, async () => decoded(), null).run(job("image", ["en", "fr"]));
		expect(latin.calls).toEqual(["gate", "pp:v6"]);
	});

	it("tries the fallback lane when the first reads poorly and keeps the better", async () => {
		const { lanes, calls } = fakeLanes({ tess: 0.3, pp: 0.8 });
		const core = new OcrCore(lanes, async () => decoded(), null);
		const r = await core.run(job("pdf-page", ["en", "zh"]));
		expect(calls).toEqual(["tess:eng", "pp:v6"]);
		expect(r).toMatchObject({ ok: true, text: "photo words" });
		const good = fakeLanes({ tess: 0.9 });
		await new OcrCore(good.lanes, async () => decoded(), null).run(job("pdf-page", ["en", "zh"]));
		expect(good.calls).toEqual(["tess:eng"]);
	});

	it("reads a page that reads poorly once more turned upside down, and keeps the turned reading when it is better", async () => {
		// A page scanned upside down: its marked corner comes last; read upright, it comes first.
		const page = (): Decoded => {
			const data = new Uint8ClampedArray(400);
			data[396] = 255;
			return { ...decoded(), rgba: () => ({ data, width: 10, height: 10 }) };
		};
		const calls: string[] = [];
		const lanes: Lanes = {
			tesseract: async (img) => {
				const upright = img.rgba().data[0] === 255;
				calls.push(upright ? "upright" : "as stored");
				return upright
					? { text: "Walnut lease signed", conf: 0.91, engine: "tesseract:eng" }
					: { text: "ɹǝʇʇɐɹƃ", conf: 0.21, engine: "tesseract:eng" };
			},
			gate: async () => true,
			ppocr: async () => ({ text: "", conf: 0, engine: "ppocr:v6" }),
			has: () => true,
			rested: () => 0,
		};
		const r = await new OcrCore(lanes, async () => page(), null).run(job("pdf-page", ["en"]));
		expect(calls).toEqual(["as stored", "upright"]);
		expect(r).toMatchObject({ ok: true, text: "Walnut lease signed" });
		// A photo that reads poorly is not turned: it knows its way up, and PP-OCR turns sideways lines itself.
		const photo = fakeLanes({ pp: 0.2 });
		await new OcrCore(photo.lanes, async () => decoded(), null).run(job("image", ["en"]));
		expect(photo.calls).toEqual(["gate", "pp:v6"]);
		// A page that reads well is read once.
		const good = fakeLanes({ tess: 0.9 });
		await new OcrCore(good.lanes, async () => decoded(), null).run(job("pdf-page", ["en"]));
		expect(good.calls).toEqual(["tess:eng"]);
	});

	it("turns a picture half a turn or a quarter turn either way, every pixel moved", async () => {
		// 3 x 2, one gray value a pixel: 1 2 3 / 4 5 6
		const g = [1, 2, 3, 4, 5, 6];
		const pic: Decoded = {
			width: 3,
			height: 2,
			rgba: () => ({ data: Uint8ClampedArray.from(g.flatMap((v) => [v, v, v, 255])), width: 3, height: 2 }),
			scaled: async (w, h) =>
				Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) =>
					i % 4 === 3 ? 255 : (g[Math.floor(i / 4)] ?? 0),
				),
			close: () => undefined,
		};
		const gray = (d: ArrayLike<number>, at: number): number[] =>
			Array.from({ length: d.length / at }, (_, i) => d[i * at] as number);
		expect(gray(turnedPicture(pic, "half").rgba().data, 4)).toEqual([6, 5, 4, 3, 2, 1]);
		const right = turnedPicture(pic, "right");
		expect([right.width, right.height]).toEqual([2, 3]);
		expect(gray(right.rgba().data, 4)).toEqual([4, 1, 5, 2, 6, 3]);
		expect(gray(turnedPicture(pic, "left").rgba().data, 4)).toEqual([3, 6, 2, 5, 1, 4]);
		expect(gray(await right.scaled(2, 3), 4)).toEqual([4, 1, 5, 2, 6, 3]);
	});

	it("flips or turns a picture half where it is, as into a new array", () => {
		const w = 5;
		const h = 3;
		const src = Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => i % 251);
		for (const o of [
			[-1, 0, 0, 1],
			[1, 0, 0, -1],
			[-1, 0, 0, -1],
		] as const) {
			const here = src.slice();
			orientInPlace(here, w, h, o);
			expect(here).toEqual(orientPixels(src, w, h, o, new Uint8ClampedArray(src.length)));
		}
		expect(() => orientInPlace(src.slice(), w, h, [0, 1, -1, 0])).toThrow(/quarter/);
	});

	it("flips and turns a picture by any axis-aligned transform, as a page's placement asks", async () => {
		// 3 x 2: 1 2 3 / 4 5 6
		const g = [1, 2, 3, 4, 5, 6];
		const pic: Decoded = {
			width: 3,
			height: 2,
			rgba: () => ({ data: Uint8ClampedArray.from(g.flatMap((v) => [v, v, v, 255])), width: 3, height: 2 }),
			scaled: async (w, h) =>
				Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) =>
					i % 4 === 3 ? 255 : (g[Math.floor(i / 4)] ?? 0),
				),
			close: () => undefined,
		};
		const gray = (d: ArrayLike<number>): number[] =>
			Array.from({ length: d.length / 4 }, (_, i) => d[i * 4] as number);
		const flipped = orientedPicture(pic, [1, 0, 0, -1]);
		expect(gray(flipped.rgba().data)).toEqual([4, 5, 6, 1, 2, 3]);
		expect(flipped.rgba()).toBe(flipped.rgba());
		const transposed = orientedPicture(pic, [0, 1, 1, 0]);
		expect([transposed.width, transposed.height]).toEqual([2, 3]);
		expect(gray(transposed.rgba().data)).toEqual([1, 4, 2, 5, 3, 6]);
		expect(gray(await transposed.scaled(2, 3))).toEqual([1, 4, 2, 5, 3, 6]);
	});

	it("reads a wide picture of a page that reads poorly turned a quarter too", async () => {
		const wide = (): Decoded => ({ ...decoded(), width: 30, height: 10 });
		const calls: string[] = [];
		const lanes: Lanes = {
			tesseract: async (img) => {
				calls.push(`${img.width}x${img.height}`);
				return img.height > img.width
					? { text: "Hazel invoice", conf: 0.88, engine: "tesseract:eng" }
					: { text: "", conf: 0.1, engine: "tesseract:eng" };
			},
			gate: async () => true,
			ppocr: async () => ({ text: "", conf: 0, engine: "ppocr:v6" }),
			has: () => true,
			rested: () => 0,
		};
		const r = await new OcrCore(lanes, async () => wide(), null).run(job("pdf-page", ["en"]));
		expect(calls).toEqual(["30x10", "30x10", "10x30"]);
		expect(r).toMatchObject({ ok: true, text: "Hazel invoice" });
	});

	it("learns a file's way up: turns stop for a file they never help, and an upside-down file is read turned first", async () => {
		const pdfPage = async (img: { page: number }) => bytes(`page ${img.page}`);
		const pageOf = (n: number): OcrJob => ({
			...job("pdf-page", ["en"]),
			image: { type: "pdf", url: "app://Scans/a.pdf", size: 10, page: n },
		});
		// Poor pages that no turn helps (a faint scan): after two, its pages are read once.
		const faint = fakeLanes({ tess: 0.3 });
		const a = new OcrCore(faint.lanes, async () => decoded(), null, undefined, pdfPage as never);
		for (const n of [1, 2, 3, 4]) await a.run(pageOf(n));
		expect(faint.calls.length).toBe(2 + 2 + 1 + 1);
		// Upside down: a turned page reads well. After two pages, the next is read turned only.
		const page = (): Decoded => {
			const data = new Uint8ClampedArray(400);
			data[396] = 255;
			return { ...decoded(), rgba: () => ({ data, width: 10, height: 10 }) };
		};
		const calls: string[] = [];
		const lanes: Lanes = {
			tesseract: async (img) => {
				const up = img.rgba().data[0] === 255;
				calls.push(up ? "turned" : "as stored");
				return { text: up ? "Walnut lease" : "junk", conf: up ? 0.9 : 0.2, engine: "tesseract:eng" };
			},
			gate: async () => true,
			ppocr: async () => ({ text: "", conf: 0, engine: "ppocr:v6" }),
			has: () => true,
			rested: () => 0,
		};
		const b = new OcrCore(lanes, async () => page(), null, undefined, pdfPage as never);
		for (const n of [1, 2, 3]) await b.run(pageOf(n));
		expect(calls).toEqual(["as stored", "turned", "as stored", "turned", "turned"]);
	});

	it("reports a timeout, a picture too large, a bad picture and a script with no model", async () => {
		const slow = fakeLanes({ slow: true });
		expect(await new OcrCore(slow.lanes, async () => decoded(), null).run(job("pdf-page", ["en"]))).toMatchObject({
			ok: false,
			reason: "timeout",
		});
		const { lanes, calls } = fakeLanes();
		const core = new OcrCore(lanes, async () => decoded(), null);
		const big: OcrImage = { type: "encoded", bytes: new ArrayBuffer(MAX_IMAGE_BYTES + 1) };
		expect(await core.run(job("image", ["en"], big))).toMatchObject({ ok: false, reason: "too-large" });
		const broken = new OcrCore(
			lanes,
			async () => {
				throw new Error("not an image");
			},
			null,
		);
		expect(await broken.run(job("image", ["en"]))).toMatchObject({ ok: false, reason: "bad-image" });
		expect(await core.run(job("image", ["he"]))).toMatchObject({ ok: false, reason: "no-model" });
		expect(calls).toEqual([]);
	});
	it("does not count the lanes' rests against a picture's time limit, only its own time", async () => {
		// a clock the lanes move on: the checker rests 8 s (a GPU session opening), the reading takes 3 s
		let now = 0;
		let rested = 0;
		const seen: number[] = [];
		const lanes = (restMs: number): Lanes => ({
			...fakeLanes().lanes,
			gate: async (_img, deadline) => {
				seen.push(deadline);
				now += restMs;
				rested += restMs;
				return true;
			},
			ppocr: async (_img, r, deadline) => {
				seen.push(deadline);
				now += 3000;
				return { text: "photo words", conf: 0.95, engine: `ppocr:${r.rec[0]}` };
			},
			rested: () => rested,
		});
		const timed = (restMs: number) =>
			new OcrCore(
				lanes(restMs),
				async () => decoded(),
				null,
				() => now,
			);
		// 8 s of rest and 3 s of reading, within a 10 s limit: read, the PP-OCR lane given the limit moved on
		expect(await timed(8000).run(job("image", ["en"]))).toMatchObject({ ok: true, text: "photo words" });
		expect(seen).toEqual([10_000, 18_000]);
		// the same 11 s without a rest is over the limit
		now = 0;
		rested = 0;
		const { lanes: plain } = fakeLanes();
		const slow = new OcrCore(
			{
				...plain,
				gate: async () => {
					now += 8000;
					return true;
				},
				ppocr: async (_img, _r, deadline) => {
					now += 3000;
					if (now > deadline) throw new OcrTimeout();
					return { text: "photo words", conf: 0.95, engine: "ppocr:v6" };
				},
			},
			async () => decoded(),
			null,
			() => now,
		);
		expect(await slow.run(job("image", ["en"]))).toMatchObject({ ok: false, reason: "timeout" });
	});
});

describe("the OCR estimate", () => {
	it("counts pages and images, the packs to download and a time range", () => {
		const e = estimateOcr({ pages: 100, images: 10 }, langPlan(["en"]), { webgpu: true });
		expect(e.packs.sort()).toEqual(["checker", "photo", "scan"]);
		expect(e.downloadBytes).toBe(PACK_PINS.scan!.bytes + PACK_PINS.photo!.bytes + PACK_PINS.checker!.bytes);
		expect(e.seconds[0]).toBeCloseTo(100 * SPEED.tess[0] + 10 * (SPEED.ppGpu * 0.8 + SPEED.gate), 6);
		expect(e.seconds[1]).toBeCloseTo(100 * SPEED.tess[1] + 10 * (SPEED.ppGpu * 1.6 + SPEED.gate), 6);
	});

	it("counts the half-precision packs' download for the half-precision set", () => {
		const e = estimateOcr({ pages: 1, images: 1 }, langPlan(["en"]), { webgpu: true, set: "f16" });
		expect(e.packs.sort()).toEqual(["checker-f16", "photo-f16", "scan"]);
		expect(e.downloadBytes).toBe(
			PACK_PINS.scan!.bytes + PACK_PINS["photo-f16"]!.bytes + PACK_PINS["checker-f16"]!.bytes,
		);
	});

	it("is slower without WebGPU and covers both when not known", () => {
		const plan = langPlan(["en"]);
		const gpu = estimateOcr({ pages: 0, images: 100 }, plan, { webgpu: true }).seconds;
		const cpu = estimateOcr({ pages: 0, images: 100 }, plan, { webgpu: false }).seconds;
		const unknown = estimateOcr({ pages: 0, images: 100 }, plan).seconds;
		expect(cpu[0]).toBeGreaterThan(gpu[1]);
		expect(unknown).toEqual([gpu[0], cpu[1]]);
	});

	it("downloads nothing that is installed, and only what the pictures need", () => {
		const e = estimateOcr({ pages: 5, images: 0 }, langPlan(["en"]), { installed: new Set(["scan"]) });
		expect(e.packs).toEqual([]);
		expect(e.downloadBytes).toBe(0);
		expect(estimateOcr({ pages: 5, images: 0 }, langPlan(["fr"])).packs).toEqual(["scan", "scan-fra"]);
	});

	it("shares Tesseract pages across workers", () => {
		const one = estimateOcr({ pages: 400, images: 0 }, langPlan(["en"]), { workers: 1 }).seconds;
		const four = estimateOcr({ pages: 400, images: 0 }, langPlan(["en"]), { workers: 4 }).seconds;
		expect(four[0]).toBeCloseTo(one[0] / 4, 6);
	});

	it("uses the measured speed for the time left once a few pictures are done", () => {
		const plan = langPlan(["en"]);
		const table = timeLeft({ pages: 10, images: 0 }, { pageMs: [], imageMs: [] }, plan, true, 0);
		expect(table).toEqual(estimateOcr({ pages: 10, images: 0 }, plan, { webgpu: true }).seconds);
		const measured = timeLeft(
			{ pages: 10, images: 0 },
			{ pageMs: [2000, 2000, 2000, 2000, 2000], imageMs: [] },
			plan,
			true,
			0.5,
		);
		expect(measured[0]).toBeCloseTo(20 * 0.7, 6);
		expect(measured[1]).toBeCloseTo(20 * 1.425, 6);
	});
});
