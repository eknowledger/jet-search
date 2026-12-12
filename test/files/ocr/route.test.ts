import { describe, expect, it } from "vitest";
import { packsFor } from "../../../src/files/ocr/route";
import { langPlan } from "../../../src/files/ocr/langs";
import { PAGE_LIMIT, PHOTO_LIMIT, route, routeKey, routePacks } from "../../../src/files/ocr/route";

describe("OCR languages", () => {
	it("defaults to English and Latin", () => {
		expect(langPlan()).toEqual({ langs: ["en"], scripts: ["latin"], tess: ["eng"], rec: ["v6"] });
		expect(langPlan(["xx", ""])).toEqual(langPlan());
	});

	it("keeps the order, region tags and each model once", () => {
		const p = langPlan(["fr-CA", "en", "ar", "fa", "ja"]);
		expect(p.langs).toEqual(["fr", "en", "ar", "fa", "ja"]);
		expect(p.scripts).toEqual(["latin", "arabic", "japanese"]);
		expect(p.tess).toEqual(["fra", "eng", "ara", "fas"]);
		expect(p.rec).toEqual(["v6", "arabic"]);
	});

	it("has no photo model for Hebrew or Bengali", () => {
		expect(langPlan(["he", "bn"]).rec).toEqual([]);
	});
});

describe("OCR routing", () => {
	it("sends scanned PDF pages to Tesseract and images through the checker to PP-OCR", () => {
		const p = langPlan(["en"]);
		expect(route("pdf-page", p)).toEqual({ lane: "tesseract", langs: ["eng"] });
		expect(route("image", p)).toEqual({ lane: "ppocr", gate: true, det: "v6", rec: ["v6"], limit: PHOTO_LIMIT });
	});

	it("sends Chinese, Japanese and Korean scans to PP-OCR, without the checker", () => {
		expect(route("pdf-page", langPlan(["ja"]))).toEqual({
			lane: "ppocr",
			gate: false,
			det: "v6",
			rec: ["v6"],
			limit: PAGE_LIMIT,
		});
		expect(route("pdf-page", langPlan(["ko"]))).toMatchObject({ lane: "ppocr", det: "v5", rec: ["korean"] });
	});

	it("tries the other lane when the vault mixes CJK with other scripts", () => {
		expect(route("pdf-page", langPlan(["en", "zh"]))).toEqual({
			lane: "tesseract",
			langs: ["eng"],
			fallback: { lane: "ppocr", gate: false, det: "v6", rec: ["v6"], limit: PAGE_LIMIT },
		});
		expect(route("pdf-page", langPlan(["zh", "en"]))).toMatchObject({
			lane: "ppocr",
			fallback: { lane: "tesseract", langs: ["eng"] },
		});
	});

	it("never sends a photo to Tesseract: no photo model, no OCR", () => {
		expect(route("image", langPlan(["he"]))).toEqual({ lane: "skip", reason: "no-model" });
		expect(route("pdf-page", langPlan(["he"]))).toEqual({ lane: "tesseract", langs: ["heb"] });
	});

	it("uses the v5 detector for a script-only photo plan, the v6 one when v6 is in it", () => {
		expect(route("image", langPlan(["ru"]))).toMatchObject({ det: "v5", rec: ["cyrillic"] });
		expect(route("image", langPlan(["ru", "en"]))).toMatchObject({ det: "v6", rec: ["cyrillic", "v6"] });
	});

	it("reads pictures of pages in Arabic, Greek or Tamil with Tesseract too, never Latin or CJK ones", () => {
		expect(route("image", langPlan(["en", "ar", "el", "fr"]))).toMatchObject({
			also: { lane: "tesseract", langs: ["ara", "ell"], minLines: 12, scripts: ["arabic", "greek"] },
		});
		expect(routePacks(route("image", langPlan(["en", "ar"])), "f32")).toEqual(
			expect.arrayContaining(["photo", "checker", "photo-arabic", "scan", "scan-ara"]),
		);
		for (const l of [["en"], ["en", "fr"], ["en", "zh"], ["ja"]])
			expect(route("image", langPlan(l))).not.toHaveProperty("also");
		expect(route("pdf-page", langPlan(["en", "ar"]))).not.toHaveProperty("also");
	});

	it("names the packs a route needs", () => {
		expect(routePacks(route("pdf-page", langPlan(["en"])), "f32")).toEqual(["scan"]);
		expect(routePacks(route("pdf-page", langPlan(["fr", "en"])), "f32")).toEqual(["scan", "scan-fra"]);
		expect(routePacks(route("image", langPlan(["en"])), "f32")).toEqual(["photo", "checker"]);
		expect(routePacks(route("image", langPlan(["ar"])), "f32")).toEqual([
			"photo",
			"checker",
			"photo-det5",
			"photo-arabic",
			// pictures of Arabic pages are read by Tesseract too
			"scan",
			"scan-ara",
		]);
		expect(routePacks(route("pdf-page", langPlan(["en", "ja"])), "f32")).toEqual(["scan", "photo"]);
		expect(routePacks(route("image", langPlan(["he"])), "f32")).toEqual([]);
	});

	it("names the half-precision packs for the half-precision set, the scan packs as they are", () => {
		expect(routePacks(route("image", langPlan(["ar"])), "f16")).toEqual([
			"photo-f16",
			"checker-f16",
			"photo-det5-f16",
			"photo-arabic-f16",
			"scan",
			"scan-ara",
		]);
		expect(routePacks(route("pdf-page", langPlan(["en", "ja"])), "f16")).toEqual(["scan", "photo-f16"]);
		expect(packsFor(langPlan(["en"]), "f16").sort()).toEqual(["checker-f16", "photo-f16", "scan"]);
	});

	it("keys a route by its engines and models", () => {
		const r = route("image", langPlan(["en"]));
		if (r.lane === "skip") throw new Error("skip");
		expect(routeKey(r)).toBe("p:v6:v6:1280:g");
		expect(routeKey({ lane: "tesseract", langs: ["fra", "eng"] })).toBe("t:fra+eng");
	});
});

describe("the packs the OCR worker opens", () => {
	it("are the ones the vault's languages read with, not every pack installed", () => {
		expect(packsFor(langPlan(["en"]), "f32").sort()).toEqual(["checker", "photo", "scan"]);
		// with Latin beside it, Arabic photos use the v6 detector: the v5 one stays on disk
		expect(packsFor(langPlan(["en", "ar"]), "f32").sort()).toEqual([
			"checker",
			"photo",
			"photo-arabic",
			"scan",
			"scan-ara",
		]);
		expect(packsFor(langPlan(["ar"]), "f32")).toContain("photo-det5");
	});
});
